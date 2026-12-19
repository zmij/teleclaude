---

name: release-plugin
description: Publish and install a new teleclaude release on the maintainer's machine - start release.yml on master, update the plugin, back up the bots' databases, restart the claude-tcl service and check the bots. Use when zmij asks to release, or when a batch of merged PRs is worth releasing together; not after every merge.
argument-hint: "[--publish|--check]"
allowed-tools: Bash(.claude/skills/release-plugin/release.sh), Bash(.claude/skills/release-plugin/release.sh *)
---

For the maintainer's machine only: it updates the user's installed plugin and restarts the
`claude-tcl` user service, which runs this session. Run the script from the repository root, by
this exact relative path (the pre-approval matches it).

0. **When:** releases are batched. A merge to master publishes nothing; release when zmij asks, or
   when several merged PRs are worth trying together (say which are waiting). Docs-only merges
   need no release.
1. **Publish:** `.claude/skills/release-plugin/release.sh --publish` starts `release.yml` on
   master's head. It builds, publishes the `release` branch and a GitHub Release, whose event
   makes the front desk post the note.
2. **Wait for the build:** `.claude/skills/release-plugin/release.sh --check` shows the latest
   `release.yml` run, master's head and the installed version. Wait until the run is `completed
   success` on master's head (schedule a check rather than polling).
3. **No background agents running:** the restart kills them. If one runs, release after it reports.
4. **Schedule the wake-up first** (about 2 minutes), with what to do after the restart (step 6).
5. **Install and restart:** `.claude/skills/release-plugin/release.sh --restart` updates the
   marketplace and the plugin, backs up every bot database except questodo's to
   `*.bak-before-<version>`, runs the new version's `teleclaude migrate --no-stop` (config keys
   and state files from before the switchboard/runner rename; it prints "nothing to change" once
   done, and writes a backup of each file it changes), asks each runner (`teleclaude run`,
   questodo's left alone) to restart itself on the new version once idle (`SIGUSR2`; runners too
   old for that are listed, and a plain one moves by itself), and restarts `claude-tcl` 10 s later. If
   migrate changed a bot's settings file kept in git, commit that change there.
6. **After the restart:** check `status` of every bot the session uses. A switchboard still on an
   older build (no session was attached at the restart) gets restarted with the `restart` tool.
   Don't run `teleclaude migrate` without `--no-stop` here: it would stop questodo's sidecar,
   which runs an older build on purpose. Old sidecars of the other bots are stopped by their new
   switchboards at start (the handover).
7. **Release note:** none from this session. The front desk posts it when GitHub publishes the
   release (step 1).

The questodo session restarts on its own schedule: never message it about releases, and never
restart its service.
