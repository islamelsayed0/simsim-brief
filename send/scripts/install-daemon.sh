#!/bin/bash
# Installs or updates the send script as a root owned LaunchDaemon.
# Run by the owner, in his own Terminal, never by an agent:
#   sudo bash send/scripts/install-daemon.sh
# Read the diff of the send folder before you run this. Whatever is in it becomes root code.
#
# What it builds, all owned by root:
#   /Library/SimsimBrief/runtime   a private copy of Node from nodejs.org, checked by its hash
#   /Library/SimsimBrief/app       a copy of the send folder
#   /Library/SimsimBrief/secrets   mode 700, holds secrets.env at mode 600
#   /Library/SimsimBrief/state     owned by the powerless user nobody, holds the counts report
#   /Library/SimsimBrief/logs      codes and counts only
# It never prints, copies or changes a secret. Loading the timer does not make it send:
# the database still decides that, through mode and the pause switch.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "run with sudo" >&2; exit 1; }

NODE_VERSION="v22.23.5"
NODE_SHA256="e7131995759b61a0170b646010d2ad35a5d37b4cb0d471f3e8317eac6f742f3d"
BASE="/Library/SimsimBrief"
SRC="$(cd "$(dirname "$0")/.." && pwd)"
PLIST="/Library/LaunchDaemons/com.simsim.brief.send.plist"

[ -f "$SRC/bin/send.mjs" ] || { echo "send folder not found at $SRC" >&2; exit 1; }
[ -d "$SRC/node_modules/pg" ] || { echo "run npm install in $SRC first" >&2; exit 1; }
[ -f "$SRC/config.json" ] || { echo "create $SRC/config.json from config.example.json first" >&2; exit 1; }
[ "$(uname -m)" = "arm64" ] || { echo "this installer is for Apple silicon" >&2; exit 1; }

umask 022
mkdir -p "$BASE/runtime" "$BASE/app" "$BASE/secrets" "$BASE/state" "$BASE/logs"

# 1. Private Node. Homebrew's Node is writable by the normal user, so it is never used here.
if [ ! -x "$BASE/runtime/bin/node" ] || [ "$("$BASE/runtime/bin/node" -v)" != "$NODE_VERSION" ]; then
  TMP="$(mktemp -d)"
  /usr/bin/curl -fsSL -o "$TMP/node.tar.gz" "https://nodejs.org/dist/$NODE_VERSION/node-$NODE_VERSION-darwin-arm64.tar.gz"
  echo "$NODE_SHA256  $TMP/node.tar.gz" | /usr/bin/shasum -a 256 -c - >/dev/null || { echo "Node download does not match its hash, stopping" >&2; rm -rf "$TMP"; exit 1; }
  rm -rf "$BASE/runtime"; mkdir -p "$BASE/runtime"
  /usr/bin/tar -xzf "$TMP/node.tar.gz" -C "$BASE/runtime" --strip-components 1
  rm -rf "$TMP"
fi

# 2. The app. Unload the timer first so a run never sees half a copy.
LC=/bin/launchctl
"$LC" bootout system "$PLIST" 2>/dev/null || true
/usr/bin/rsync -a --delete --exclude out --exclude .gitignore "$SRC/" "$BASE/app/"

# 3. Secrets file: created empty if missing, never overwritten.
[ -f "$BASE/secrets/secrets.env" ] || : > "$BASE/secrets/secrets.env"

# 4. Ownership. Only the state folder belongs to nobody.
/usr/sbin/chown -R root:wheel "$BASE/runtime" "$BASE/app" "$BASE/secrets" "$BASE/logs"
/bin/chmod -R go-w "$BASE/runtime" "$BASE/app"
/bin/chmod 700 "$BASE/secrets"; /bin/chmod 600 "$BASE/secrets/secrets.env"
/usr/sbin/chown nobody:nobody "$BASE/state"; /bin/chmod 755 "$BASE/state"
/usr/sbin/chown root:wheel "$BASE"; /bin/chmod 755 "$BASE"

# 5. The timer. Loaded only once the database login is stored.
/usr/bin/install -o root -g wheel -m 644 "$SRC/launchd/com.simsim.brief.send.plist" "$PLIST"
if /usr/bin/grep -q '^SIMSIM_BRIEF_SEND_DB_URL=.' "$BASE/secrets/secrets.env"; then
  "$LC" bootstrap system "$PLIST"
  echo "installed and loaded. The database is still the switch: mode and pause decide what is sent."
else
  echo "installed, not loaded. Store the secrets with set-secret.sh, then run this installer again."
fi
