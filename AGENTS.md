# AGENTS.md

Guidance for AI coding agents (Claude Code, Codex, etc.) working in this repository.
Human contributors: see [CONTRIBUTING.md](CONTRIBUTING.md) — the rules below apply to you too.

## Project

**teleclaude** is a plugin for the Claude Code harness with a sidecar Telegram bot that
talks to one of the running Claude sessions, so a user can drive that session from Telegram.

> The detailed design brief is pending. Until it lands, do not invent architecture —
> ask, or keep changes minimal and easy to revise. Update this file when the brief and
> initial scaffolding are in place (layout, commands, architecture notes).

## Tech stack

- **Language:** TypeScript, `strict` mode, ES modules.
- **Runtime:** Node.js (current LTS).
- **Package manager:** pnpm. Commit the lockfile; do not mix package managers.

## Commands

_To be filled in once the project is scaffolded._ Expected shape:

```sh
pnpm install       # install dependencies
pnpm build         # compile
pnpm typecheck     # tsc --noEmit
pnpm lint          # lint + format check
pnpm test          # unit tests
```

Before declaring a task done, run typecheck, lint and tests, and report the real results.

## Workflow rules

- **Never push to `master`.** It is protected; all changes land through pull requests
  (squash-merged, linear history).
- Branch from up-to-date `master`. Name branches `<type>/<short-topic>`, e.g.
  `feat/telegram-auth`, `fix/reconnect-loop`. Agent-created branches may use `claude/<topic>`.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org/):
  `feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`, `ci:`, `build:`.
  Imperative mood, subject ≤ 72 chars, body explains *why*.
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

- **Never commit secrets.** Bot tokens, API keys, chat IDs of real users go in `.env`
  (git-ignored) or the OS keychain. Provide `.env.example` with placeholders only.
- **Authorization is mandatory.** Every inbound Telegram update must be checked against an
  explicit allowlist of users/chats before it reaches the session. Default deny.
- Never log tokens or full message contents at default log levels.
- Treat all Telegram input as untrusted: no shell interpolation, no eval, no path traversal.
- Report vulnerabilities privately (see CONTRIBUTING.md), not in public issues.
