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
- one provider so far: Codex's image endpoints, with the sign-in of a Codex custody plan
  ([The Codex provider](#the-codex-provider));
- in `/teleclaude status` and `/teleclaude doctor`, the runners that make the pictures, or why none
  can.

The switchboard makes no model calls itself: each picture is made by a runner (`teleclaude run`)
of a user whose [custody](design/credential-custody.md) plan allows it
([Where the calls run](#where-the-calls-run)).

## Turning it on

```yaml
telegram:
  my_bot:
    extensions:
      images:
        provider: codex
```

The keys are in the [configuration reference](configuration.md#images). `provider` names the one
provider the bot uses, `model` its image model (default: the first the runners offer,
`gpt-image-2`), and `max-count` the most pictures one call may ask for (no limit without it).
There is no fallback: when no runner can make a call, it is refused with the reason and the fix.

The pictures are made on a custody plan that allows them: `allow: [images.generate]` on a Codex
plan of kind `codex-home` in `custody.yaml`
([Model tools on a plan](configuration.md#model-tools-on-a-plan)), on the machine of a runner
linked to the bot. Such a plan is a full Codex CLI sign-in (`codex login`), the kind sessions in
Codex's own harness (`harness.name: codex`) run on too ([Codex plans](configuration.md#codex-plans));
no Codex session is needed for pictures.

## Where the calls run

Each picture is one call, given to a runner linked to the bot. The candidates are the runners whose
user has a plan that allows `images.generate`, that suit the call (the configured model; edits when
it has input pictures), and whose plan's limit isn't known to be reached; the switchboard takes
them in turn, so a call for several pictures runs its calls in parallel across them. A runner
checks what it can serve when it starts and when it spawns a session, and nothing else; a plan one
runner found can be served by any runner of the same user that can run Codex. A runner without
custody makes no calls.

A plan is taken out after a call on it reports its limit reached with the time it lifts, until
then. When no runner can make a call, the job ends `unavailable` (after the owner's prompt, which
always comes first), naming each runner that can't and why. A runner that goes away mid-call
fails that call alone: it isn't given to another.

## The Codex provider

`codex` makes pictures the way Codex's built-in image tool does, with the
[Codex CLI](https://github.com/openai/codex)'s sign-in: it calls the
model provider's `<base>/images/generations` for a new picture and `<base>/images/edits` to change
given ones, `<base>` being `https://chatgpt.com/backend-api/codex` unless Codex's config moves it.
The pictures count against the signed-in ChatGPT plan.

For each call the runner starts `codex app-server` (as its OS user, with the `codex` on its
`PATH`, and `CODEX_HOME` the plan's sign-in folder, which the custodian names) and asks it what
Codex's own tool decides on: whether the `image_generation` feature is on, the plan, whether the
model provider offers image generation, the provider and its base URL, and the sign-in with its
token. The CLI owns the sign-in and refreshes the token itself before it answers; teleclaude never
reads Codex's `auth.json` or refreshes a token behind its back. The token stays in the runner and
is never logged, shown or sent over its link, to a session or to a page. The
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
  (Codex's own tool asks for none). A job for several pictures makes one call per picture, in
  parallel across the runners that can make them, and adds up what they spent. A call that fails
  fails alone: the others still run, and the result carries the pictures made and, for each failed
  call, its failure (its kind and our message). The job fails as a whole only when every call
  failed, with the first one's error. `max-count` caps how many one job may ask for.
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

Sandbox sessions may call `images_generate` too ([Sandboxes](design/sandboxes.md#model-tools)). A
sandbox's call is for its creator, never the owner, whatever its work came from; in a shared
(`per: profile`) sandbox it is for the person its work is for, and a call whose work came from the
owner or nobody is denied. The prompt says it is a sandbox session and whose, and Allow always
keeps the grant for that person. A `sandbox:` entry in `grants:` pre-approves a profile's calls.
The pictures are made by the linked runners whose plans serve images, as for any session: the
sandbox's own runner makes none, so its profile's plan pays for none of them.

## When a call hangs

A call runs as long as the model takes. Stall detection is the runner's: the runner making a call
watches it from its start until its answer is out, between turns too, aged as a tool call with the
runner's own stall thresholds (`runner: stall:`, [configuration](configuration.md#sessions);
`--stall-tool` and `--no-stall-checks` count), whoever asked: a session, runner or interactive, or
a Mini App. A call goes out only after the owner's prompt is answered, so the prompt's wait never
counts.

Past the `tool` threshold the runner tells the owner in the topic of its session whose link carried
the call, as its other stall notices do, with **✖ Cancel** and **⏳ Keep waiting**; nothing is
ended unless the owner presses. Cancel ends that call, which fails with "the bot's owner cancelled
it"; the job's other calls go on. When the call ends by itself after its notice, the notice says so
and loses its buttons.

The runners' checks of what they can serve run in the background and aren't watched.

## Metering

Every call is counted per bot by day, provider, model, caller (a session by name, or an app by
id), the person and trigger behind it, the chat, the size asked, and the runner and custody plan
it ran under ([Metering](metering.md#the-runner-and-the-plan)): the calls, the images made, edits,
denials, refusals and failures, and what the provider reported spending. Each picture's call is
one record, under the runner that made it (named as the token meters name it, so
`/usage … runner` lines both up) and the plan it ran on; a denial, made before any call, has
neither. `/usage images` (with a range and a
grouping: `user`, `session`, `model`, `day`, `runner`, `plan`; `/usage 7d images model`) and the
`usage` tool's `view: images` read it. OpenTelemetry has `teleclaude.images.calls` and
`teleclaude.images.generated` ([Observability](observability.md)). The tokens each call spent, as
the provider reported them (text and image tokens apart), go to the token roll-up too, under the
route `images.generate` (`/usage route`), and on the GenAI token counters and the call's span
([Metering](metering.md#model-calls)). No prompt and no picture is kept or logged.

## When a call fails

The caller is told what happened in one of five ways, never with the provider's raw error:

- **unavailable:** no runner can make it now (none linked whose plan allows it, the Codex CLI not
  installed or not signed in), with the fix;
- **limited:** the plan's limit is reached, with when it lifts, when the provider says;
- **refused:** the provider's content policy refused the prompt; its reason is shown as data;
- **invalid:** the request can't be made (an empty prompt, a size the provider can't keep, more
  pictures than `max-count`);
- **failed:** anything else; the details go to the log of the runner that made the call only.

Prompts and pictures are never logged.
