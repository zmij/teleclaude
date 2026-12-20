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
- one provider so far: Codex's image endpoints, with the Codex CLI's sign-in
  ([The Codex provider](#the-codex-provider));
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
provider the bot uses, `model` its image model (default `gpt-image-2`), and `max-count` the most
pictures one call may ask for (no limit without it). There is no fallback: when the provider can't
be called, the call is refused with the reason and the fix.

## The Codex provider

`codex` makes pictures the way Codex's built-in image tool does, with the
[Codex CLI](https://github.com/openai/codex)'s sign-in, and no proxy in between: it calls the
model provider's `<base>/images/generations` for a new picture and `<base>/images/edits` to change
given ones, `<base>` being `https://chatgpt.com/backend-api/codex` unless Codex's config moves it.
The pictures count against the signed-in ChatGPT plan.

For each request the switchboard starts `codex app-server` (as your OS user, with the `codex` on
its `PATH`) and asks it what Codex's own tool decides on: whether the `image_generation` feature
is on, the plan, whether the model provider offers image generation, the provider and its base
URL, and the sign-in with its token. The CLI owns the sign-in and refreshes the token itself before
it answers; teleclaude never reads Codex's `auth.json` or refreshes a token behind its back. The
token stays in the switchboard and is never logged, shown or passed to a session or a page. The
headers are the ones Codex sends for that sign-in (the account, the CLI's user agent and version,
`OPENAI_ORGANIZATION` and `OPENAI_PROJECT` from the environment, a residency the requirements
set).

The token comes from app-server's `getAuthStatus`, which Codex marks deprecated in favour of
`account/read`; `account/read` gives no token, and no other request gives a client Codex's
credentials. It works in codex-cli 0.179.0; if a later CLI removes it, the provider says the CLI
didn't say how to make images.

The provider makes pictures where Codex's own tool does, and says why not where it can't:

| Status says                                                                 | Fix                                      |
| --------------------------------------------------------------------------- | ---------------------------------------- |
| the Codex CLI isn't installed                                               | install it, then `codex login`           |
| the Codex CLI isn't signed in                                               | `codex login`                            |
| Codex makes no images with its apikey sign-in, only with a ChatGPT one      | `codex login` with a ChatGPT account     |
| Codex makes no images on the ChatGPT Free plan                              | a paid plan                              |
| Codex's image_generation feature is off                                     | `codex features enable image_generation` |
| Codex's model provider doesn't offer image generation                       | the OpenAI provider in Codex's config    |
| Codex's model provider is … ; images are made only with the OpenAI provider | the OpenAI provider in Codex's config    |
| Codex makes images with its … sign-in, but codex app-server never gives …   | a ChatGPT sign-in (`codex login`)        |

The last two are sign-ins and providers Codex's own tool works with but this provider can't: a
custom gateway's headers and the host-owned sign-ins (`headers`, `agentIdentity`,
`personalAccessToken`) aren't given to app-server's clients.

What the endpoint does with a request, as checked (2026-12-20, `gpt-image-2`, codex-cli 0.179.0):

- It makes **one picture a call**: asking for two gave one, for a new picture and for an edit
  (Codex's own tool asks for none). A call for several pictures makes one request per picture, one
  after another, and adds up what they spent. A request that fails fails alone: the others still
  run, and the result carries the pictures made and, for each failed request, its failure (its
  kind and our message). The call fails as a whole only when every request failed, with the first
  one's error. `max-count` caps how many one call may ask for.
- It **picks the size itself**: `1024x1024` and `1024x1536` both came back `1536x1024`. Codex's own
  tool asks for `auto`, and so does the provider; a call asking for another size is refused as
  `invalid` rather than answered with a size it didn't ask for. The provider lists `auto` as its
  only size.
- It keeps the quality (`low` came back as `low`) and the format (`png`, the only one tried), and
  reports the tokens the call spent (input and output, text and image), which the metering counts.
- A picture took about 13 seconds; an edit with one input picture about 14.

Edits send the input pictures inline (as data URLs), as Codex's edit request does.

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
- `failed` or `unavailable`: no picture was made; the reason says why and what fixes it (`failed`
  with "the bot's owner cancelled it" when the owner pressed Cancel under its stall notice:
  [When a call hangs](#when-a-call-hangs)).

A session of the switchboard's own OS user gets the files written into `dir` by the switchboard.
Another OS user's session, a sandbox's or one on another host gets them as contents, the way
`download` gives them: its side fetches them into `dir`, and the switchboard never writes into its
folders. Its input images are read the same way: a path its user may read, or uploaded by its side.

## For Mini Apps

An app whose manifest says `"images": true` may call `app.images.generate(...)` in the client
library, as the person who opened it; see [Mini Apps: images](apps.md#images). The result's files
are kept for the app and served under its own access rules, for the `keep` the call gives. A call
that gives no `keep` gets the config's `default-keep`, and is kept indefinitely when that isn't set.
A `keep` past the config's `max-keep` is refused (400, naming the ceiling), and so is `forever`
when `max-keep` is a duration. (Session calls have no `keep`: their files are written into the
session's `dir`, and are the session's to delete.)

The request's body carries the input pictures (base64 in JSON), so it is bound by the bot's upload
limit, `apps.links.upload-max-size` ([one-shot links](one-shot-links.md); 2 GiB by default): a
larger body is refused (413) before anything else, the model never called. Base64 makes a picture
about a third larger than its file.

## Permission

Every call goes through the owner's per-person grants (capability `images.generate`): a call for
someone the owner already allowed runs at once; otherwise the owner is asked in Telegram with the
prompt shown as the person's data, and Allow once, Allow always, Deny and Deny always. A prompt
unanswered in `permission-timeout` (default 5 minutes) is a soft deny. The grants are managed with
`/grants` and `grants:` in the config. The model's call itself has no time limit: only the owner's
Cancel ends one early ([When a call hangs](#when-a-call-hangs)).

## When a call hangs

A call runs as long as the model takes. Time waiting for the owner's answer to its prompt
([Permission](#permission)) doesn't count: the clock stops while the prompt waits and goes on once
it is answered. The bot's stall checks watch it, with the thresholds the
config already sets for runner sessions (`runner: stall:`, [configuration](configuration.md#sessions);
the runner's defaults when the bot has no `runner:` section), and tell the owner when one has
been running past them; nothing is ended unless the owner presses.

- **A session's call** is watched by that session's runner (`teleclaude run`) from the tool's return
  until its `image-result` is out, between turns too, aged as a tool call with the runner's own
  `tool` threshold (`--stall-tool` and `--no-stall-checks` count). The notice comes in the
  session's topic, as the runner's other stall notices do, with **✖ Cancel** and **⏳ Keep waiting**.
  Cancel ends the call; the session gets `failed`, "the bot's owner cancelled it". A runner that
  links again while the call runs is told of it again. A session without a runner (Claude Code
  with the plugin alone) isn't watched.
- **An app's call** is watched by the switchboard with the bot's `runner.stall.tool` (`stall: false`
  turns it off): the notice comes to the owner's private chat, silent, with **✖ Cancel** and
  **⏳ Keep waiting**. Cancel ends the call, and the app's request is answered `failed`.
- **The provider's health check** (for `codex`, a `codex app-server` asked whether it can make
  images, run for status and doctor) is watched the same way; its notice offers **⏹ Stop it**,
  which kills that process. Unless the owner presses, it runs on.

When a watched call ends by itself after its notice, the notice says so and loses its buttons.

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
- **invalid:** the request can't be made (an empty prompt, a size the provider can't keep, more
  pictures than `max-count`);
- **failed:** anything else; the details go to the switchboard's log only.

Prompts and pictures are never logged.
