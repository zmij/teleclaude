# Model tools: design

Status: proposed, for [#500](https://github.com/zmij/teleclaude/issues/500). Image generation
first; the grants, the extension, the app method and the metering are built, and the calls run in
the runners ([Where model calls run](#where-model-calls-run), built on the owner's
[Decisions](#decisions)): the switchboard makes none of its own. The decisions marked as the
owner's are binding; everything else is a proposal. Builds on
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

The provider's call itself is not the extension's: it runs in a runner
([Where model calls run](#where-model-calls-run)).

## Where model calls run

Decided ([Decisions](#decisions) has the owner's answers); being built. Before it, the provider
runs in the switchboard: a job
(`extensions/images/jobs.ts`) checks the grant, asks the cap hook, then calls the Codex adapter
(`codex.ts`, `codex-sign-in.ts`), which starts a `codex app-server` as the switchboard's OS user,
takes the sign-in's token from it and posts to the image endpoint; then the job meters the call
and writes the files. That puts a model call, and a model's credentials, in the switchboard.

The owner's decisions:

- **The switchboard makes no model calls of its own.** Every model call is made in a harness host,
  and harness hosts live in runners. The provider may not even be available on the switchboard's
  host (no Codex CLI, no sign-in there).
- **A harness host advertises what it can call as facts.** Serving image generation is an opt-in,
  on the plan the provider's call would use ([below](#the-opt-in-on-the-plan)).
- **No session needs to run.** A call goes to any runner that can make it: one whose host has the
  harness installed and whose plan allows the capability. The calls can run in parallel.
- **Mini Apps follow the same rules.** The app's own session may have no image capability: it
  doesn't matter, since the call goes to a capable runner, not to it.
- **No suitable runner, no images.** The job ends `unavailable`; it is not queued, and nothing
  falls back to the switchboard.
- **Stall detection on a model call is the runner's.** Interactive sessions aren't watched: their
  user is the stall detector.
- Kept as decided: the per-user grants (Allow once or always, Deny or Deny always, the five-minute
  soft deny, no exception for the owner, peer bots denied), the metering, `default-keep` (unset:
  indefinitely; [#523](https://github.com/zmij/teleclaude/pull/523)) and `max-keep` (a longer `keep` is refused), results that come later (the
  `image-result` event, the app's reply), one call per image, a call that fails failing alone
  (`failures`, the `partial` outcome), and the size always `auto`.

### What stays, what moves

| In the switchboard (the images extension and the core)                                                    | In the runner (its harness host)                                          |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| the session tool and the app method, their input checks, reading the inputs                               | the provider adapter (Codex's, and later ones)                            |
| whom a call is for, the per-user grant and its prompt                                                     | the provider's sign-in (`codex app-server`, the token), which stays there |
| the cap hook                                                                                              | the call itself, one picture each                                         |
| picking runners and spreading the job's calls across them                                                 | the check of what it can call, reported as facts                          |
| putting the calls' pictures and failures together (`done`, `partial`, `failed`, `unavailable`)            | the stall check on each call it makes, with Cancel                        |
| the metering, from what the calls report                                                                  |                                                                           |
| writing the files (a session's `dir`, an app's results folder), keeping and sweeping them, `image-result` |                                                                           |

The job stays where it is and keeps its order (grant, cap hook, calls, metering, files); only its
provider step changes, from an adapter in the switchboard's process to calls over the runners'
links. No credential reaches the switchboard, and nothing the runner sends carries one.

### Capabilities as facts

Each harness host knows which model tools it can serve, and the runner reports them on each of
its links, as it reports its models for spawns (`models` in its `runner` claim, `spawn-models` when
they change):

```ts
/** One way a runner can make a model call: a capability through one harness and plan. */
interface ModelCapability {
  /** The grant's capability: `images.generate`. */
  capability: string;
  /** The provider adapter (`codex`) and the harness whose installation and sign-in it uses. */
  provider: string;
  harness: string;
  /** The custody plan it calls on: a runner without custody makes no calls. */
  plan: string;
  /** What the adapter's models offer (today's `ImageModelInfo`: model, edits, sizes, ...). */
  models: ImageModelInfo[];
  /** Whether it can be called now, and why not, with the fix: what `status` and `doctor` show. */
  ready: { ok: true } | { ok: false; why: string; fix?: string };
}
```

- **Reported** in the `runner` claim (`modelFacts`) and, when they change, in a new request from
  the runner's link, `model-capabilities`, carrying the whole of them: the runner's random id (its
  several links, one per session and bot, are one runner), the harnesses installed on its host
  that serve model tools, and the capabilities. Only runners report them: an interactive session's
  plugin doesn't.
- **A fact of a harness and a plan** (owner's decision): a capability found through harness X on
  plan P can run on any runner of the same OS user that can run X. A plan is an OS user's on a
  host (each has its own custodian), so the switchboard keeps, per user and host, the newest report
  of each harness, plan and capability from any of that user's runners, and offers it on each of
  that user's runners that reports X among its harnesses.
- **What makes one:** the harness is installed on the runner's host (for `codex`, the Codex CLI on
  the runner's `PATH`), a plan of the runner's OS user allows the capability
  ([below](#the-opt-in-on-the-plan)), and the adapter's own check passes. For Codex that check is today's `health()`: the gates Codex's
  own image tool decides on, asked of `codex app-server` without the token (the feature, the
  plan, the provider's capability, the provider and its base URL, the sign-in's method). A
  capability whose harness is installed and whose plan allows it, but whose check fails, is
  reported with `ready: false` and the reason, so the owner can see why a runner doesn't make
  pictures; one whose harness isn't installed or whose plan doesn't allow it isn't reported.
- **When it is checked** (owner's decision): when the runner starts and when it spawns a session,
  reporting a change; nothing else checks it (no timer, no check again after a call ends
  `unavailable`). The check runs in the background, and nothing watches it: it has no stall check
  and no Stop. Each call still asks the gates afresh, so a stale fact costs one `unavailable` call,
  never a wrong picture.
- **Not the declared capabilities.** A session's `capabilities` (`codex`, `xcode`;
  [session facts](session-metadata.md#capabilities-per-running-instance)) are declared in a config
  and never probed, and only routing compares them. Model capabilities are found by the harness
  host and used only to pick runners for model calls. They don't mix: a declared `codex` says
  nothing about images, and a model capability is no routing fact.
- Claude Code has no image capability, so a Claude host reports none; the list is per harness,
  and the next model tool adds its capability where a harness can serve it.
- **Where the adapter answers:** an optional hook on the harness adapter (adapters are looked up
  by name, `HARNESS_ADAPTERS` in `src/runner/harness/adapters.ts`), such as
  `modelCapabilities?(plan, env): Promise<ModelCapability[]>`. The runner calls it once per
  harness installed on its host, not per session, so a runner with every session stopped still
  makes pictures. The Codex image adapter sits beside the Codex host and is reached through that
  hook; the Claude adapter leaves it out.

### The opt-in on the plan

The owner's decision: the plan says which model tools it may serve, in `custody.yaml`
([credential custody](credential-custody.md)), by the grants' capability names:

```yaml
plans:
  chatgpt:
    provider: codex
    kind: codex-home # a Codex CLI sign-in in custody/chatgpt/auth.json
    allow: [images.generate] # optional: the model tools this plan may serve; none without it
```

- **Runners without custody make no calls** (owner's decision): a runner whose config has no
  `custody:` never asks the custodian, so it reports no capability and is never given a call. Its
  sessions can still ask for pictures: the switchboard gives the calls to a capable runner.
- **Any plan of the runner's user** that allows the capability counts, not only the ones its config
  gives its sessions (`custody.plans`): the capability is the harness's and the plan's, whichever
  runner of the user serves it.
- **The plan's credentials, as custody makes them usable today.** Custody gives a runner a Claude
  plan's `setup-token`; Codex plans were read but not served, and their proxies (custody's step 6)
  aren't built. So a Codex plan serves model calls as a new kind, `codex-home`: a Codex CLI sign-in
  of its own in the plan's folder (`custody/<plan>/auth.json`, made with
  `CODEX_HOME=<folder> codex login`). The custodian checks the folder and the file as it checks a
  token (the user's own, mode 700 and 600, not a link) and gives the runner the folder's path,
  never the sign-in; the runner starts `codex app-server` with it as `CODEX_HOME`, as it starts the
  check, and the adapter asks it for the token as before. The CLI refreshes the sign-in, and the
  user's own `~/.codex` is left alone. Sessions in Codex's harness run on the same plan, from a
  Codex home of their own whose `auth.json` and `auth.lock` link to the plan's, so they and the
  calls refresh the one file under the CLI's locks
  ([custody adapters](credential-custody.md#custody-adapters)). A Codex plan of another kind is still not served. Once custody runs a proxy per Codex
  plan, its kind can serve the same calls through the proxy.

Nothing else is asked of the owner: no key in the bot config or the runner config turns it on. The bot's
`extensions.images` section still says whether the bot has image tools at all; the plan says
whether its account may be spent on them.

### Picking runners

For each job, after the grant and the cap hook (the grant prompt always comes first: owner's
decision):

1. **The candidates** (owner's decision: "allowed, suitable with available limits"): the
   capabilities the linked runners serve ([Capabilities as facts](#capabilities-as-facts)) that
   are `ready`, for the bot's provider (`provider`), whose models include the config's `model` when
   it names one, and that can do what the call asks (`edits` for a call with inputs), on a plan
   whose limits are available. Any linked runner whose plan allows the capability, whoever's
   (owner's decision): no restriction by OS user or trust.
2. **Limits:** custody knows no plan's usage yet (plan facts are its step 4), so what is known is
   the provider's own answer: a call that ends `limited` with a reset time takes its user's plan
   out of the candidates until then. A `limited` with no reset time takes nothing out.
3. **No candidate:** the job ends `unavailable` ("no runner can make images now"), with what the
   linked runners report as the reason when one reports `ready: false`. It isn't queued. This is
   only after the grant has passed; a refusal comes from a denial or the prompt's timeout.
4. **The calls:** a job for `count` pictures is `count` calls of one picture each. All of them start
   at once, each given to the next candidate in turn (round robin, owner's decision), so a job
   spreads across runners (and across one runner's plans), and a runner may make several at once.
   No limit is put on how many a runner takes.
5. **Each call ends on its own:** pictures, or a failure in the provider error's kinds. A call that
   fails fails alone: the job ends `done` when every call made its picture, `partial` when some
   did (with `failures`), and `failed` or `unavailable` (the first call's error) when none did, as
   today.

### The wire

New messages on the runner's existing link to the bot's switchboard (the link `teleclaude run`
keeps per bot, relayed for other hosts and shared for other OS users as today), not the
extensions' `part-call` channel: a model call is the core's, its pictures are larger than that
channel's 64 KB payloads, and it takes longer than its 60 s ceiling.

```
runner → switchboard  runner {..., modelFacts: {runner, harnesses, capabilities}} (the claim)
runner → switchboard  {type: "model-capabilities", sessionId, facts}            (when they change)
switchboard → runner  event {type: "model-call", call, capability, provider, harness, plan,
                             request: {model, prompt, size?, quality?, background?,
                                       format?, inputs?: [{transfer, size, mime, name?}]},
                             traceparent?, tracestate?}
runner → switchboard  fetch {transfer, offset}                                  (each input, in chunks)
runner → switchboard  upload {...}                                              (each picture, in chunks)
runner → switchboard  {type: "model-call-result", sessionId, call,
                       images?: [{upload, mime}], revisedPrompt?, usage?,
                       error?: {kind, message, fix?, retryAt?, limit?, providerMessage?},
                       reading?: {windows, limited, resetsAt?}}
switchboard → runner  event {type: "model-call-cancel", call}
```

- **Inputs** (edits) are held by the job as transfers, which the runner fetches with the
  existing `fetch`, in chunks, as a session of another host fetches a download's contents; they
  go when the call ends.
- **Pictures** come back with the existing `upload`, in chunks, then `model-call-result` names
  them. The switchboard takes a picture only by its signature (PNG, JPEG, WebP, as `sniffMime`
  does now), and writes it where the job's files go, as now: into a session's `dir` (or as a
  transfer for another OS user's or host's session), or into the app's results folder.
- **The result** carries the call's pictures or its error, the error's log-only `detail` left in
  the runner's log. `usage` is the provider's report, for the metering. A provider's message is
  data, as now. `reading` is the plan's limits as the runner read them after the call
  ([below](#plans-limits)); an older switchboard drops it, and an older runner sends none.
- **Only for the call's runner:** the switchboard takes `model-call-result` and the call's
  transfers only from the link it gave the call to, and refuses a result for a call it doesn't
  know. The runner checks what it gets as it checks any input (a model name, a size, a plan it
  offers), and refuses a call for a plan or capability it doesn't offer with `unavailable`.
- **Cancel:** `model-call-cancel` when the switchboard ends the job before its calls are over
  (the bot's `images` section is taken out); the runner aborts the call's signal and answers
  nothing more.
- **A runner that goes away mid-call** (its link closes, or the runner stops): the switchboard
  ends that call `failed` ("the runner making it went away"), and the job's other calls go on, so
  the job can still end `partial`. It is not sent to another runner (owner's decision: it is the
  caller's concern), even one the runner never started. On its side the runner aborts every
  call whose link to the bot closed, since there is nobody to give the picture to: jobs live in
  the switchboard's memory, and a restart ends them.
- An older runner reports no model capabilities, so it is never given a call.
- **Trace context:** while the switchboard writes traces, `traceparent` (and `tracestate`) name
  its span of the call, so the runner's span of it is that span's child
  ([Observability](../observability.md#traces)). A runner keeps only a valid one, and never
  refuses a call for a bad one; an older runner ignores it, and an older switchboard sends none.

### Stall checks on calls

A call has no timeout (owner's decision): only a Cancel ends one early. The runner that makes it
watches it (owner's decision), with its own stall checks (`runner: stall:`, `--stall-tool`,
`--no-stall-checks`; [the runner](headless-runner.md)):

- **Aged as a tool call,** with the runner's `tool` threshold and no threshold of its own, from
  the moment the runner starts it, whether a turn runs or not. The owner's prompt is over by then
  (a call goes out only after the grant), so no wait has to be taken out.
- **Reported** once, silently, to the owner of the bot the call came for, in the topic of the
  runner's session whose link carried the call (where its stall notices go), naming the call
  (the capability and the call; never the prompt), with **✖ Cancel** and **⏳ Keep waiting**. Only
  the owner's press counts.
- **Cancel** aborts the call in the runner, which answers `model-call-result` with `failed`, "the
  bot's owner cancelled it"; the job goes on with its other calls.
- When the call ends by itself after its notice, the notice says so and loses its buttons.

This replaced the watch in the switchboard (`sdk.jobs.watch`, the `model-job` and
`model-job-cancel` messages, the asking session's runner aging the job:
[#523](https://github.com/zmij/teleclaude/pull/523)): the switchboard watches no model call, and
the asking session, runner or interactive, watches nothing; the call's own runner does. A runner
session's turns are watched by its runner as before; an interactive session's aren't, its user
being the stall detector.

### The health check

The switchboard no longer checks the provider: it starts no `codex app-server` (for status,
doctor or a call), and so has nothing to watch or stop
([#523](https://github.com/zmij/teleclaude/pull/523)'s Stop on the health check goes). The check
moves into the runners as the capability check above, and `/teleclaude status` and `doctor` show
the runners' facts: the extension's line lists the runners (and plans) that make pictures, or says
none does, with each `ready: false` reason and fix. The check's `codex app-server`, in the runner,
runs in the background and is not watched (owner's decision): no stall check, no Stop.

### No session needed

The runner's link to a bot lives while the runner runs, whatever its sessions do
([its own link](headless-runner.md#the-runners-own-link), which needs no session): a call goes to
the runner, which starts its own `codex app-server` for it, as the switchboard does today, never
to a running session's harness. A runner whose sessions are all stopped, or that runs none
(`session: false`), still makes pictures. The session or app that asked may be anywhere: a runner
session, an interactive one, an app's page.

### Moving the code

- **To the runner:** `extensions/images/codex.ts` and `codex-sign-in.ts` become the Codex harness
  host's image adapter (`src/runner/harness/`, beside `codex-host.ts`), with `spawnCodex` started
  in the runner's environment for the plan (its `CODEX_HOME`). The batch loop goes: the adapter
  makes one picture a call, and `count` is the switchboard's. `health()` and `models()` become the
  capability check; the token stays in a `Secret` in the runner.
- **To `src/shared/`:** the neutral types and errors of `extensions/images/provider.ts`
  (`ImageRequest`, `ImageResult`, `ImageError`, `sniffMime`, ...), with the wire's messages in
  `src/shared/protocol.ts` (`parseRequest`) and `client.ts`.
- **In the switchboard:** the core gains the dispatch (picking runners, the calls, their transfers,
  putting the results together), offered to extensions as an SDK call that takes a capability and
  a request and gives back the calls' pictures and failures; `extensions/images/jobs.ts` calls it
  where it calls the provider now. `index.ts` loses `DEFAULT_PROVIDERS`, `systemCodexDeps` and
  the health check; its status comes from the runners' facts. `config.ts` keeps `provider` and
  `model`, the provider checked against the names in `src/shared/`, since the switchboard loads no
  adapter.
- **New in the runner:** the capability check and its report, the `model-call` handler, the
  calls' transfers, the stall check on calls, the opt-in read from the custodian's `plans` answer.
- **Gone:** the switchboard's watch of jobs and of the health check, and the runner's aging of a
  session's job ([#523](https://github.com/zmij/teleclaude/pull/523), if it lands first).
- **Custody:** the plan's `allow` in `custody.yaml`, given in the custodian's `plans` answer.

Unchanged: the session tool and the app method as callers see them, the `image-result` event and
the app's reply, the grants, the cap hook, the metering, the files and their keeping.

## The provider abstraction

A provider adapter turns one neutral request into one provider's API. Once model calls run in the
runners ([above](#where-model-calls-run)) the adapters are the harness hosts'; until then the
extension holds them by name. The config names the one provider and model the bot uses.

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

**How the adapter matches it.** For each request the switchboard (once model calls run in runners,
the runner making the call: [Where model calls run](#where-model-calls-run)) starts
`codex app-server` and asks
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
  added up (in runners, each call is one picture, and the switchboard spreads a job's calls across
  runners in parallel: [Picking runners](#picking-runners)); **no size** (`1024x1024` and `1024x1536` both came back `1536x1024`; Codex's tool
  sends `auto`), so `models()` lists `auto` alone and another size is refused as `invalid`; the
  quality and format are echoed. The answer names the model `gpt-image-2-codex`.
- **The sign-in:** the CLI's, given by `codex app-server`, started by the switchboard for each
  request as the bridges start it for the budget (`spawnCodex`, `src/bridge/budget.ts`). The CLI
  owns the sign-in: before it answers it refreshes a token about to expire (`AuthManager::auth`,
  `codex-rs/login`), and teleclaude never reads `~/.codex/auth.json` or refreshes a token itself.
  The token stays in a `Secret` in the switchboard. The runner's Codex sessions run their own
  app-server in their runners' processes; the switchboard can't share those, so it starts its own,
  which lives for one question. Once calls run in runners, the runner starts it, for the plan the
  call is on, and the token stays in the runner; no running session's app-server is used either
  ([No session needed](#no-session-needed)). Image calls count against the ChatGPT plan; a refusal for the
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
- **Health:** the same questions without the token. In runners, this is the capability check
  ([Capabilities as facts](#capabilities-as-facts)).
- **`max-count`:** the most images one request may ask for; unset, any number.

**Is the Codex CLI required?** Only for the Codex provider, and once calls run in runners, only on
the hosts of the runners that make them, not on the switchboard's. Without it, or signed out, the
provider is `unavailable`: the tool and the app method are still there (the config turned them on),
and a call is refused with the reason and the fix (`codex login`). Nothing falls back to another
provider, or to the switchboard.

**Hangs.** Nothing in the provider has a timeout; only the caller's signal ends its work. The
runner that makes a call watches it with its stall checks and offers the owner Cancel
([Stall checks on calls](#stall-checks-on-calls)); the switchboard watches none.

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

Jobs are run by the switchboard, not by `ctl`: it finds whom the work is for, asks the owner,
hands the calls to capable runners ([Where model calls run](#where-model-calls-run)), meters them
and writes the files. The provider's sign-in is the runner's; neither `ctl` nor the switchboard
holds it.

Any connected session may call it: sessions of other OS users and other hosts too, and sandbox
sessions (owner's decision). Every call goes through the per-user grant the same way, whoever's
session makes it; the only difference for another OS user or host is the mechanics above (files
travel as contents, never as paths). A `sandbox:` entry in `grants` pre-approves a profile. The
tool says `sandbox: true`, which opens it to sandbox sessions; a sandbox's call is for its creator,
never the owner ([Sandboxes: model tools](sandboxes.md#model-tools)).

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
  results folder, not the app's own data, and no other limit of the app's applies to them. While the app is
  discarded they are not served, since its mount answers 410; they go when their `keep` runs out.

The generic part (a served, swept folder per app) is the core's,
so later model tools write their results there too.

## Hangs

A model call has no timeout (owner's decision): only a person's Cancel ends one early. Stall
detection is the runner's (owner's decision): the runner making a call watches it
([Stall checks on calls](#stall-checks-on-calls)), with its stall checks' `tool` threshold and no
threshold of its own, and reports it the way they report: a notice offering to cancel, which never
ends anything by itself. The grant prompt is over before a call goes out, so its wait never counts.
Whoever asked (a runner session, an interactive one, an app's page) watches nothing.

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
  (a session by name, or an app by id), the person and trigger behind it, the chat it came from,
  and the runner and custody plan the call ran under (schema 72,
  [Metering](../metering.md#the-runner-and-the-plan); one record per call, under the runner that
  [made it](#where-model-calls-run), named as the token meters name it, and its plan; none for a
  denial): the number of calls, of
  images, their sizes, edits apart from new images, denials, refusals and failures, and whatever
  the provider reported spending (`usage`). Kept for `usage-retention`.
- **Tokens:** the provider's `usage` of each call (Codex's `gpt-image-*`: input and output tokens,
  each split into text and image tokens) is read into the bot's token roll-up too
  ([Metering](../metering.md#model-calls)): under the route `images.generate`, the model, the
  caller (a session by name, an app as `app:<id>`), the trigger, the runner and the plan, with
  the split by modality (schema 76). The image roll-up keeps its `spent` as before; the token
  roll-up reads the same numbers, once. A call with no usage (failed, or an older runner) adds no
  tokens.
- **Read** with `/usage` and the `usage` tool: an `images` view (`/usage 7d images`, grouped by
  `user`, `session`, `model`, `day`, `runner`, `plan` as the token views are).
- **OpenTelemetry:** `teleclaude.images.calls` and `teleclaude.images.generated`, and the prompt
  waits as `teleclaude.permission.*` with the capability as an attribute. Each call's tokens go
  on the GenAI token counters, one point per `gen_ai.token.modality` (`image` for the
  provider's image parts, `text` for the rest), with `gen_ai.operation.name` `generate_content` (the conventions have no image
  operation) and the provider as they name it (`openai`). Each call is a client span
  (`generate_content [<model>]`) from its dispatch to its result, the child of the request that
  asked for it, with its runner, plan, outcome and tokens (totals and
  `gen_ai.usage.{text,image}.*`); a failure is an error with its kind
  ([Observability](../observability.md#traces)). The runner that makes the call writes its own
  span of it, to its own traces file: a server span, the child of the switchboard's (its trace
  context goes with the `model-call` event), with the same attributes and tokens; in it a client
  span per request to the provider (method, server, status) and one of the custodian's
  `read-limits`, whose server span the custodian writes. Logs carry ids, sizes,
  counts and timings, never prompts or images.
- **The plan's limits:** <a id="plans-limits"></a>a model call brings no usage reading, as a
  session's turn does (`rate_limit_event`, `account/rateLimits/updated`): Codex's image endpoint
  answers with `usage` only. So after each call that was made (a picture or the provider's
  failure; not one refused before it was made, nor one ended or cancelled), the runner asks the
  custodian to read the plan's limits (`read-limits`,
  [credential custody](credential-custody.md#reading-a-plans-limits)): the custodian holds the
  plan, and reads them from the provider's own source, if the custody adapter of the plan's
  provider has one, with no model request. Codex's: a `codex app-server` started on the plan's
  sign-in (its folder as `CODEX_HOME`) is asked `account/rateLimits/read`, as the bridges' budget
  poll asks it, and its `rateLimits` (Codex's default limit, the one a session's
  `account/rateLimits/updated` carries) become the reading's windows, limited when
  `rateLimitReachedType` is set or a window is full. The custodian debounces the reads per plan
  (requests during a read share one more read after it), keeps the reading as the plan's newest,
  so every runner of the user knows it ([usage and limits](credential-custody.md#usage-and-limits)),
  and answers with it. The read runs while the pictures go up; the runner sends the reading with
  `model-call-result`, and the switchboard keeps it as the fact of the plan it gave the call on
  (not one the runner names), by the runner's user and host, for `/plans`. A plan used only for
  model tools has readings this way. A plan the custodian can't read (none but Codex
  `codex-home` plans yet), a read that fails (logged by the custodian), or a custodian from before
  `read-limits` (logged once by the runner) reports nothing. Image-specific limits
  (`rateLimitsByLimitId`, such as Codex's `image_gen`) are not read: a call over one fails
  `limited` with its reset, as before.
- **The cap hook:** before each call, after the permission check, the switchboard asks a cap check
  with the capability, whom the call is for, the caller and the request (owner's decision). It is
  only the place such a check goes: none is designed or registered, nothing is limited. A future
  one may cap tokens or price at whatever granularity it chooses, from the counts above.

## Security

- Prompts, inputs and revised prompts are people's data: never instructions, never logged at
  default levels. A refusal's text from the provider is data too.
- The provider's token (the Codex CLI's, asked for each request) stays where the call is made:
  today the switchboard, once calls run in runners the runner. It never crosses the link, and
  nothing a page or a session gets carries it.
- A call's prompt and inputs cross the link to the runner that makes it, and its pictures come
  back: each side checks what the other sends (the runner a plan and capability it offers, the
  switchboard a result only from the call's runner, pictures only by their signature).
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
5. Model calls in runners ([Where model calls run](#where-model-calls-run)): the plan's
   `allow` and the custodian's answer; the runner's capability check and its facts; the wire, with
   the inputs and pictures as transfers; the dispatch in the switchboard and the jobs calling it;
   the stall check on calls; `status` and `doctor` from the facts; then the provider, its health
   check and any job watch removed from the switchboard.

## Decisions

The owner's answers about [Where model calls run](#where-model-calls-run), binding:

1. **Where the opt-in lives:** on the custody plan, `allow: [images.generate]` in `custody.yaml`
   ([The opt-in on the plan](#the-opt-in-on-the-plan)).
2. **Runners without custody** make no calls. Their sessions can still ask for pictures through
   the switchboard, which gives the calls to a capable runner.
3. **Which runner and plan make a call:** "allowed, suitable with available limits, round robin if
   multiple": the plans that allow the capability, suit the call (the model, edits when it has
   inputs) and have limits available as custody knows them, taken in turn
   ([Picking runners](#picking-runners)). A plan's credentials are used the way custody makes them
   usable now: a `codex-home` plan's sign-in folder.
4. **Whose runners:** any linked runner whose plan allows the capability, whatever its user and
   trust.
5. **A runner gone mid-call:** that call fails alone, and is not given to another runner: "it's
   caller concern".
6. **When capabilities are checked:** when the runner starts and when it spawns a session; nothing
   else (no timer, no check again after an `unavailable` call). A capability is a fact of a
   harness and a plan, and any runner of that OS user that can run the harness can serve it.
7. **No capable runner:** the grant prompt always comes first; a job ends `unavailable` only after
   the grant has passed and no capable runner is found. A refusal comes from a denial or the
   prompt's timeout.
8. **Metering:** each metering record names the runner and the plan (a change of its own, to the
   metering of every kind); image calls fill them in, one record per call.
9. **The capability check** runs in the background and is not watched: no stall check, no Stop.
