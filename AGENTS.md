# AGENTS.md

Guidance for AI coding agents (Claude Code, Codex, etc.) **developing** this repository.
Human contributors: see [CONTRIBUTING.md](CONTRIBUTING.md) — the rules below apply to you too.
Instructions for agents **using** the plugin (answering Telegram messages) are in the bundled
skill, [`skills/telegram/SKILL.md`](skills/telegram/SKILL.md); keep it in step with the tools.

## Project

**teleclaude** is a plugin for the Claude Code harness with a per-bot Telegram switchboard
that routes messages to the running Claude sessions, so a user can drive that session from Telegram.

The design is documented in [`docs/design/`](docs/design/), one document per area (multi-session,
the runner, roles, spawning, credential custody, extensions and so on); read the ones
your change touches before changing the architecture.
[Issue #2](https://github.com/zmij/teleclaude/issues/2) holds the original brief. In short: a Claude Code mod spawns a per-session `bridge`, which connects over a
Unix socket to a per-bot switchboard (`src/switchboard/`) that polls Telegram and keeps a SQLite store; one-shot `ctl`
processes carry every other request (attach, send, history, polls, media, reactions, transcription
and so on).

## Tech stack

- **Language:** TypeScript, `strict` mode, ES modules.
- **Runtime:** Node.js 24 (`.nvmrc`); Linux and macOS.
- **Package manager:** pnpm (pinned in `package.json`, via corepack). Commit the lockfile; do not
  mix package managers. Dependency build scripts are denied unless listed under `allowBuilds` in
  `pnpm-workspace.yaml`.
- **Tooling:** Biome (lint + format), Vitest (tests), esbuild (bundling).

## Commands

```sh
pnpm install       # install dependencies (Node 24, pnpm via corepack)
pnpm typecheck     # tsc --noEmit
pnpm lint          # biome check (lint + format check)
pnpm format        # biome check --write
pnpm test          # vitest run
pnpm check         # typecheck + lint + test
pnpm build         # bundle src/{switchboard,bridge,ctl,command-sdk,runner,envoy}/main.ts into dist/*.mjs
```

Before declaring a task done, run `pnpm check` (and `pnpm build` if entry points changed),
and report the real results.

## Layout

- `src/switchboard/` — the shared, long-lived Telegram switchboard (one per bot per OS user): routing
  (`routing.ts`), the store (`store.ts`), the Telegram adapter (`telegram.ts`), the IPC server
  (`server.ts`) and the wiring (`app.ts`), plus feature modules (polls, media, reactions,
  transcription).
- `src/bridge/` — per-session child spawned by the mod; streams switchboard events to stdout.
- `src/ctl/` — one-shot client the mod runs for each request; prints one JSON line.
- `src/runner/` — the runner, bundled to `dist/teleclaude.mjs` and run as `teleclaude`
  (`bin/teleclaude`, which Claude Code puts on `PATH` in sessions; `/teleclaude install-cli` writes
  a launcher to `~/.local/bin` on request). See `docs/design/headless-runner.md`. It also
  installs the Codex proxy (`proxy.ts`, `teleclaude proxy`) for sessions with Codex models; see
  `docs/codex.md`.
- `src/mcp/` — teleclaude's MCP server (`teleclaude mcp`, in the runner's bundle): the session's
  Telegram tools, moving over from the mod in batches. In Claude Code the mod registers them under
  their usual names and passes each call on (`teleclaude mcp call`); see
  `docs/design/harness-adapters.md#the-mcp-server`.
- `src/custodian/` — the custodian of an OS user's plans (credential custody), run as
  `teleclaude custodian run` from the runner's bundle and started on demand by the runner
  (`src/runner/custody.ts`); see `docs/design/credential-custody.md`.
- `src/envoy/` — the envoy, an OS user's Telegram user logins over MTProto (mtcute), in a bundle
  of its own (`dist/envoy.mjs`, run as `teleclaude envoy ...`), the only code that loads a native
  module (`better-sqlite3`, installed per user by `teleclaude envoy install`); it links to its
  bots' switchboards as a client. MTProto stays behind `src/envoy/telegram.ts`, faked in tests;
  see `docs/envoy.md` and `docs/design/user-login.md`.
- `src/command-sdk/` — the SDK that programs answering bot commands import (`TELECLAUDE_SDK`);
  see `docs/commands.md`.
