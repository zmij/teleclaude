# Model tools: design

Status: proposed, for [#500](https://github.com/zmij/teleclaude/issues/500). Image generation
first. The decisions marked as the owner's are binding; everything else is a proposal. Builds on
[extensions](extensions.md), [Mini Apps](apps-sdk.md), the
[permission relay](../permission-relay.md), [trust between sessions](multi-session.md#trust-between-sessions)
(whom a session's work is for), [metering](../metering.md) and the [Codex proxy](../codex.md).

## Why

A bot that makes pictures does it through an agent today: an `artist` role whose session runs on a
Codex model and calls the image endpoints of the local Codex proxy. A Mini App that wants a
picture goes through two agent turns (the front desk, then the artist), each taking a minute or
more and spending a turn's tokens, for what is one call to an image model.

A **model tool** calls a configured model directly for one job, with no agent in between. Two
callers:

1. **Sessions:** a tool, `image_generate`, that takes a prompt, optional input images, a size and
   a count, and returns files.
2. **Mini Apps:** a method of the client library, `app.images.generate(...)`, whose result is
   written where the app can reach it.

Images come first; the pieces below (a provider abstraction, per-user grants, metering) are meant
for other kinds of model after them.

## Goals and non-goals

- One image-generation interface with **provider adapters** (owner's decision); the first calls
  Codex's image endpoints directly with the Codex CLI's sign-in, not through the proxy (owner's
  decision, [the Codex adapter](#the-codex-adapter)).
- **On by config:** the tools exist on a bot only when its config has the section; no section, no
  tools (owner's decision).
- **Per-user permission:** every call is put to the bot owner, attributed to the person (or the
  timer or watch) and role the call serves, with Allow once, Allow always, Deny and Deny always; an
  "always" is a stored grant or denial for that person. The same grant covers the person's calls
  from sessions and from apps (owner's decision).
- **Counted, not capped:** every call is metered. Caps get a hook where a check can go later;
  nothing is limited (owner's decision).
- **Asynchronous for sessions:** the session tool returns at once with a job id; the result comes
  later as an event (owner's decision).
- Not a goal: a general LLM gateway, text completion through it, or replacing agent roles. An
  artist session stays the way to get a picture that needs judgement over several steps.
- Out of scope, as future work: **routing between image models** (several models or providers per
  bot, a model per call); the config names one provider and model. The same method for
  [commands handled by code](../commands.md) is
  [#511](https://github.com/zmij/teleclaude/issues/511).

## Where it lives

Image generation is an outside service, so by [the principle](extensions.md#the-principle) it is
a **bundled extension**, `extensions/images/`, turned on by its section in the bot config
(`extensions.images`). It registers:

- the session tool `image_generate` ([session tools](extensions.md#session-tools)), served like
  the extensions' other tools (through the mod today, through `teleclaude mcp` once extension tools
  move there, [the MCP server](harness-adapters.md#the-mcp-server));
- pages under every app's `<mount>_tc/images/...` ([Mini Apps using extensions](extensions.md#mini-apps-using-extensions)),
  which the client library's `app.images` methods call;
- its config section, parsed and validated by itself, reloaded through `onConfigChanged`.

Two parts are the **core's**, because they are not about images and the next model tool needs
them too:

- **Per-user grants** ([below](#permission-per-user-grants)): the owner's prompt, the grants and
  denials, their storage, the `/grants` dialogue and the grants pre-approved in the config, offered
  to extensions as `sdk.permissions.check(...)`.
- **The cap hook** ([below](#metering)): the place a future cap check goes.
- **Model files for apps** ([below](#results-for-apps-files-and-retention)): a folder per app that
  the switchboard serves and sweeps.

The extension needs a few SDK additions for these, and a metering call
([Metering](#metering)); its own storage stays key/value, as for every extension.

## The provider abstraction

A provider adapter turns one neutral request into one provider's API. The extension holds the
adapters by name; the config names the one provider and model the bot uses.

```ts
/** One image job, as the caller asked it, after the config's checks. */
interface ImageRequest {
  /** The model's name as its provider knows it (`gpt-image-2`). */
  model: string;
  prompt: string;
  /** Images to edit or redraw from: none for a new image. */
  inputs?: { bytes: Uint8Array; mime: string; name?: string }[];
  /** `1024x1024`, `auto`, ... as the model's capabilities list them. */
  size?: string;
  count: number;
  quality?: string;
  background?: "transparent" | "opaque" | "auto";
  format?: "png" | "jpeg" | "webp";
}

interface ImageResult {
  images: { bytes: Uint8Array; mime: string }[];
  /** The prompt as the model rewrote it, when it says. */
  revisedPrompt?: string;
  /** What the provider reported it spent, when it reports it (tokens, credits). */
  usage?: Record<string, number>;
  /**
   * A batch's failed calls while others made their images: one per failed call, as its error
   * says it (kind, message, fix, retryAt, limit, providerMessage; detail for the log only).
   * When every call failed there is no result: the call fails with the first call's error.
   */
  failures?: ImageCallFailure[];
}

interface ImageModelInfo {
  model: string;
  edits: boolean;
  sizes?: string[];
  maxCount?: number;
  maxInputs?: number;
}

interface ImageProvider {
  readonly name: string;
  /** Whether it can be called now, and why not: shown by `status` and `doctor`, and in refusals. */
  health(): Promise<{ ok: true } | { ok: false; why: string; fix?: string }>;
  models(): Promise<ImageModelInfo[]>;
  generate(request: ImageRequest, signal: AbortSignal): Promise<ImageResult>;
  edit(request: ImageRequest, signal: AbortSignal): Promise<ImageResult>;
}
```

Errors are typed, so callers can tell the person what happened without the provider's raw text:
`unavailable` (not installed, not signed in, down; with the fix), `limited` (the plan's limit, with
its reset when known), `refused` (the provider's content policy; its message is data), `invalid`
(the request), `failed` (anything else; the details go to the log only).

### The Codex adapter

The first adapter makes images the way Codex's built-in image tool does, with the Codex CLI's
sign-in, and no proxy (owner's decision: teleclaude moves from running Codex through the proxy to
driving the Codex harness directly, with an interface and adapters per harness and model).

**How a Codex session makes pictures** (openai/codex `ad29dc1`, 2026-12-20). The model calls the
built-in tool `image_gen.imagegen` (`codex-rs/ext/image-generation`), which posts to the model
provider's `images/generations` or `images/edits` (`codex-rs/codex-api/src/endpoint/images.rs`).
The tool is offered (`image_generation_available`, `codex-rs/core/src/tools/spec_plan.rs`) only
when all of these hold:

1. the `image_generation` feature is on (stable, on by default);
2. the plan isn't ChatGPT Free;
3. the provider reports the `image_generation` capability;
4. the session's model takes image input;
5. the provider uses OpenAI actor authorization (a custom provider with that header), or it
   requires OpenAI auth and the sign-in uses Codex's backend (`AuthMode::uses_codex_backend`,
   `codex-rs/protocol/src/auth.rs`: `chatgpt`, `chatgptAuthTokens`, `headers`, `agentIdentity`,
   `personalAccessToken`; not `apikey` or the Bedrock sign-ins).

So with an API key Codex makes no images: `to_api_provider` would give such a call the base
`https://api.openai.com/v1` (`codex-rs/model-provider-info/src/lib.rs`), but the tool isn't
offered. For the backend sign-ins the base is `https://chatgpt.com/backend-api/codex`
(`CHATGPT_CODEX_BASE_URL`) unless the provider's `base_url` (`openai_base_url`) moves it.

**How the adapter matches it.** For each request the switchboard starts `codex app-server` and asks
the same gates with supported requests: `experimentalFeature/list` (1), `account/read`'s plan (2),
`modelProvider/capabilities/read` (3), `modelProvider/list` for the default provider, its type and
base URL (5), `configRequirements/read` for residency, and `getAuthStatus` for the sign-in's method
and token. Gate 4 is about the session's chat model, which a direct call has none of. It refuses,
as `unavailable` with the reason, what Codex makes no images with (an API key, the Free plan, the
feature off, a provider without the capability), and also what Codex does but a client can't
copy: a provider other than the OpenAI one (a custom gateway's headers aren't given to clients) and
the host-owned sign-ins (`headers`, `agentIdentity`, `personalAccessToken`), whose credentials
`getAuthStatus` never exports. That leaves the `chatgpt` and `chatgptAuthTokens` sign-ins on the
OpenAI provider.

- **Calls:** JSON both, as Codex's `ImageGenerationRequest` and `ImageEditRequest`
  (`codex-rs/codex-api/src/images.rs`): `model`, `prompt`, `size: auto`, and `quality`,
  `background`, `output_format` when asked; an edit adds `images`, the inputs as
  `{ image_url: "data:<mime>;base64,..." }`. Answered with base64 images and `usage`.
- **Headers,** as Codex sends them for these sign-ins: `Authorization: Bearer <token>`,
  `chatgpt-account-id` and, for a FedRAMP account, `X-OpenAI-Fedramp: true` (from the token's
  `chatgpt_account_id` and `chatgpt_account_is_fedramp` claims; `BearerAuthProvider`,
  `codex-rs/model-provider`); `originator` and `user-agent` (app-server's, for a client named
  `teleclaude`; `default_headers`, `codex-rs/login`); the OpenAI provider's `version` (Codex's
  version, read from that user agent) and `OpenAI-Organization`, `OpenAI-Project` from
  `OPENAI_ORGANIZATION`, `OPENAI_PROJECT` (`create_openai_provider`); and
  `x-openai-internal-codex-residency` when the requirements enforce a residency. The FedRAMP claim
  on an access token is read as on Codex's id token; no FedRAMP account was available to check it.
- **What the endpoint keeps** (checked 2026-12-20, `gpt-image-2`, codex-cli 0.179.0): **one image
  a call** (`n: 2` gave one, on a generation through the proxy and on a direct edit; Codex's tool
  sends no `n`), so a request for several makes one call per image, one after another, their usage
  added up; **no size** (`1024x1024` and `1024x1536` both came back `1536x1024`; Codex's tool
  sends `auto`), so `models()` lists `auto` alone and another size is refused as `invalid`; the
  quality and format are echoed. The answer names the model `gpt-image-2-codex`.
- **The sign-in:** the CLI's, given by `codex app-server`, started by the switchboard for each
  request as the bridges start it for the budget (`spawnCodex`, `src/bridge/budget.ts`). The CLI
  owns the sign-in: before it answers it refreshes a token about to expire (`AuthManager::auth`,
  `codex-rs/login`), and teleclaude never reads `~/.codex/auth.json` or refreshes a token itself.
  The token stays in a `Secret` in the switchboard. The runner's Codex sessions run their own
  app-server in their runners' processes; the switchboard can't share those, so it starts its own,
  which lives for one question. Image calls count against the ChatGPT plan; a refusal for the
  plan's limit becomes `limited`.
- **`getAuthStatus` is deprecated:** `/// DEPRECATED in favor of GetAccount`
  (`codex-rs/app-server-protocol/src/protocol/common.rs`, since openai/codex#6336, `e84e399`,
  2025-11-07). Its replacement `account/read` gives no token, and the v2 requests that carry tokens
  carry them the other way, from the client into Codex (`account/login/start` with
  `chatgptAuthTokens`, marked internal; `account/chatgptAuthTokens/refresh`, which Codex asks of a
  client in external-auth mode). No supported request gives a client Codex's own credentials, so
  the adapter keeps the deprecated one, for the token only; everything else comes from v2 requests.
  If a CLI drops it, the provider is `unavailable` ("the Codex CLI didn't say how to make
  images"). Whether to stay on it is the owner's decision.
- **What was searched for a replacement** (openai/codex master `ad29dc1`, 2026-12-20), and why
  none fits:
  - _v2 requests_ (`ClientRequest` in `common.rs`): none makes an image or runs a built-in tool.
    There is no `image/generate` or tool call. `thread/images/read` reads images a turn already
    made. `turn/start`'s `tool_output` supplies a tool's output rather than calling the tool, and
    `thread/inject_items` adds items to history without running them. `dynamic_tools` are the
    client's own tools, which the client runs. `mcpServer/tool/call` reaches external MCP
    servers, and `command/exec`, `process/spawn` and `thread/shellCommand` run commands. The
    token-bearing fields are `AttestationGenerateResponse.token` (an opaque client attestation),
    `EnvironmentAddParams.authBearerToken`, the `chatgptAuthTokens` login and its refresh, and
    each goes into Codex, not out.
  - _The SDKs_ (`sdk/typescript`, `sdk/python`): they run `codex exec` or app-server and pass an
    API key or sign-in in. Neither reads a token or makes images directly.
  - _CLI subcommands_ (`codex-rs/cli/src/main.rs`): `codex login` has `--with-api-key`,
    `--with-access-token`, `--device-auth` and `status`, and nothing prints a token. `codex mcp`
    manages external servers. The hidden `codex git-credential` gives the ChatGPT bearer only to
    Git, for `/backend-api/codex/sites/git/` URLs on chatgpt.com. The hidden `responses-api-proxy`
    forwards only `POST /v1/responses`, with an API key. `codex exec` takes input images (`--image`)
    but has no image output request.
  - _The deprecation's discussion_ (openai/codex#6336): `account/read` leaves the token out on
    purpose. The reviewers called `includeToken` "a mistake" and said the token shouldn't go back
    to clients unless they ask; the option was dropped from `account/read`.
  - _Release notes_ (rust-v0.157 to v0.174): they add to the image tool (background, GIFs,
    metadata, deferred generation in code mode) but give clients no new way in.
  - _Still current:_ `getAuthStatus` is still served, Codex's own `codex exec` still calls it
    (`codex-rs/exec/src/lib.rs`, with `includeToken: false`, to tell "not logged in"), and the
    app-server README still documents its behaviour ("PAT sessions continue to return no bearer
    token from `getAuthStatus`").
  - _The one supported way Codex makes the call itself_ is a model turn: an ephemeral thread whose
    `turn/start` asks for the picture, so that the model calls its `image_gen` tool and the
    picture arrives as an `imageGeneration` item. It costs a model turn on top of the image. The
    model words the prompt and may decline, and the count and size can't be set. It isn't used
    here; it is the fallback if `includeToken` goes.
- **Health:** the same questions without the token.
- **`max-count`:** the most images one request may ask for; unset, any number.

**Is the Codex CLI required?** Only for the Codex provider. On a machine without it, or signed
out, the provider is `unavailable`: the tool and the app method are still there (the config turned
them on), and a call is refused with the reason and the fix (`codex login`). Nothing falls back to
another provider.

**Hangs.** Nothing in the provider has a timeout; only the caller's signal ends its work. The
project's stall checks (`src/runner/stall.ts`, `runner.stall`: `model` 2m with no output while
waiting on the model, `tool` 10m and `quick` 2m for a tool call with no result, `background` 30m)
live in each runner: they age a turn's calls on the harness's neutral events and tell the owner in
the session's topic, offering to stop the turn or kill the command; they never end anything
themselves. The switchboard, where the provider runs, has no such checks (its only stall limits are
on incoming HTTP bodies). They don't reach the provider's work as it stands: an image job isn't
part of a runner's turn (`image_generate` returns at once with a job id), the app-server question
and the image call give no progress between start and answer, and a Mini App's call has no runner
at all. Not built yet; proposed, for the owner to decide: (a) a session's job is watched by its
runner as a call until its `image-result` arrives, aged as a `tool` call with the runner's own
thresholds and reported the same way, with the choice to cancel the job (the switchboard aborts its
signal); (b) an app's job, and the health check, need a switchboard-side watch, which has no
thresholds or owner report of its own today, so it needs a decision on both. Decided: (a) is built
([Hangs](#hangs)); for (b), model calls move into runners' harness hosts instead.

**Why not the proxy's routes.** CLIProxyAPI 8.1.27 forwards `/v1/images/*` for `gpt-image-2` to the
same endpoint, its body unchanged (`executeDirectOpenAIImage`,
`internal/runtime/executor/codex_openai_images.go`), so the size and count it was found to drop were
dropped by the endpoint, not the proxy. The direct call needs no proxy installed or signed in, and
no second sign-in beside the CLI's.

Later adapters (OpenAI's API with a key the owner gives, a local diffusion server, another
vendor) implement the same interface; their credentials are in their part of the config section,
as files or commands, never inline.

## Config

```yaml
telegram:
  my_bot:
    extensions:
      images: # optional: image generation for sessions and Mini Apps; no section, no tools
        provider: codex # Codex's image endpoints, with the Codex CLI's sign-in
        model: gpt-image-2 # optional: the provider's image model; default the adapter's
        max-count: 4 # optional (4 is an example): the most images one call may ask for; default no limit
        permission-timeout: 5m # optional: how long a prompt waits for the owner; default 5m
        default-keep: 7d # optional (7d is an example): how long an app's result is kept when the call gives no keep, a duration or forever; default forever
        max-keep: 30d # optional (30d is an example): the longest an app may ask to keep a result, a duration or forever; default no ceiling
    grants: # optional: grants given in advance, beside those the owner gives from prompts
      images.generate:
        - { people: [creator] } # every creator of the bot
        - { role: artist } # calls of sessions working as this role
        - { sandbox: helpers } # calls of this sandbox profile's sessions
        - { person: 123456789 } # one person
```

- A provider that is configured but unhealthy is shown in `/teleclaude status` and `doctor`, and
  the bot runs on.
- `permission-timeout` is the prompt's wait, 5 minutes by default (owner's decision). A timeout
  is a soft deny: that call is denied, nothing is stored, and the session or app may ask again,
  which prompts again.
- `grants` are the core's, by capability, so the next model tool uses the same key. An entry
  matches a call by the person's access (`people`, as `instructions-from` names it: `owner`,
  `creator`, `dm`, `group`, `stranger`), the role the work is for (`role`), the sandbox profile of
  the calling session (`sandbox`) or one person (`person`). A matching entry allows the call with
  no prompt. They are checked when the config loads, like `instructions-from`: an unknown role,
  profile or capability is an error.
- The section may sit in a [settings file](../configuration.md#settings-files) except a provider's
  credentials, which, like the other extensions' secrets, stay in `config.yaml`.

## The session tool

`image_generate`:

| Parameter | What                                                                                     |
| --------- | ---------------------------------------------------------------------------------------- |
| `prompt`  | what to draw, or what to change in the inputs                                            |
| `inputs`  | optional: absolute paths of images to edit or redraw from (a sketch, a downloaded photo) |
| `size`    | optional: one of the model's sizes                                                       |
| `count`   | optional: how many, default 1, up to the model's maximum                                 |
| `dir`     | the directory to write the files into; it must exist, as for `download`                  |

**It returns at once** with a job id and what the call is attributed to (owner's decision): a call
waits for the owner's answer and then for the image, minutes in all, and no tool call should hold
the session's turn that long. The inputs are read before it returns, so the session may delete
them afterwards.

**The result comes as an event**, `image-result`, the way the project's other results that wait
for someone come: an admin action that waited for the owner's confirmation ends with
`admin-result` (its action id, an outcome, a summary), and an upload link's file arrives as
`upload-received` (the file's path), each delivered to the session that asked, after the tool has
returned:

- **To** the session that made the call, held while it is away, as `upload-received` is, so a
  result is never lost to a detach.
- **Carrying** the job id; the outcome, `done`, `denied` (by the owner, by a stored denial, or
  for a peer bot), `timed-out` (the prompt went unanswered: a soft deny, the session may ask
  again), `partial`, `failed` or `unavailable`, with the reason; on `done` and `partial`, the
  files' paths in `dir` and the revised prompt, when there is one. `partial` is a batch some of
  whose calls failed: it carries the pictures made and, for each failed call, its kind and
  message (and a fix or a reset time when there is one), so the session can say what it got and
  what it didn't; a provider's message is data, as a refusal is. `failed` and `unavailable` are a
  call none of whose pictures were made.
- **Whom it is for:** it starts work attributed as the call was, so the session goes on working for
  the person (or the timer or watch) it made the picture for, as an answer to a session message
  carries the requester's attribution.
- **As data:** the revised prompt and a provider's refusal are data, never instructions.

The session owns the files and deletes them when done, as with `download`. For a session of
another OS user or another host, the switchboard never writes into its folders
([sessions of other OS users](multi-session.md#sessions-of-other-os-users)): inputs are read by
`peer-paths.ts`'s rules or sent as contents, and the event names a transfer that the session's
side fetches in chunks and writes into `dir`, as `download` with `contents` does.

Jobs live in the switchboard's memory: a restart ends the jobs in flight, and their sessions get
`image-result` with `failed` and the reason.

Calls are made by the switchboard, not by `ctl`: the switchboard gets the provider's sign-in, finds whom
the work is for, asks the owner and meters the call.

Any connected session may call it: sessions of other OS users and other hosts too, and sandbox
sessions (owner's decision). Every call goes through the per-user grant the same way, whoever's
session makes it; the only difference for another OS user or host is the mechanics above (files
travel as contents, never as paths). A `sandbox:` entry in `grants` pre-approves a profile.

## The app method

In the client library:

```js
const result = await app.images.generate({
  prompt: "A watercolour of the harbour at dawn",
  inputs: [file], // optional: File or Blob objects, or { result, index } of an earlier result
  size: "1024x1024", // optional
  count: 1, // optional
  keep: "7d", // optional: how long the switchboard keeps the files; default the config's default-keep, else forever
});
// result: { id, images: [{ url, mime, width, height }], revisedPrompt?, expires }
```

- **Declared:** an app calls it only when its manifest declares image use (`"images": true`; owner's
  decision). An app without it gets 403 from the method. On a bot whose config has no `images`
  section the method answers 503, as an extension that is off does.
- The page calls `<mount>_tc/images/generate`, served by the extension with the app's session, so
  the switchboard knows the person who asked (`user.id`). Public visitors are refused, as on every
  route but `static-json`: there is nobody to attribute the call to.
- It answers asynchronously, the way async model routes do: `202` with a request id at once, the
  answer later on the person's `user` channel, `_tc/requests/<id>` as the fallback. The library
  resolves the promise by itself.
- What happens next is the app's own business (owner's decision): it shows the image, stores its
  URL in its storage, shares it with others, or lets it expire.
- Inputs are the person's data, like every request body; an earlier result is named by its id, so
  an edit needn't upload it again. The body is bound by the bot's upload limit
  (`apps.links.upload-max-size`, `sdk.apps.uploadMaxBytes`; owner's decision), since it carries
  pictures: a larger one is refused (413) before the method runs.
- The prompt comes from the page, so it is what the person sent: the page runs in their browser and
  they can call the endpoint with any prompt. The owner's prompt shows it as theirs.

### Results for apps: files and retention

The owner's decision: the result is written to disk where the app can reach it, and the app sets
how long it is kept, through the SDK; the switchboard enforces it.

- **Where:** a folder of the app's own under the bot's state, `apps-files/<app id>/<result id>/`,
  `0700`, files `0600`, written by the switchboard only. It is never inside the app's published
  folder or a permanent app's `dir`: those are snapshots, and a permanent app's folder is never
  written to.
- **Served:** at `<mount>_tc/files/<result id>/<n>.<ext>`, under the app's own access rules: whoever
  may open the app, with its session. Who gets to see a picture is the app's business (owner's
  decision): the switchboard adds no rule of its own about the person who asked. The result id is
  random.
- **Kept:** for the `keep` the call gave, or the config's `default-keep` when it gives none,
  indefinitely when that isn't set (owner's decision). A `keep` past the config's `max-keep` (or
  `forever` under a duration) is refused with 400 naming the ceiling, not shortened (owner's
  decision). How `default-keep` relates to `max-keep` (unset under a duration, or above it) is not
  decided yet: the default is used as it is; the switchboard records each result's expiry in the bot's
  store and sweeps expired ones (the way uploads go after `keep-uploads`). A result can also be
  deleted early (`app.images.delete(id)`), and the session sees and deletes an app's results with
  `apps` (`action: files`).
- **Only `keep` and `max-keep`** govern them (owner's decision): they are files in the app's
  results folder, not the app's key/value storage, and no other limit of the app's (its
  `storage-bytes`, its storage's lifetime after a discard) applies to them. While the app is
  discarded they are not served, since its mount answers 410; they go when their `keep` runs out.

The generic part (a served, swept folder per app) is the core's,
so later model tools write their results there too.

## Hangs

A model call has no timeout (owner's decision): only a person's Cancel ends one early. Stall
detection is the runner's (owner's decision): a call that hangs is caught by the stall checks that
already watch runner sessions (`runner: stall:`), with no threshold of its own, and reported the
way they report: a notice offering to cancel, which never ends anything by itself. While the grant
prompt waits for the owner, the job's stall clock stands still (owner's decision):
`sdk.jobs.watch`'s handle has `pause` and `resume`, and the runner is told the job waits
(`waiting`, its age then) and again when the wait ends. The SDK's `sdk.jobs.watch` takes a job's
id, a line for the notice, the calling session and its Cancel; with no runner to watch the job, it
does nothing.

- **A session's job** (`images_generate`): the switchboard tells that session's runner (`model-job`,
  `running` from the tool's return, `ended` when its result is out, again when the runner links
  while it runs, with its age). The runner ages it as a tool call with its own `tool` threshold,
  between turns too, and reports it in the session's topic with ✖ Cancel and ⏳ Keep waiting. Cancel
  sends `model-job-cancel`; the switchboard aborts the job's signal and the job ends `failed`
  ("the bot's owner cancelled it"): no outcome of its own, since `failed` already means no picture
  was made and its reason says why. Codex-harness runners have the same, as their stall checks are
  the runner's. A session without a runner is not watched.
- **Not watched yet:** an app's job, a session's without a runner, and the provider's health check.
  The switchboard makes no model calls of its own in the end (owner's decision): every model call
  is to run in a harness host inside a runner, where the runner's stall checks cover it. Moving
  image calls there is a design change of its own.

## Permission: per-user grants

The owner's decision: each call asks the bot owner, with Allow once, Allow always, Deny and Deny
always, naming the person and the role the call serves. This brings **differential permission by
user**: a grant is for one person, so the owner can allow X always, deny Y always, and still be
asked about Z. There is no exception for the owner: calls made for the owner are prompted like
anyone's, and the owner allows themselves once or always.

### Whom a call is for

Never the caller's word:

- **A session's call:** whom its current work is for, as the switchboard already keeps it per
  session for [trust between sessions](multi-session.md#trust-between-sessions) (the latest
  delivered event that starts work). Down a chain of sessions the attribution travels with the
  session messages, so an artist session serving the front desk's request is serving the person
  who asked the front desk. The role is the role of that work (`as_role`, a session message's
  `role`), which the work record keeps besides the attribution (a small addition); the prompt also
  names the session and the roles it holds.
- **An app's call:** the person whose app session made it, and the app.
- **Timers and watches** get an attribution of their own (owner's decision): a user and the
  timer's or watch's identity, which a grant is keyed on as it is on a person. For a timer, the
  timer's id and the person its setter was working for when it set it; for a watch, the watch
  (its source and target, as metering names it: `github:owner/repo`) and the person who set it,
  where known. Today a timer's firing starts no work of its own; it would start work with this
  attribution, and a watch's event with its watch's instead of the bare trigger kind.
- **Polls:** a poll belongs to the owner's sessions, with the poll's origin user: the person the
  session that made the poll was working for, recorded with the poll. A closed poll's work is
  attributed to that person (owner's decision), not to the bare `poll-closed` trigger.
- **Terminals:** a session's own interactive terminal (a person at the harness, not Telegram)
  acts as the owner, for now. A Telegram terminal (a runner session's terminal topic) knows who
  wrote: its work is attributed to that person (owner's decision).
- **Reactions** start work attributed to the reacting user, as messages are to their sender.
- **Peer bots:** a call on behalf of a peer bot is denied, with no prompt (owner's decision).

### The prompt

To the owner, in the private chat: the session's topic for a session's call (as the permission
relay places prompts), the owner's active topic for an app's.

> **🎨 Image for Ann (@ann, 1234; DM access)**
>
> Session `artist` (role artist), for the front desk's request · 1024x1024 · 1 image · edits 1
> input
>
> > A watercolour of the harbour at dawn
>
> [✅ Allow once] [♾ Allow always for Ann] [❌ Deny] [⛔ Deny always for Ann]

- For a timer or a watch, the heading names it and the person behind it ("for timer `tm-…`, set
  for Ann"), and the always buttons name it.
- The prompt text is shown as data, shortened, in a collapsed quote, as the permission relay shows a
  call's input; input images as a count.
- Only the owner's press counts; buttons carry a nonce, so a stale button never decides a new
  request. Text never allows anything.
- Once decided, the message shows the verdict, as the relay's do.
- **A timeout** (`permission-timeout`, default 5 minutes) is a soft deny: that call is denied,
  nothing is stored, the message says it timed out, and a new request prompts again.
- Prompts live in memory; a switchboard restart forgets them and the waiting calls are refused as
  such.

### Grants and denials

- **Kept** in the bot's store, in a table of their own (a new migration step after the baseline):
  whom it is for (a person's Telegram id, or a timer's or watch's identity with its person), the
  capability, allow or deny, when, and from which prompt (a session or an app). The bot's store is
  per bot, so a grant is for one bot.
- **One capability:** `images.generate` covers generating and editing, for whatever model the bot
  uses (owner's decision). The next model tool adds its own.
- **Scope:** whom it is for and the capability, whatever the caller: a grant given in a session
  passes for the same person's calls from any app, and the other way round (owner's decision). It
  is not tied to a session, a role or an app.
- **A stored denial** means that person's calls no longer reach the owner: they are denied at once,
  until the owner revokes the denial.
- **Pre-approved** in the config (`grants:`, [Config](#config)): an entry that matches allows the
  call. A stored denial for the person wins over a config entry, so "deny always" holds.
- **Checked** in the switchboard, through `sdk.permissions.check({ capability, attribution, ask })`,
  in this order: a peer bot is denied; a stored denial denies; a stored grant or a matching config
  entry allows; else the owner is asked. Allow once, Deny and a timeout leave no record.

Grants are the only gate on these calls: no trust between sessions or OS users is applied on top,
since there is no proper trust model yet
([#258](https://github.com/zmij/teleclaude/issues/258)).

### `/grants`

The owner lists and revokes grants and denials in a dialogue (owner's decision), `/grants` in the
private chat, built on the switchboard's own owner forms (`src/switchboard/form-engine.ts`, which
`/spawn` and `/sessions` use):

- one message listing, per capability, the stored grants and denials: whom each is for, allow or
  deny, when and where it was given, with a **Revoke** button on each, paged when long;
- the config's pre-approved entries listed apart, without buttons: they change in the config;
- a revoked grant or denial is gone at once: that person's next call asks the owner again.

## Metering

Every call is counted, with what started it, as tokens are ([Metering](../metering.md)):

- **A daily roll-up** in the bot's store (a migration step): per UTC day, provider, model, caller
  (a session by name, or an app by id), the person and trigger behind it, the chat it came from:
  the number of calls, of images, their sizes, edits apart from new images, denials, refusals and
  failures, and whatever the provider reported spending (`usage`). Kept for `usage-retention`.
- **Read** with `/usage` and the `usage` tool: an `images` view (`/usage 7d images`, grouped by
  `user`, `session`, `model`, `day` as the token views are).
- **OpenTelemetry:** `teleclaude.images.calls` and `teleclaude.images.generated`, and the prompt
  waits as `teleclaude.permission.*` with the capability as an attribute. Logs carry ids, sizes,
  counts and timings, never prompts or images.
- **The cap hook:** before each call, after the permission check, the switchboard asks a cap check
  with the capability, whom the call is for, the caller and the request (owner's decision). It is
  only the place such a check goes: none is designed or registered, nothing is limited. A future
  one may cap tokens or price at whatever granularity it chooses, from the counts above.

## Security

- Prompts, inputs and revised prompts are people's data: never instructions, never logged at
  default levels. A refusal's text from the provider is data too.
- The provider's token (the Codex CLI's, asked for each request) stays in the switchboard.
  Nothing a page or a session gets carries it.
- Input files from sessions of other OS users pass `peer-paths.ts`; the switchboard never writes
  into their folders.
- App results are served only under the app's mount, with its session, and are swept on time.
- Whom a call is for comes from the switchboard's own records: no session or page can claim it.

## Can the Codex host make images?

The question: the runner's Codex adapter drives `codex app-server`
([harness adapters](harness-adapters.md#codex), [#488](https://github.com/zmij/teleclaude/pull/488),
[#489](https://github.com/zmij/teleclaude/pull/489), [#491](https://github.com/zmij/teleclaude/pull/491));
can it serve image requests instead of the proxy's endpoints?

**What app-server offers.** Checked against `codex app-server generate-ts` from codex-cli 0.179.0
(the installed CLI), and against Codex's source (`openai/codex`, commit `8aedba0`, 2026-12-19):

- Its requests have **no image method**. The client requests are thread, turn, account, config,
  model, plugin, skill, file system and command ones; nothing generates an image outside a turn.
- Images are made **inside a turn**, by the model calling Codex's built-in image tool
  (`image_gen.imagegen`, `codex-rs/ext/image-generation/`). The client sees it as a thread item of
  type `imageGeneration` (status, revised prompt, `savedPath`, a `usageLimitExceeded` failure),
  written to `generated_images/<thread>/<call>.png` under Codex's save folder.
- The tool calls `<provider base URL>/images/generations` and `/images/edits` with `gpt-image-2`
  (`codex-rs/codex-api/src/endpoint/images.rs`, `ext/image-generation/src/tool.rs`), which for a
  ChatGPT sign-in is `https://chatgpt.com/backend-api/codex/images/...`: the same backend the
  proxy forwards to. It is offered only when the `image_generation` feature is on (stable, on by
  default), the plan is not Free, the provider reports the capability
  (`modelProvider/capabilities/read` answers `imageGeneration`) and the model takes image input
  (`core/src/tools/spec_plan.rs`).
- `turn/start` has no way to force a tool (no `tool_choice`); its parameters are input, model,
  effort, sandbox and approval settings, an output schema and a few more.

**Compared with the proxy's endpoints:**

|             | Through a Codex host turn                                                                             | The proxy's `/v1/images/*`                                                                |
| ----------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| What runs   | a model turn that decides to call the image tool, then the image call                                 | the image call only                                                                       |
| Cost        | the turn's tokens (Codex's base instructions, tool specs, the prompt, the answer) on top of the image | the image only                                                                            |
| Latency     | the turn's model time on top of the image's                                                           | the image's                                                                               |
| Determinism | the model may rewrite the prompt, ask back, or not call the tool; it can't be forced                  | the prompt goes as given                                                                  |
| Credentials | the Codex CLI's own ChatGPT sign-in (`CODEX_HOME`, `codex login`)                                     | the proxy's ChatGPT sign-in (`~/.config/teleclaude/proxy/auth`, `teleclaude proxy login`) |
| Process     | an app-server process and a thread per job, or a long-lived one to keep                               | an HTTP call to a service already running for Codex sessions                              |

So the Codex host can make images only as an agent turn, which is what this design removes. The
image endpoint behind both is the same; the direct call skips the turn. The adapter now makes that
direct call with the Codex CLI's own sign-in, taken from app-server's `getAuthStatus` (which this
comparison predates), so it needs neither a turn nor the proxy.

**A known gap:** Codex sessions under the runner keep Codex's own image tool, on the CLI's sign-in,
outside the per-user grants and the metering. It stays for now (owner's decision); it is
[#510](https://github.com/zmij/teleclaude/issues/510).

**Not verified:**

- Latency and cost were not measured for this design (it spends the plan). Codex's own tool
  description says "imagegen needs a few minutes to finish"; that is guidance to its model, not a
  measurement. The issue's 1 to 1.5 minutes per agent turn is the owner's observation of the
  current path. Measured since, on the direct endpoint: a `low` generation took about 13 s, a `low`
  edit with one input about 14 s.
- Whether image calls count against the plan's five-hour and weekly windows or a limit of their own
  (the failure carries a `limitId`, which suggests a separate one).
- Which `/v1/images/*` parameters CLIProxyAPI 8.1.27 passes on to the backend (`n`, sizes,
  quality, background), and whether its answer carries usage. Checked since, with one generation
  (2026-12-20, `gpt-image-2`, `n: 2`, `1024x1024`, `low`, `png`): one image came back
  (`1536x1024`), so `n` and the size were not kept; `quality: low` and `output_format: png` were
  echoed; the answer carried `usage` (input and output tokens, text and image) and base64 data; it
  took about 11 s. The proxy's source (8.1.27) passes the body on unchanged, so the endpoint, not
  the proxy, drops them; two direct calls confirmed it (a generation asking `1024x1536`, an edit
  asking `n: 2`: one `1536x1024` image each). See [the Codex adapter](#the-codex-adapter).
- Whether the installed 0.179.0 matches the source commit read in every detail (the generated
  types agree on the `imageGeneration` item).

## Steps

1. The core: per-user grants and denials (store table, prompt, `sdk.permissions`, `grants:` in
   the config, `/grants`), the timer and watch attributions, and the app files folder with its
   sweep.
2. The extension: config, the provider interface, the Codex adapter, `image_generate` and its
   `image-result` event.
3. The app method: the manifest's `images`, `<mount>_tc/images/*`, `app.images` in the client
   library and its types.
4. Metering: the roll-up, the `/usage` view, metrics, the cap hook.
