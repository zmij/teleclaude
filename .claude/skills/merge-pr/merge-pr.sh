#!/bin/sh
# Squash-merges a zmij/teleclaude pull request as zmij-slave[bot], only if zmij's latest review
# approves the PR's current head and every check run on that head succeeded (or was skipped).
# Usage: merge-pr.sh [--check] [--repo=teleclaude-examples] <number> <commit title>
#   --check: run the checks, merge nothing; --repo: another zmij repo the bot works on
set -eu

check_only=false
[ "${1:-}" = "--check" ] && { check_only=true; shift; }
repo=zmij/teleclaude
required="ubuntu"   # the required check: Linux only (macOS is informational)
case "${1:-}" in
  --repo=teleclaude-examples) repo=zmij/teleclaude-examples; required="^check$"; shift ;;
  --repo=*) echo "unsupported repo: $1" >&2; exit 2 ;;
esac

number=${1:?usage: merge-pr.sh <number> <commit title>}
title=${2:?usage: merge-pr.sh <number> <commit title>}
case $number in *[!0-9]*) echo "not a PR number: $number" >&2; exit 2 ;; esac

GH_TOKEN="$("$HOME/.config/teleclaude-bot/token.sh")"
export GH_TOKEN

head=$(gh api "repos/$repo/pulls/$number" --jq 'select(.state == "open") | .head.sha')
[ -n "$head" ] || { echo "PR #$number is not open" >&2; exit 1; }

review=$(gh api "repos/$repo/pulls/$number/reviews?per_page=100" \
  --jq "[.[] | select(.user.login == \"zmij\" and .state != \"COMMENTED\")] | last | \"\(.state) \(.commit_id)\"")
[ "$review" = "APPROVED $head" ] || { echo "PR #$number: zmij's latest review is not an approval of $head ($review)" >&2; exit 1; }

checks=$(gh api "repos/$repo/commits/$head/check-runs?per_page=100" \
  --jq '[.check_runs[] | select(.name | test("'"$required"'"))] | if length == 0 then "none" else map(.conclusion // "pending") | unique | join(",") end')
[ "$checks" = "success" ] || { echo "PR #$number: required CI on $head is not green ($checks)" >&2; exit 1; }

if $check_only; then echo "PR #$number: ready to merge ($head)"; exit 0; fi
gh api -X PUT "repos/$repo/pulls/$number/merge" -f merge_method=squash -f sha="$head" -f commit_title="$title" --jq .message