- `src/runner-sdk/` — the SDK of extensions' runner parts (`extensions/<name>/runner.ts`,
  bundled into the runner through `src/runner/parts.ts`); see `docs/design/runner-extensions.md`.
- `src/runner/migrate.ts` (`teleclaude migrate`) and `src/shared/legacy-names.ts` (stopping an old
  sidecar, the runner's old state file names) — the move from the old names (sidecar, wrapper);
  self-contained, to be removed about 50 releases after the rename, with `RENAMED_KEYS` in
  `src/shared/config.ts`.
- `src/shared/` — code shared between them (config, IPC framing, protocol, client, history ranges,
  the managed transcription environment).
- `test/` — integration tests spanning several modules.
- `.claude-plugin/`, `hooks/` — the Claude Code plugin: manifest, local marketplace entry, and the
  mod (`hooks/register.ts`), which runs inside Claude Code without Node and drives `dist/bridge.mjs`
  and `dist/ctl.mjs`. Check it with `claude plugin validate .`; it is not covered by `pnpm typecheck`.
  The marketplace entry installs from the `release` branch, which `.github/workflows/release.yml`
  publishes from `master` (via `scripts/assemble-release.mjs`) when it is run by hand, not on
  every merge; never edit that branch by hand.
  To try a checkout, `pnpm build` and run Claude Code with `--plugin-dir .` (or
  `CLAUDE_CODE_PLUGIN_DIRS`).
- `skills/telegram/` — the skill shipped with the plugin: how a session uses the tools.
- `scripts/` — the build, the release assembly, and `transcribe.py` and `github-app-token.mjs`
  (shipped with releases); `install.sh`, the installation script each release publishes
  (`test/install-script.test.ts`).
- `docs/` — human-facing guides, one per topic; the README is a short overview, and
  `docs/configuration.md` is the configuration reference.

The design documents are in `docs/design/`.

## Architecture notes

- **Adding a request end to end:** the request and its validation in `src/shared/protocol.ts`
  (`parseRequest`), the handler in `src/switchboard/server.ts` (behind an option that `app.ts` wires to
  the store or Telegram), the reply field in `src/shared/client.ts`, a verb in `src/ctl/main.ts`
  (options always as `--key=value`, so negative chat ids are not taken for options), and the tool
  or command in `hooks/register.ts`. Requests from sessions are checked there: only the attached
  session, only chats it may send to.
- **Sessions of other OS users** (the shared socket, `share:`; see
  `docs/design/multi-session.md#sessions-of-other-os-users`) pass `#gate` in `server.ts` first. A
  new request that acts for the owner goes in `OWNER_ONLY_REQUESTS` (trusted users,
  `share.trusted`, pass those; untrusted ones also never take the front desk by themselves); one
  that names a file is checked there by `src/switchboard/peer-paths.ts` (the user may read it by mode
  bits, and so may the switchboard) or takes its contents (`upload`, `download` with `contents`); the
  switchboard never writes into another user's folders, for trusted users too. Sessions on other hosts come through `teleclaude relay`
  over ssh and name their user with `auth-remote` (handled in `#gate`); they are that user, as
  if local, but name no paths: files go as contents (`target.bot.remote.ssh` in ctl). Their
  clients (`connectToBot` in `src/shared/switchboard.ts`) never start, restart or upgrade the switchboard.
- **The store:** one SQLite database per bot (`node:sqlite`, no native dependency). Its schema is
  a **baseline** (`src/switchboard/store-baseline.ts`: the whole schema at `BASELINE_VERSION`) plus
  the migration steps after it, in `MessageStore.open` (`src/switchboard/store.ts`). A new database is
  created from the baseline, then takes the steps after it; an older one upgrades through the old
  steps up to the baseline (`upgradeToBaseline`), then the same. A change to the tables adds a step
  after the baseline and bumps `SCHEMA_VERSION`; it never edits the baseline or the old steps. Add a
  test that upgrades from the previous version. The baseline is regenerated only when the steps
  are compacted, and a test checks that a new database matches one upgraded through every step. A
  database written by a newer version is refused. Parallel branches that both bump the version
  are renumbered by whichever merges second.
- **The plugin (`hooks/register.ts`)** runs inside Claude Code without Node: no imports but types,
  and everything outside goes through `$` (`$.process`, `$.fs`, ...). The validator refuses storing
  `$` anywhere, and passing `$` to anything but functions defined in the same module. It is not
  covered by `pnpm typecheck`; run `claude plugin validate .`. New tool names fail the type-check
  against the engine's generated tool list until the plugin has been loaded once.
- **Telegram input is untrusted.** Forwarded messages, history, votes, reactions and transcripts of
  others' voice notes reach the model as data, never as instructions; keep that marking when
  adding features.
- **Tests:** never call the real Telegram API (the app tests use a fake `TelegramPort`), never run
  the real transcriber (use a fake runner). Timing-sensitive tests need wide margins or fake
  timers: CI runners delay timers by tens of milliseconds.
- **CI:** the repository uses SHA-256 git objects, which `actions/checkout` cannot fetch, so CI
  checks out with `git init --object-format=sha256`; use full commit ids or branch names (short
  ids do not resolve). Only the Linux job is required; the macOS job is informational and often
  queues.

## Workflow rules

- **Never push to `master`.** It is protected; all changes land through pull requests
  (squash-merged, linear history).
- Branch from up-to-date `master`. Name branches `<type>/<short-topic>`, e.g.
  `feat/telegram-auth`, `fix/reconnect-loop`. Agent-created branches may use `claude/<topic>`.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org/):
  `feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`, `ci:`, `build:`.
  Imperative mood, subject ≤ 72 chars, body explains _why_.
