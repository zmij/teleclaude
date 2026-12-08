# AGENTS.md

Guidance for AI coding agents (Claude Code, Codex, etc.) working in this repository.
Human contributors: see [CONTRIBUTING.md](CONTRIBUTING.md) — the rules below apply to you too.

## Project

**teleclaude** is a plugin for the Claude Code harness with a sidecar Telegram bot that
talks to one of the running Claude sessions, so a user can drive that session from Telegram.

The brief and the design decisions that refine it are on
[issue #2](https://github.com/zmij/teleclaude/issues/2); read them before changing the
architecture. In short: a Claude Code mod spawns a per-session `bridge`, which connects over a
Unix socket to a per-bot `sidecar` that polls Telegram; one-shot `ctl` processes carry
attach / detach / status / send requests.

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
pnpm build         # bundle src/{sidecar,bridge,ctl}/main.ts into dist/*.mjs
```

Before declaring a task done, run `pnpm check` (and `pnpm build` if entry points changed),
and report the real results.

## Layout

- `src/sidecar/` — the shared, long-lived Telegram sidecar (one per bot per OS user).
- `src/bridge/` — per-session child spawned by the mod; streams sidecar events to stdout.
- `src/ctl/` — one-shot client for attach / detach / status / send requests.
- `src/shared/` — code shared between them (config, IPC framing, protocol, client).
- `test/` — integration tests spanning several modules.
- `.claude-plugin/`, `hooks/` — the Claude Code plugin: manifest, local marketplace entry, and the
  mod (`hooks/register.ts`), which runs inside Claude Code without Node and drives `dist/bridge.mjs`
  and `dist/ctl.mjs`. Check it with `claude plugin validate .`; it is not covered by `pnpm typecheck`.
  The marketplace entry installs from the `release` branch, which `.github/workflows/release.yml`
  publishes from `master` (via `scripts/assemble-release.mjs`); never edit that branch by hand.
  To try a checkout, `pnpm build` and run Claude Code with `--plugin-dir .` (or
  `CLAUDE_CODE_PLUGIN_DIRS`).
- `docs/` — human-facing guides.

The design decisions are recorded on issue #2.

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
