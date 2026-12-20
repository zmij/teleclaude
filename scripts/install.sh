#!/bin/sh
# Installs teleclaude: the runner, the switchboard and the MCP server, and the
# Claude Code plugin where Claude Code is installed (README.md, Quick start). Each
# release publishes this script with its version filled in:
#
#   curl -fsSL https://github.com/zmij/teleclaude/releases/latest/download/install.sh | bash
#
# Options (after `bash -s --`): --no-plugin installs without the plugin even
# where Claude Code is installed; --plugin requires Claude Code.
#
# Where Claude Code is installed, the plugin is the installation (it updates
# with `claude plugin update`); without it, the release is unpacked into
# $TELECLAUDE_HOME/releases/<version> (~/.local/share/teleclaude by default)
# and `current` points at it. Either way ~/.local/bin/teleclaude runs it: the
# plugin's version when there is one, else `current`. Running the script again
# updates; the two releases before are kept.
#
# The environment can name another release (TELECLAUDE_VERSION) or where to
# download it from (TELECLAUDE_RELEASE_URL, a folder holding teleclaude.tar.gz
# and its .sha256).
set -eu

VERSION="${TELECLAUDE_VERSION:-@VERSION@}"
REPO="zmij/teleclaude"
HOME_DIR="${TELECLAUDE_HOME:-$HOME/.local/share/teleclaude}"
NODE_MAJOR=24

say() { printf 'teleclaude: %s\n' "$*"; }
fail() {
  printf 'teleclaude: %s\n' "$*" >&2
  exit 1
}

plugin=auto
for arg in "$@"; do
  case "$arg" in
    --no-plugin) plugin=no ;;
    --plugin) plugin=yes ;;
    -h | --help)
      echo "usage: install.sh [--plugin | --no-plugin]  (curl ... | bash -s -- --no-plugin)"
      exit 0
      ;;
    *) fail "unknown option $arg (--plugin, --no-plugin)" ;;
  esac
done

case "$VERSION" in
  @*@) base="https://github.com/$REPO/releases/latest/download" ;;
  *) base="https://github.com/$REPO/releases/download/v$VERSION" ;;
esac
base="${TELECLAUDE_RELEASE_URL:-$base}"

# Node.js 24 or later: everything teleclaude runs is a node program.
command -v node >/dev/null 2>&1 ||
  fail "needs Node.js $NODE_MAJOR or later on PATH, and there is no node on it"
major="$(node -p 'process.versions.node.split(".")[0]')"
[ "$major" -ge "$NODE_MAJOR" ] 2>/dev/null ||
  fail "needs Node.js $NODE_MAJOR or later; node on PATH is $(node -v)"

download() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL --retry 3 -o "$2" "$1"
  elif command -v wget >/dev/null 2>&1; then
    wget -q -O "$2" "$1"
  else
    fail "needs curl or wget to download the release"
  fi
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | cut -d' ' -f1
  else
    fail "needs sha256sum or shasum to check the download"
  fi
}

work="$(mktemp -d "${TMPDIR:-/tmp}/teleclaude-install.XXXXXX")"
trap 'rm -rf "$work"' EXIT INT TERM

say "downloading $base/teleclaude.tar.gz"
download "$base/teleclaude.tar.gz" "$work/teleclaude.tar.gz"
download "$base/teleclaude.tar.gz.sha256" "$work/teleclaude.tar.gz.sha256"
expected="$(cut -d' ' -f1 "$work/teleclaude.tar.gz.sha256")"
[ "$(sha256 "$work/teleclaude.tar.gz")" = "$expected" ] ||
  fail "the download does not match its checksum; nothing was installed"
mkdir "$work/release"
tar -xzf "$work/teleclaude.tar.gz" -C "$work/release"
[ -f "$work/release/dist/teleclaude.mjs" ] || fail "the release holds no dist/teleclaude.mjs"
version="$(node -p 'require(process.argv[1]).version' "$work/release/.claude-plugin/plugin.json")"

if [ "$plugin" = auto ]; then
  if command -v claude >/dev/null 2>&1; then plugin=yes; else plugin=no; fi
elif [ "$plugin" = yes ] && ! command -v claude >/dev/null 2>&1; then
  fail "--plugin needs Claude Code (claude) on PATH"
fi

if [ "$plugin" = yes ]; then
  # Claude Code's own installation: the plugin from the marketplace's release branch.
  if claude plugin marketplace list --json 2>/dev/null | grep -q '"name": *"teleclaude"'; then
    claude plugin marketplace update teleclaude >/dev/null
  else
    say "adding the teleclaude marketplace to Claude Code"
    claude plugin marketplace add "$REPO" >/dev/null
  fi
  if claude plugin list --json 2>/dev/null | grep -q '"teleclaude@teleclaude"'; then
    say "updating the Claude Code plugin"
    claude plugin update teleclaude@teleclaude
  else
    say "installing the Claude Code plugin"
    claude plugin install teleclaude@teleclaude
  fi
else
  # On its own: the release unpacked, `current` moved to it.
  target="$HOME_DIR/releases/$version"
  mkdir -p "$HOME_DIR/releases"
  rm -rf "$target.new"
  mv "$work/release" "$target.new"
  rm -rf "$target"
  mv "$target.new" "$target"
  # Its time is the install's, not the archive's: the releases before are told by it.
  touch "$target"
  # -n: the link to the release before is replaced, not followed into.
  ln -sfn "releases/$version" "$HOME_DIR/current"
  # The two releases before this one stay, for a running service to finish on.
  ls -1t "$HOME_DIR/releases" | grep -vx "$version" | tail -n +3 | while read -r old; do
    rm -rf "${HOME_DIR:?}/releases/$old"
  done
  say "installed teleclaude $version in $target"
fi

# The launcher, ~/.local/bin/teleclaude: it finds the plugin, else `current`, at each run.
ctl="$HOME_DIR/current/dist/ctl.mjs"
[ "$plugin" = yes ] && ctl="$work/release/dist/ctl.mjs"
result="$(NODE_NO_WARNINGS=1 node "$ctl" install-cli)" || fail "writing the launcher failed: $result"
case "$result" in
  *'"onPath":false'*) say "~/.local/bin is not on your PATH: add it to run teleclaude" ;;
esac
say "teleclaude $version is ready: run \`teleclaude setup\` to set up a bot"