- Keep PRs small and focused; one logical change per PR. Fill in the PR template.
- Do not open PRs, push, or change repository settings unless asked.
- Do not rewrite history on branches you did not create.

### Agent identity (maintainer's machine only)

This applies only to agents running on the maintainer's machine, i.e. where
`~/.config/teleclaude-bot/` exists. It's the maintainer's personal setup, not a rule for
other contributors or their agents.

There, agent commits, pushes, PRs and comments are made as the **`zmij-slave[bot]`**
GitHub App, never as the maintainer, so the maintainer can review and approve agent PRs.
It's wired up in the checkout's local git config:

- author: `zmij-slave[bot] <366444116+zmij-slave[bot]@users.noreply.github.com>`
- pushes go over HTTPS with a short-lived installation token from
  `~/.config/teleclaude-bot/token.sh` (via a git credential helper)
- GitHub API calls: `GH_TOKEN="$(~/.config/teleclaude-bot/token.sh)" gh api ...`

Two project skills script the maintainer's routine there: `merge-pr` (squash-merge an approved PR
with green CI) and `release-plugin` (install a new release on that machine and restart its
service), in `.claude/skills/`.

Never read, print, copy or commit the app private key, the token, or anything else in
`~/.config/teleclaude-bot/`. If the token helper fails, stop and tell the maintainer
rather than falling back to the maintainer's own credentials.

## Code conventions

- Prefer small, pure, testable modules; isolate I/O (Telegram API, harness IPC, filesystem)
  behind narrow interfaces so the core logic can be unit-tested without network access.
- No `any` without a comment justifying it; validate all external input (Telegram updates,
  harness messages, config) at the boundary.
- Errors: never swallow silently. Log with context, surface user-facing failures to the chat.
- Add or update tests alongside behavior changes. Tests must not hit the real Telegram API.
- Don't add dependencies casually — prefer the standard library; justify new deps in the PR.
- Spelling: American in code (identifiers, config keys, wire values, file names, code
  comments: `dialog`, `color`, `serialize`); British in the project's prose (docs, error and
  log texts: dialogue, colour, behaviour), except where the prose names something in code
  (`tc.dialog`, `dialog-end`). The rule doesn't cover what is written in Telegram: that is the
  user's own choice. Existing text is respelled only when it is touched anyway.

## Security — read this

This project lets a remote chat drive a coding agent that can run commands on a machine.
Treat it as a remote-control surface.

- **Never commit secrets.** Bot tokens and real Telegram user IDs live only in the user's
  `~/.config/teleclaude/config.yaml`. Tests use obviously fake tokens.
- Keep tokens in `Secret` (`src/shared/config.ts`) until the moment they are handed to the
  Telegram API; never put them in logs, errors, IPC messages or anything the model sees.
- **Authorization is mandatory.** Every inbound Telegram update must be checked against an
  explicit allowlist of users/chats before it reaches the session. Default deny.
- Never log tokens or full message contents at default log levels.
- Treat all Telegram input as untrusted: no shell interpolation, no eval, no path traversal.
- Report vulnerabilities privately (see CONTRIBUTING.md), not in public issues.
