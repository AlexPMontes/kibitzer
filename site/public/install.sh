#!/bin/sh
# Installs or updates Kibitzer on macOS and Linux: https://github.com/apmontes/kibitzer
#
#   curl -fsSL https://apmontes.github.io/kibitzer/install.sh | sh
#   curl -fsSL https://apmontes.github.io/kibitzer/install.sh | sh -s -- --uninstall
#
# It never needs sudo. What it writes:
#   ~/.local/share/kibitzer   the app, and Node.js if you do not have version 22 or newer
#   ~/.local/bin/kibitzer     the command
# It asks before anything else: adding ~/.local/bin to your PATH, installing Claude Code, logging in.
# Your games are in ~/.kibitzer, which this script never touches.
set -eu

RELEASE="${KIBITZER_RELEASE_URL:-https://github.com/apmontes/kibitzer/releases/latest/download}"
NODE_DIST="https://nodejs.org/dist/latest-v24.x"
NODE_NEEDED=22
MARK="Kibitzer launcher, written by install.sh"

say() { printf '%s\n' "$*"; }
fail() {
  printf 'Kibitzer was not installed: %s\n' "$*" >&2
  exit 1
}

fetch() {
  curl -fsSL --retry 2 --proto '=https,file' "$1" -o "$2" || fail "could not download $1"
}

# Checks file $1 against the SHA-256 $2.
verify() {
  if command -v sha256sum >/dev/null 2>&1; then
    actual=$(sha256sum "$1")
  else
    actual=$(shasum -a 256 "$1")
  fi
  [ -n "$2" ] && [ "${actual%% *}" = "$2" ] || fail "$(basename "$1") did not arrive intact. Try again."
}

# Yes or no, from the keyboard: standard input is this script. Without a keyboard, no.
has_keyboard() { (: </dev/tty) 2>/dev/null; }
ask() {
  has_keyboard || return 1
  printf '%s [Y/n] ' "$1" >/dev/tty
  read -r answer </dev/tty || return 1
  case "$answer" in "" | [Yy]*) return 0 ;; *) return 1 ;; esac
}

is_recent_node() {
  major=$("$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null) || return 1
  [ "$major" -ge "$NODE_NEEDED" ] 2>/dev/null
}

install_node() {
  case "$(uname -s)" in Darwin) os=darwin ;; *) os=linux ;; esac
  case "$(uname -m)" in
    arm64 | aarch64) cpu=arm64 ;;
    x86_64 | amd64) cpu=x64 ;;
    *) fail "Node.js has no download for this processor. Install Node.js $NODE_NEEDED or newer and try again." ;;
  esac
  fetch "$NODE_DIST/SHASUMS256.txt" "$tmp/node-sums"
  line=$(grep -E "node-v[0-9.]+-$os-$cpu\.tar\.gz\$" "$tmp/node-sums") || fail "could not find Node.js for $os $cpu."
  file=${line##* }
  name=${file%.tar.gz}
  version=${name#node-}
  version=${version%%-*}
  if [ "$("$ROOT/node/bin/node" --version 2>/dev/null)" = "$version" ]; then return; fi

  say "Downloading Node.js $version, only for Kibitzer..."
  fetch "$NODE_DIST/$file" "$tmp/$file"
  verify "$tmp/$file" "${line%% *}"
  mkdir "$tmp/node"
  tar -xzf "$tmp/$file" -C "$tmp/node" --strip-components=1 "$name/bin/node" "$name/LICENSE"
  is_recent_node "$tmp/node/bin/node" ||
    fail "the official Node.js does not run on this system. Install Node.js $NODE_NEEDED or newer and try again."
  rm -rf "$ROOT/node"
  mv "$tmp/node" "$ROOT/node"
}

install_app() {
  say "Downloading Kibitzer..."
  fetch "$RELEASE/kibitzer.tgz" "$tmp/kibitzer.tgz"
  fetch "$RELEASE/kibitzer.tgz.sha256" "$tmp/kibitzer.sum"
  read -r sum _ <"$tmp/kibitzer.sum" || true
  verify "$tmp/kibitzer.tgz" "$sum"
  mkdir "$tmp/app"
  tar -xzf "$tmp/kibitzer.tgz" -C "$tmp/app" --strip-components=1
  node="$ROOT/node/bin/node"
  [ -x "$node" ] || node=node
  version=$("$node" "$tmp/app/bin/kibitzer.js" --version) || fail "the download does not start."
  # The old version stays in place until the new one is known to start.
  rm -rf "$ROOT/app"
  mv "$tmp/app" "$ROOT/app"
}

write_command() {
  mkdir -p "$BIN"
  cat >"$tmp/kibitzer" <<EOF
#!/bin/sh
# $MARK
root="\$HOME/.local/share/kibitzer"
# Where Claude Code installs itself.
PATH="\$PATH:\$HOME/.local/bin"
export PATH
node="\$root/node/bin/node"
[ -x "\$node" ] || node=node
command -v "\$node" >/dev/null 2>&1 || {
  echo "Kibitzer cannot find Node.js. Install Kibitzer again to fix it." >&2
  exit 1
}
exec "\$node" "\$root/app/bin/kibitzer.js" "\$@"
EOF
  chmod 755 "$tmp/kibitzer"
  mv "$tmp/kibitzer" "$BIN/kibitzer"
}

is_ours() { grep -q "$MARK" "$BIN/kibitzer" 2>/dev/null; }

offer_path() {
  case ":$PATH:" in *":$BIN:"*) return ;; esac
  line='export PATH="$HOME/.local/bin:$PATH"'
  case "${SHELL:-}" in
    */zsh) profile="${ZDOTDIR:-$HOME}/.zshrc" ;;
    */bash)
      profile="$HOME/.bashrc"
      if [ "$(uname -s)" = Darwin ]; then
        profile="$HOME/.bash_profile"
        [ -e "$profile" ] || profile="$HOME/.profile"
      fi
      ;;
    *) profile="" ;;
  esac
  if [ -n "$profile" ] && grep -qF "$line" "$profile" 2>/dev/null; then return; fi
  if [ -n "$profile" ] && ask "Add ~/.local/bin to your PATH in $profile, so that \`kibitzer\` works in any terminal?"; then
    printf '\n%s\n' "$line" >>"$profile"
    say "Done. It works in the terminals you open from now on."
  else
    say "To start it by typing \`kibitzer\`, add ~/.local/bin to your PATH. Until then: ~/.local/bin/kibitzer"
  fi
}

