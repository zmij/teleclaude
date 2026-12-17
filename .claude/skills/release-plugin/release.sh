#!/bin/sh
# Installs the latest teleclaude release on this machine, after release.yml finished on master.
# release.yml runs only by hand: --publish starts it on master's head.
# Usage: release.sh [--publish] [--check] [--restart]
#   --publish:   starts release.yml on master (publishes a new version), and exits
#   (no option): updates the marketplace and the plugin, backs up the bots' databases
#                (questodo's excluded) to *.bak-before-<version>, runs the new version's
#                `teleclaude migrate --no-stop` (old config keys and state file names; a no-op
#                once done), prints the new version
#   --check:     only reports the latest release run, master's head and the installed version
#   --restart:   also restarts claude-tcl 10 s later (this ends the calling session's process:
#                schedule a wake-up first, and never while a background agent runs)
set -eu

check_only=false
restart=false
publish=false
for arg in "$@"; do
  case $arg in
    --check) check_only=true ;;
    --restart) restart=true ;;
    --publish) publish=true ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

GH_TOKEN="$("$HOME/.config/teleclaude-bot/token.sh")"
export GH_TOKEN
if $publish; then
  gh api --method POST "repos/zmij/teleclaude/actions/workflows/release.yml/dispatches" -f ref=master
  echo "release.yml started on master ($(gh api repos/zmij/teleclaude/commits/master --jq '.sha[0:8]')); wait for --check"
  exit 0
fi
run=$(gh api "repos/zmij/teleclaude/actions/workflows/release.yml/runs?branch=master&per_page=1" \
  --jq '.workflow_runs[0] | "\(.status) \(.conclusion // "-") \(.head_sha[0:8])"')
installed() { claude plugin list 2>/dev/null | awk '/teleclaude@teleclaude/{f=1} f&&/Version:/{print $2; exit}'; }
master=$(gh api repos/zmij/teleclaude/commits/master --jq '.sha[0:8]')
echo "latest release run: $run; master: $master; installed: $(installed)"
$check_only && exit 0

case $run in
  "completed success "*) ;;
  *) echo "the latest release run hasn't succeeded yet: $run" >&2; exit 1 ;;
esac

(cd "$HOME" && claude plugin marketplace update teleclaude >/dev/null && claude plugin update teleclaude@teleclaude) | tail -1
version=$(installed)
cd "$HOME/.local/share/teleclaude"
for f in *.sqlite; do
  case $f in *questodo*) continue ;; esac
  cp -p "$f" "$f.bak-before-$version"
done
echo "backed up: $(ls ./*.bak-before-"$version" | wc -l) databases (bak-before-$version)"
# Configs from before the switchboard/runner rename: rewritten once, a no-op on later releases.
# Running processes are left to the restart: the new sessions stop an old sidecar themselves.
teleclaude="$HOME/.claude/plugins/cache/teleclaude/teleclaude/$version/bin/teleclaude"
if [ -x "$teleclaude" ] && "$teleclaude" migrate --help >/dev/null 2>&1; then
  "$teleclaude" migrate --no-stop
else
  echo "no teleclaude migrate in $version; skipped"
fi
if $restart; then
  systemd-run --user --on-active=10 systemctl --user restart claude-tcl >/dev/null 2>&1
  echo "claude-tcl restarts in 10 s"
fi
