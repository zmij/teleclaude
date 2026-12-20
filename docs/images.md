# Images: pictures from a model, without an agent

A bot can make pictures with an image model directly, for its sessions and its Mini Apps, without
an agent turn in between. That is the **images** extension, the first of the
[model tools](design/model-tools.md) ([#500](https://github.com/zmij/teleclaude/issues/500)).
It is opt-in: a bot without `extensions.images` loads none of it, and has no image tools.

What it gives:

- sessions the tool `images_generate`, whose result comes later as an `image-result` event
  ([For sessions](#for-sessions));
- Mini Apps the client library's `app.images.generate(...)` ([For Mini Apps](#for-mini-apps));
- every call put to the owner for the person it is for, unless a grant covers them
  ([Permission](#permission));
- the counts in `/usage` and the `usage` tool, and in OpenTelemetry ([Metering](#metering));
- the provider's health in `/teleclaude status` and `/teleclaude doctor`.

## Turning it on

```yaml
telegram:
  my_bot:
    extensions:
      images:
        provider: codex
```

The keys are in the [configuration reference](configuration.md#images). `provider` names the one
provider the bot uses, and `model` its image model (default `gpt-image-2`). There is no fallback:
when the provider can't be called, the call is refused with the reason and the fix.

## The Codex provider

`codex` calls the local [Codex proxy](codex.md) (CLIProxyAPI) on `127.0.0.1`, at its image routes
(`/v1/images/generations` for a new picture, `/v1/images/edits` to change given ones), with the
proxy's local key. Both come from your OS user's `~/.config/teleclaude/proxy/proxy.json`, which the
switchboard reads as the runner does: the key stays in the switchboard and is never logged, shown
or passed to a session or a page. The pictures are made with the proxy's ChatGPT sign-in, so they
count against that ChatGPT plan.

So the proxy has to be installed and signed in on the machine the bot's switchboard runs on:

| Status says                                 | Fix                                                         |
| ------------------------------------------- | ----------------------------------------------------------- |
| the Codex proxy isn't installed             | `teleclaude proxy install`                                  |
| the Codex proxy isn't signed in to ChatGPT  | `teleclaude proxy login`                                    |
| the Codex proxy doesn't answer (the reason) | `teleclaude proxy status`: is its service running, its logs |

What the proxy does with a request, as checked against CLIProxyAPI 8.1.27:

- It answers **one picture a call**: asking for two gave one. The provider reports a maximum of 1.
- It **doesn't keep to the size asked**: `1024x1024` gave a `1536x1024` picture.
- It passes the quality on (`low` came back as `low`), and reports the tokens the call spent
  (input and output, text and image), which the metering will count.
- A picture took about 11 seconds.

Edits (with input pictures) go to the proxy's edits route as the OpenAI images API takes them; they
have not been tried against the proxy yet.

## For sessions

`images_generate` takes a `prompt`, optional `inputs` (absolute paths of images to edit or draw
from), a `size`, a `count` and `dir`, an existing folder for the files. It returns at once with a
job id and whom the call is for; the session goes on with its turn. The result comes later as an
`image-result` event to the session that asked, held while it is away, with one of these outcomes:

- `done`: the files are in `dir`, named `<job>-<n>.<ext>`; they are the session's to send and
  delete;
- `partial`: some of the pictures were made (their files in `dir`), and `failures` says, for each
  of the others, its kind and message, and the fix or when a limit lifts;
- `denied`: the owner, a stored denial or a cap said no;
- `timed-out`: the owner didn't answer the prompt in `permission-timeout`: a soft deny, the session
  may ask again;
- `failed` or `unavailable`: no picture was made; the reason says why and what fixes it.

A session of the switchboard's own OS user gets the files written into `dir` by the switchboard.
Another OS user's session, a sandbox's or one on another host gets them as contents, the way
`download` gives them: its side fetches them into `dir`, and the switchboard never writes into its
folders. Its input images are read the same way: a path its user may read, or uploaded by its side.

## For Mini Apps

An app whose manifest says `"images": true` may call `app.images.generate(...)` in the client
library, as the person who opened it; see [Mini Apps: images](apps.md#images). The result's files
are kept for the app and served under its own access rules, for the `keep` the call gives (7 days
by default), never past `max-keep` when the config sets one.

## Permission

Every call goes through the owner's per-person grants (capability `images.generate`): a call for
someone the owner already allowed runs at once; otherwise the owner is asked in Telegram with the
prompt shown as the person's data, and Allow once, Allow always, Deny and Deny always. A prompt
unanswered in `permission-timeout` (default 5 minutes) is a soft deny. The grants are managed with
`/grants` and `grants:` in the config. The model's call itself has no time limit.

## Metering

Every call is counted per bot by day, provider, model, caller (a session by name, or an app by
id), the person and trigger behind it, the chat and the size asked: the calls, the images made,
edits, denials, refusals and failures, and what the provider reported spending. `/usage images`
(with a range and a grouping: `user`, `session`, `model`, `day`; `/usage 7d images model`) and the
`usage` tool's `view: images` read it. OpenTelemetry has `teleclaude.images.calls` and
`teleclaude.images.generated` ([Observability](observability.md)). No prompt and no picture is
kept or logged.

## When a call fails

The caller is told what happened in one of five ways, never with the provider's raw error:

- **unavailable:** the provider can't be called now (not installed, not signed in, down), with the
  fix;
- **limited:** the plan's limit is reached, with when it lifts, when the provider says;
- **refused:** the provider's content policy refused the prompt; its reason is shown as data;
- **invalid:** the request can't be made (an empty prompt, more pictures than the provider makes);
- **failed:** anything else; the details go to the switchboard's log only.

Prompts and pictures are never logged.