offer_claude() {
  PATH="$PATH:$BIN"
  export PATH
  if ! command -v claude >/dev/null 2>&1; then
    say "The chat needs Claude Code, and it is not installed. The board and the analysis work without it."
    ask "Install Claude Code with its official installer (https://claude.ai/install.sh)?" || return 0
    if ! curl -fsSL --proto '=https' https://claude.ai/install.sh -o "$tmp/claude.sh" ||
      ! bash "$tmp/claude.sh" </dev/tty || ! command -v claude >/dev/null 2>&1; then
      say "Claude Code was not installed. See https://claude.com/claude-code"
      return 0
    fi
  fi
  if ! claude auth status >/dev/null 2>&1 </dev/null && ask "Claude Code is not logged in. Log in now?"; then
    claude auth login </dev/tty || say "Not logged in. You can do it later with: claude auth login"
  fi
}

uninstall() {
  if is_ours; then rm -f "$BIN/kibitzer"; fi
  rm -rf "$ROOT"
  say "Kibitzer is uninstalled. Your games are still in ~/.kibitzer: delete that folder if you do not want them."
}

main() {
  [ -n "${HOME:-}" ] || fail "HOME is not set."
  ROOT="$HOME/.local/share/kibitzer"
  BIN="$HOME/.local/bin"
  start=yes
  for option in "$@"; do
    case "$option" in
      --uninstall)
        uninstall
        return
        ;;
      --no-start) start=no ;;
      *) fail "unknown option $option. There are two: --no-start and --uninstall." ;;
    esac
  done

  case "$(uname -s)" in
    Darwin | Linux) ;;
    *) fail "this script is for macOS and Linux. See https://github.com/apmontes/kibitzer#install" ;;
  esac
  [ -z "${SUDO_USER:-}" ] || fail "run it without sudo."
  if [ -e "$BIN/kibitzer" ] && ! is_ours; then
    fail "$BIN/kibitzer already exists and is something else."
  fi

  updating=no
  [ ! -d "$ROOT/app" ] || updating=yes
  mkdir -p "$ROOT"
  tmp=$(mktemp -d "$ROOT/tmp.XXXXXX")
  trap 'rm -rf "$tmp"' EXIT
  trap 'exit 130' INT TERM HUP

  # A Node.js downloaded by an earlier run is kept, and updated.
  if [ -x "$ROOT/node/bin/node" ] || ! is_recent_node node; then install_node; fi
  install_app
  write_command
  say "Kibitzer $version is installed."
  offer_path
  offer_claude
  rm -rf "$tmp"

  if [ "$updating" = yes ]; then
    say "If Kibitzer is open, close it with Ctrl+C and start it again to use this version."
  elif [ "$start" = yes ] && has_keyboard; then
    say ""
    exec "$BIN/kibitzer" </dev/tty
  fi
}

# Last, so that a download cut halfway does nothing.
main "$@"
