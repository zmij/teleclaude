# Contributing to teleclaude

Thanks for your interest! This document describes how to propose changes.
AI agents should also read [AGENTS.md](AGENTS.md).

## Getting started

Requirements: Node.js 24 (see `.nvmrc`) and [pnpm](https://pnpm.io/), enabled with
`corepack enable`.

```sh
git clone git@github.com:zmij/teleclaude.git
cd teleclaude
pnpm install
```

Run `pnpm check` (typecheck, lint, tests) and `pnpm build` before pushing. To try your checkout in
Claude Code, build it and start Claude Code with `--plugin-dir .`; check the plugin with
`claude plugin validate .`.

How the pieces fit (and what to touch when adding a feature) is in the architecture notes of
[AGENTS.md](AGENTS.md#architecture-notes).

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
- At least one approving review is required; pushing new commits dismisses stale approvals.
- No force pushes or branch deletion.
- Linear history; PRs are **squash-merged**, so the PR title becomes the commit
  subject — make it a valid Conventional Commit.
- All review conversations must be resolved.
- CI (typecheck, lint, tests and build) must pass on Linux. It also runs on macOS, but that job is
  informational: macOS runners are scarce for open-source projects and can queue or time out.

Merged branches are deleted automatically.

## Code style

- TypeScript in `strict` mode, ES modules.
- Formatting and linting are enforced by Biome (`pnpm format` fixes most issues); don't
  hand-format against it.
- Write tests for behavior changes. Tests must not call the real Telegram API or run the real
  transcriber. Give timing-sensitive tests wide margins, or use fake timers.
- A change to the store's tables bumps the schema version and adds a migration, with a test that
  upgrades from the previous version.
- Keep the user guides (`docs/`), the configuration reference (`docs/configuration.md`) and the plugin skill
  (`skills/telegram/SKILL.md`) in step with behavior changes.
- Avoid adding dependencies without a clear reason stated in the PR.

## Secrets and security

- Never commit bot tokens, API keys, or real chat/user IDs. They belong in your own
  `~/.config/teleclaude/config.yaml` (see `docs/configuration.md`); tests use fake values.
- **Reporting vulnerabilities:** please do not open a public issue. Use GitHub's
  [private vulnerability reporting](https://github.com/zmij/teleclaude/security/advisories/new).

## License

By contributing, you agree that your contributions are licensed under the
[Apache License 2.0](LICENSE).
