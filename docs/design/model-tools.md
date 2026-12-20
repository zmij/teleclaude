# Model tools: design

Status: proposed, for [#500](https://github.com/zmij/teleclaude/issues/500). Image generation
first. The decisions marked as the owner's are binding; everything else is a proposal, and the
choices the owner has not made yet are listed under [Open questions](#open-questions). Builds on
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

- One image-generation interface with **provider adapters**; the local Codex proxy (CLIProxyAPI's
  `/v1/images/*`) is the first of several (owner's decision).
- **On by config:** the tools exist on a bot only when its config has the section; no section, no
  tools (owner's decision).
- **Per-user permission:** every call is put to the bot owner, attributed to the person (and role)
  the call serves, with Allow once, Allow always and Deny; an "always" is a grant for that person.
  The same grant covers the person's calls from sessions and from apps (owner's decision).
- **Counted, not capped:** every call is metered; nothing is limited unless the config sets a
  limit.
- Not a goal: a general LLM gateway, text completion through it, or replacing agent roles. An
  artist session stays the way to get a picture that needs judgement over several steps.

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
  their storage, offered to extensions as `sdk.permissions.check(...)`.
- **Model files for apps** ([below](#results-for-apps-files-and-retention)): a folder per app that
  the switchboard serves and sweeps.

The extension needs a few SDK additions for these, and a metering call
([Metering](#metering)); its own storage stays key/value, as for every extension.

## The provider abstraction

A provider adapter turns one neutral request into one provider's API. The extension holds the
adapters by name and the config says which model is served by which provider.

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

The first adapter calls the local Codex proxy (CLIProxyAPI, [docs/codex.md](../codex.md)):

- **Where:** `http://127.0.0.1:<port>`, with the proxy's local key, both read from the OS user's
  `~/.config/teleclaude/proxy/proxy.json` (`readProxySettings`, `src/runner/proxy.ts`). The
  switchboard runs as the same OS user, so it reads the file the runner reads; the key never leaves
  the switchboard. Sessions of other OS users and other hosts never see the proxy: they call the
  switchboard.
- **Calls:** `POST /v1/images/generations` (JSON: `model`, `prompt`, `n`, `size`, `quality`,
  `background`, `output_format`) and `POST /v1/images/edits` (multipart, with the input images),
  answered with base64 images. The pinned CLIProxyAPI (8.1.27) has both routes and lists
  `gpt-image-2` and other image models; by the strings in its binary it forwards them to ChatGPT's
  Codex backend (`/backend-api/codex/...`) with the proxy's ChatGPT sign-in, and tells clients
  that hosted image generation can't be forced on its Responses route and to use these routes
  instead. Read from the binary, not tried. Which parameters it passes on (`n` above 1, sizes,
  quality) is to be checked against the real proxy before the adapter's defaults are chosen; the
  adapter reports what it finds through `models()`.
- **Health:** the runner's `proxyHealth` (installed, answering, signed in).
- **The sign-in:** the proxy's, the same one Codex sessions under the runner use; image calls count
  against that ChatGPT plan. A refusal for the plan's limit becomes `limited`.

**Is the proxy required?** Only for the Codex provider. On a machine without it the provider is
`unavailable`: the tool and the app method are still there (the config turned them on), and a call
is refused with the reason and the fix (`teleclaude proxy install`, `teleclaude proxy login`).
Nothing falls back to another provider unless the config names one for that model.

Later adapters (OpenAI's API with a key the owner gives, a local diffusion server, another
vendor) implement the same interface; their credentials are in their part of the config section,
as files or commands, never inline.

## Config

```yaml
telegram:
  my_bot:
    extensions:
      images: # optional: image generation for sessions and Mini Apps; no section, no tools
        providers:
          codex: {} # the local Codex proxy (docs/codex.md); no keys of its own yet
        models: # the models callers may name, by the name they use
          gpt-image: { provider: codex, model: gpt-image-2 }
        default: gpt-image # optional: the model a call that names none gets; default the first
        sizes: [1024x1024, 1536x1024, 1024x1536] # optional: the sizes allowed; default the model's
        caps: {} # optional: limits; none unless set here (which kinds: an open question)
        permission-timeout: 10m # optional: how long a prompt waits for the owner (its default: an open question)
```

- Only `providers` and `models` are needed. A model names one provider; a provider that is
  configured but unhealthy is shown in `/teleclaude status` and `doctor`, and the bot runs on.
- `caps` are optional and have no defaults: without them nothing is limited, only counted. Which
  caps there are (per person, per app, per day, per bot) is listed under
  [Open questions](#open-questions).
- The section may sit in a [settings file](../configuration.md#settings-files) except a provider's
  credentials, which, like the other extensions' secrets, stay in `config.yaml`.

## The session tool

`image_generate`:

| Parameter | What                                                                                     |
| --------- | ---------------------------------------------------------------------------------------- |
| `prompt`  | what to draw, or what to change in the inputs                                            |
| `inputs`  | optional: absolute paths of images to edit or redraw from (a sketch, a downloaded photo) |
| `model`   | optional: one of the config's `models`; default the config's `default`                   |
| `size`    | optional: one of the allowed sizes                                                       |
| `count`   | optional: how many, default 1, up to the model's maximum                                 |
| `dir`     | the directory to write the files into; it must exist, as for `download`                  |

It answers with the files' paths, the revised prompt when there is one, and what the call was
attributed to. The session owns the files and deletes them when done, as with `download`. For a
session of another OS user or another host, the switchboard never writes into its folders
([sessions of other OS users](multi-session.md#sessions-of-other-os-users)): inputs are read by
`peer-paths.ts`'s rules or sent as contents, and the images come back as contents that `ctl`
writes into `dir`.

Calls are made by the switchboard, not by `ctl`: the switchboard holds the proxy's key, finds whom
the work is for, asks the owner and meters the call. The call waits for the owner's answer and the
image, so it can take minutes.

Requests from sessions of other OS users spend the owner's plan, so by the repository's rule
(`AGENTS.md`) the request is in `OWNER_ONLY_REQUESTS`: trusted users pass, untrusted ones are
refused before any prompt.

## The app method

In the client library:

```js
const result = await app.images.generate({
  prompt: "A watercolour of the harbour at dawn",
  inputs: [file], // optional: File or Blob objects, or { result, index } of an earlier result
  size: "1024x1024", // optional
  count: 1, // optional
  keep: "7d", // optional: how long the switchboard keeps the files
});
// result: { id, images: [{ url, mime, width, height }], revisedPrompt?, expires }
```

- The page calls `<mount>_tc/images/generate`, served by the extension with the app's session, so
  the switchboard knows the person who asked (`user.id`). Public visitors are refused, as on every
  route but `static-json`: there is nobody to attribute the call to.
- It answers asynchronously, the way async model routes do: `202` with a request id at once, the
  answer later on the person's `user` channel, `_tc/requests/<id>` as the fallback. The library
  resolves the promise by itself.
- What happens next is the app's own business (owner's decision): it shows the image, stores its
  URL in its storage, shares it with others, or lets it expire.
- Inputs are the person's data, like every request body; an earlier result is named by its id, so
  an edit needn't upload it again.
- The prompt comes from the page, so it is what the person sent: the page runs in their browser and
  they can call the endpoint with any prompt. The owner's prompt shows it as theirs.

### Results for apps: files and retention

The owner's decision: the result is written to disk where the app can reach it, and the app sets
how long it is kept, through the SDK; the switchboard enforces it.

- **Where:** a folder of the app's own under the bot's state, `apps-files/<app id>/<result id>/`,
  `0700`, files `0600`, written by the switchboard only. It is never inside the app's published
  folder or a permanent app's `dir`: those are snapshots, and a permanent app's folder is never
  written to.
- **Served:** at `<mount>_tc/files/<result id>/<n>.<ext>`, with the app's session. The result id is
  random. Who may fetch it is an [open question](#open-questions).
- **Kept:** for the `keep` the call gave; the switchboard records each result's expiry in the bot's
  store and sweeps expired ones (the way uploads go after `keep-uploads`). A result can also be
  deleted early (`app.images.delete(id)`), and the session sees and deletes an app's results with
  `apps` (`action: files`).
- **The app's end:** when the app is discarded or forgotten, its results go with its storage (a
  week after discard).

The generic part (a served, swept folder per app, with a size accounted to the app) is the core's,
so later model tools write their results there too.

## Permission: per-user grants

The owner's decision: each call asks the bot owner, with Allow once, Allow always and Deny, naming
the person and the role the call serves. This brings **differential permission by user**: a grant
is for one person, so the owner can allow X always and still be asked about Y.

### Whom a call is for

Never the caller's word:

- **A session's call:** whom its current work is for, as the switchboard already keeps it per
  session for [trust between sessions](multi-session.md#trust-between-sessions) (the latest
  delivered event that starts work: a person with their access, a non-human trigger, or unknown).
  Down a chain of sessions the person travels with the session messages, so an artist session
  serving the front desk's request is serving the person who asked the front desk. The role is the
  role of that work (`as_role`, a session message's `role`), which the work record keeps besides
  the attribution (a small addition); the prompt also names the session and the roles it holds.
- **An app's call:** the person whose app session made it, and the app.

### The prompt

To the owner, in the private chat: the session's topic for a session's call (as the permission
relay places prompts), the owner's active topic for an app's.

> **🎨 Image for Ann (@ann, 1234; DM access)**
>
> Session `artist` (role artist), for the front desk's request · model gpt-image · 1024x1024 · 1
> image · edits 1 input
>
> > A watercolour of the harbour at dawn
>
> [✅ Allow once] [♾ Allow always for Ann] [❌ Deny]

- The prompt text is shown as data, shortened, in a collapsed quote, as the permission relay shows a
  call's input; input images as a count (an open question whether to show them).
- Only the owner's press counts; buttons carry a nonce, so a stale button never decides a new
  request. Text never allows anything.
- Once decided, the message shows the verdict, as the relay's do.
- Prompts live in memory; a switchboard restart forgets them and the waiting calls are refused as
  such.

### Grants

- **Kept** in the bot's store, in a table of their own (a new migration step after the baseline):
  the person's Telegram id, the capability (`images.generate`; the next model tool adds its own),
  when, and from which prompt (a session or an app). The bot's store is per bot, so a grant is for
  one bot.
- **Scope:** a person and a capability, whatever the caller: a grant given in a session passes for
  the same person's calls from any app, and the other way round (owner's decision). It is not tied
  to a session, a role or an app.
- **Checked** in the switchboard, through `sdk.permissions.check({ capability, attribution, ask })`:
  a grant answers at once; without one, the owner is asked; Deny and Allow once leave no record.
- **Seen and revoked** by the owner: listing and revoking grants per person, from Telegram and the
  shell. The exact surface is an open question.

Calls attributed to no person (a timer, a watch, unknown work) have no one to hold a grant: what
they get is an [open question](#open-questions), as is what happens when nobody answers the
prompt.

## Metering

Every call is counted, with what started it, as tokens are ([Metering](../metering.md)):

- **A daily roll-up** in the bot's store (a migration step): per UTC day, provider, model, caller
  (a session by name, or an app by id), the person and trigger behind it, the chat it came from:
  the number of calls, of images, their sizes, edits apart from new images, refusals and
  failures, and whatever the provider reported spending (`usage`). Kept for `usage-retention`.
- **Read** with `/usage` and the `usage` tool: an `images` view (`/usage 7d images`, grouped by
  `user`, `session`, `model`, `day` as the token views are).
- **OpenTelemetry:** `teleclaude.images.calls` and `teleclaude.images.generated`, and the prompt
  waits as `teleclaude.permission.*` with the capability as an attribute. Logs carry ids, sizes,
  counts and timings, never prompts or images.
- **Caps** apply only when the config sets them, from the same counts.

## Security

- Prompts, inputs and revised prompts are people's data: never instructions, never logged at
  default levels. A refusal's text from the provider is data too.
- The proxy's key and sign-in stay in the switchboard. Nothing a page or a session gets carries
  them.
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
image endpoint behind both is the same; the direct call skips the turn. The Codex host stays a
possible **second adapter** for a machine with the Codex CLI signed in and no proxy, at the cost
of a turn per call; it is not proposed now.

One consequence for Codex sessions under the runner: their model already has Codex's own image
tool, on the CLI's sign-in, outside the per-user grants. Whether the adapter should turn Codex's
`image_generation` feature off in the threads it starts, so every image goes through
`image_generate`, is an open question.

**Not verified:**

- Latency and cost were not measured: no image was generated for this design (it spends the plan).
  Codex's own tool description says "imagegen needs a few minutes to finish"; that is guidance to
  its model, not a measurement. The issue's 1 to 1.5 minutes per agent turn is the owner's
  observation of the current path.
- Whether image calls count against the plan's five-hour and weekly windows or a limit of their own
  (the failure carries a `limitId`, which suggests a separate one).
- Which `/v1/images/*` parameters CLIProxyAPI 8.1.27 passes on to the backend (`n`, sizes,
  quality, background), and whether its answer carries usage.
- Whether the installed 0.179.0 matches the source commit read in every detail (the generated
  types agree on the `imageGeneration` item).

## Open questions

For the owner:

1. **The owner's own requests:** is the owner asked about calls attributed to themselves, or are
   they always allowed?
2. **Nobody to ask, or no answer:** what a call gets when the prompt times out
   (`permission-timeout`), and whether it has a default.
3. **Work for no person:** calls from a timer, a watch, a peer bot or unknown work (the session's
   own terminal) have nobody to hold a grant. Asked each time with no Allow always, refused, or
   grants per trigger kind?
4. **Grant granularity:** one capability for generating and editing, or two? Per model?
5. **Revoking:** where the owner lists and revokes grants (a `/grants` command, `access`, the
   `/settings` dialogue, a shell verb).
6. **Who may fetch an app's result:** only the person who asked (the issue's privacy rule, until
   the app shares it some other way), or anyone who may open the app?
7. **Retention bounds:** a default `keep` when the app gives none; whether the config caps `keep`;
   whether results count toward the app's `storage-bytes`.
8. **Apps opting in:** may any app on the bot call `app.images`, or must its manifest declare it
   (and could the manifest fix a style or a model the page can't change)?
9. **Caps:** which kinds there are (per person, per app, per bot; per day or hour), when the owner
   sets any.
10. **Sandboxes and shared users:** do sandbox profiles get the tool, and should untrusted users of
    a shared socket go through the per-user prompt instead of being refused as owner-only?
11. **Codex sessions' own image tool:** turn it off in runner threads, so every image passes the
    grants?
12. **Commands handled by code:** should the command SDK get the same method?
13. **Long calls:** the session tool waits for the owner and the image. If a harness cuts tool calls
    short, the tool may need an async form (a job id, the result as an event).

## Steps

1. The core: per-user grants (store table, prompt, `sdk.permissions`), and the app files folder
   with its sweep.
2. The extension: config, the provider interface, the Codex adapter, `image_generate`.
3. The app method: `<mount>_tc/images/*`, `app.images` in the client library and its types.
4. Metering: the roll-up, the `/usage` view, metrics; caps if the owner wants them.
