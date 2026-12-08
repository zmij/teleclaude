# Contributing to teleclaude

Thanks for your interest! This document describes how to propose changes.
AI agents should also read [AGENTS.md](AGENTS.md).

## Getting started

Requirements: Node.js (current LTS) and [pnpm](https://pnpm.io/).

```sh
git clone git@github.com:zmij/teleclaude.git
cd teleclaude
pnpm install
```

Setup, build and run instructions will be expanded once the project is scaffolded.

## Workflow

1. **Open or find an issue** for anything non-trivial, so the approach can be discussed first.
2. **Branch** from the latest `master`: `git switch -c feat/short-topic master`.
   Prefixes: `feat/`, `fix/`, `docs/`, `refactor/`, `test/`, `chore/`, `ci/`.
3. **Commit** using [Conventional Commits](https://www.conventionalcommits.org/):

   ```
   feat(bot): add allowlist check for inbound updates

   Reject updates from unknown chat IDs before they reach the session.
   ```

4. **Check locally** before pushing: typecheck, lint and tests must pass.
5. **Open a pull request** against `master` and fill in the template.
   Keep PRs focused — one logical change each.
6. **Address review** with follow-up commits; don't force-push over reviewed commits
   unless asked. All conversations must be resolved before merge.

## Branch protection

`master` is protected:

- No direct pushes — changes land only through pull requests.
- No force pushes or branch deletion.
- Linear history; PRs are **squash-merged**, so the PR title becomes the commit
  subject — make it a valid Conventional Commit.
- All review conversations must be resolved.
- Required status checks will be added once CI is in place.

Merged branches are deleted automatically.

## AI agent contributions

Changes made by AI coding agents are committed and pushed as the `zmij-slave[bot]`
GitHub App rather than as a human account. That keeps authorship honest and lets the
maintainer review and approve agent PRs like any other contributor's. See
[AGENTS.md](AGENTS.md#agent-identity) for how this is set up.

## Code style

- TypeScript in `strict` mode, ES modules.
- Formatting and linting are enforced by tooling (to be configured); don't hand-format
  against it.
- Write tests for behavior changes. Tests must not call the real Telegram API.
- Avoid adding dependencies without a clear reason stated in the PR.

## Secrets and security

- Never commit bot tokens, API keys, or real chat/user IDs. Use `.env` (git-ignored)
  and keep `.env.example` up to date with placeholders.
- **Reporting vulnerabilities:** please do not open a public issue. Use GitHub's
  [private vulnerability reporting](https://github.com/zmij/teleclaude/security/advisories/new).

## License

By contributing, you agree that your contributions are licensed under the
[Apache License 2.0](LICENSE).
