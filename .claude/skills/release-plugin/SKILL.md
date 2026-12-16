---

name: release-plugin
description: Install a new teleclaude release on the maintainer's machine after a merge to master - update the plugin, back up the bots' databases, restart the claude-tcl service, check the bots and post the release note. Use after a PR merged to master (not for docs-only changes), or when asked to release.
argument-hint: "[--check]"
allowed-tools: Bash(.claude/skills/release-plugin/release.sh), Bash(.claude/skills/release-plugin/release.sh *)
---

For the maintainer's machine only: it updates the user's installed plugin and restarts the
`claude-tcl` user service, which runs this session. Run the script from the repository root, by
this exact relative path (the pre-approval matches it).

1. **Wait for the build:** `.claude/skills/release-plugin/release.sh --check` shows the latest
   `release.yml` run on master and the installed version. Wait until it is `completed success`
   (schedule a check rather than polling).
2. **No background agents running:** the restart kills them. If one runs, release after it reports.
3. **Schedule the wake-up first** (about 2 minutes), with what to do after the restart (steps 5-6).
4. **Install and restart:** `.claude/skills/release-plugin/release.sh --restart` updates the
   marketplace and the plugin, backs up every bot database except questodo's to
   `*.bak-before-<version>`, runs the new version's `teleclaude migrate --no-stop` (config keys
   and state files from before the switchboard/runner rename; it prints "nothing to change" once
   done, and writes a backup of each file it changes), and restarts `claude-tcl` 10 s later. If
   migrate changed a bot's settings file kept in git, commit that change there.
5. **After the restart:** check `status` of every bot the session uses. A switchboard still on an
   older build (no session was attached at the restart) gets restarted with the `restart` tool.
   Don't run `teleclaude migrate` without `--no-stop` here: it would stop questodo's sidecar,
   which runs an older build on purpose. Old sidecars of the other bots are stopped by their new
   switchboards at start (the handover).
6. **Release note:** in the maintainer's Releases topic (the chat and topic are in local memory),
   starting `#release teleclaude <version>`: one bullet per merged PR with its number, then the PR
   links, with link previews off, sent silently (no notification sound).

The questodo session restarts on its own schedule: never message it about releases, and never
restart its service.
