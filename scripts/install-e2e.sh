#!/bin/sh
# Tries the installer (site/public/install.sh) as a new user without Node.js: installs, starts,
# updates and uninstalls, in an empty home. Downloads Node.js from nodejs.org.
# Run: npm run e2e:install
set -eu
cd "$(dirname "$0")/.."
installer="$PWD/site/public/install.sh"
dir=$(mktemp -d)
server=""
trap '[ -z "$server" ] || kill "$server" 2>/dev/null; rm -rf "$dir"' EXIT
mkdir "$dir/home" "$dir/release"

check() {
  what=$1
  shift
  if "$@" >/dev/null 2>&1; then echo "✓ $what"; else
    echo "✗ $what"
    exit 1
  fi
}
no() { ! "$@"; }
# Only what a new user's terminal has.
as_user() { env -i HOME="$dir/home" SHELL=/bin/sh PATH=/usr/bin:/bin KIBITZER_RELEASE_URL="file://$dir/release" "$@"; }
run_installer() { as_user sh -s -- "$@" <"$installer"; }

npm pack --pack-destination "$dir" >/dev/null 2>&1
scripts/release-files.sh "$dir"/kibitzer-*.tgz "$dir/release"
command="$dir/home/.local/bin/kibitzer"
root="$dir/home/.local/share/kibitzer"
version=$(node -p 'require("./package.json").version')

check "there is no Node.js to begin with" no as_user sh -c 'command -v node'
run_installer --no-start
check "brings its own Node.js" test -x "$root/node/bin/node"
check "the command works" test "$(as_user "$command" --version)" = "$version"

# Not through as_user: `$!` would be a shell around Kibitzer, and not Kibitzer.
env -i HOME="$dir/home" PATH=/usr/bin:/bin "$command" --no-open --port 4971 >"$dir/log" 2>&1 &
server=$!
check "starts" curl -fs --retry 20 --retry-delay 1 --retry-connrefused http://127.0.0.1:4971/
kill "$server"
wait "$server" 2>/dev/null || true
server=""
check "closes" no curl -fs http://127.0.0.1:4971/

mac_app="$dir/home/Applications/Kibitzer.app"
menu_entry="$dir/home/.local/share/applications/io.github.apmontes.kibitzer.desktop"
if [ "$(uname -s)" = Darwin ]; then
  check "the icon is well formed" plutil -lint "$mac_app/Contents/Info.plist"
  as_user "$mac_app/Contents/MacOS/Kibitzer" --no-open --port 4971
  check "the icon starts it, and it stays open" curl -fs http://127.0.0.1:4971/
  server=$(pgrep -f "$root/app/bin/kibitzer.js")
  kill "$server"
  server=""
  rm "$root/icon.log"
else
  check "the menu entry points to the command" grep -q "^Exec=\"$command\" --auto-quit$" "$menu_entry"
  check "the menu entry has its picture" test -f "$(sed -n 's/^Icon=//p' "$menu_entry")"
  if command -v desktop-file-validate >/dev/null; then check "is well formed" desktop-file-validate "$menu_entry"; fi
fi

mkdir -p "$dir/home/.kibitzer"
echo mine >"$dir/home/.kibitzer/a-game"
output=$(run_installer)
check "updates without downloading Node.js again" no sh -c 'echo "$1" | grep -q "Downloading Node"' - "$output"
check "leaves no temporary files" test "$(ls "$root" | tr '\n' ' ')" = "app node path "

echo broken >>"$dir/release/kibitzer.tgz"
check "refuses a damaged download" no run_installer
check "and keeps the installed version" as_user "$command" --version

run_installer --uninstall
check "uninstalls" test ! -e "$command" -a ! -e "$root" -a ! -e "$mac_app" -a ! -e "$menu_entry"
check "keeps the games" test -f "$dir/home/.kibitzer/a-game"

echo "echo other" >"$command"
check "does not replace another program" no run_installer
