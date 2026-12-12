---

name: merge-pr
description: Squash-merge a zmij/teleclaude (or teleclaude-examples) pull request as zmij-slave[bot] once zmij approved its current head and the required CI is green. Maintainer's machine only. Use when zmij approves a PR (merge on approval), or asks to merge one.
argument-hint: "[--repo=teleclaude-examples] <number> <commit title>"
allowed-tools: Bash(.claude/skills/merge-pr/merge-pr.sh *)
---

For the maintainer's machine only (see "Agent identity" in AGENTS.md): it acts as the
`zmij-slave[bot]` GitHub App through `~/.config/teleclaude-bot/token.sh`.

Run the script from the repository root, by this exact relative path (the pre-approval matches it):

```sh
.claude/skills/merge-pr/merge-pr.sh [--repo=teleclaude-examples] <number> "<conventional commit title>"
.claude/skills/merge-pr/merge-pr.sh --check <number> x   # checks only, merges nothing
```

The script refuses unless zmij's latest review approves the PR's current head and the required
check (Linux) succeeded on it, so run it as soon as an approval arrives; there is no separate ask.

- The title is the squash commit's subject: Conventional Commits, imperative, ≤ 72 characters,
  usually the PR title.
- A PR stacked on another branch: merge the base PR first; GitHub retargets the stacked one to
  master. Then merge master into it (if the conflicting files on master equal the base PR's final
  head, keep the stacked branch's side), run `pnpm check`, push, and re-request zmij's review (the
  push dismisses the approval).
- After a merge to master: the release routine (the `release-plugin` skill), unless only docs
  changed.
