#!/bin/bash
# Stores one secret for the send script in the root only secrets file. Run by the owner:
#   sudo bash send/scripts/set-secret.sh send-db-url
# Names: send-db-url  sheet-db-url  google-client-id  google-client-secret  healthcheck-url
# The value is pasted at a hidden prompt. It is never shown, logged, or put on a command line.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "run with sudo" >&2; exit 1; }
case "${1:-}" in
  send-db-url) key=SIMSIM_BRIEF_SEND_DB_URL ;;
  sheet-db-url) key=SIMSIM_BRIEF_SHEET_DB_URL ;;
  google-client-id) key=SIMSIM_BRIEF_GOOGLE_CLIENT_ID ;;
  google-client-secret) key=SIMSIM_BRIEF_GOOGLE_CLIENT_SECRET ;;
  healthcheck-url) key=SIMSIM_BRIEF_HEALTHCHECK_URL ;;
  *) echo "usage: sudo bash $0 send-db-url | sheet-db-url | google-client-id | google-client-secret | healthcheck-url" >&2; exit 2 ;;
esac
dir=/Library/SimsimBrief/secrets; file="$dir/secrets.env"
umask 077
mkdir -p "$dir"; touch "$file"
printf 'Paste the value for %s and press return (nothing will show): ' "$1" >&2
IFS= read -rs value; echo >&2
[ -n "$value" ] || { echo "empty value, nothing stored" >&2; exit 1; }
case "$value" in *$'\n'*|*$'\r'*) echo "the value holds a line break, nothing stored" >&2; exit 1 ;; esac
tmp="$(mktemp "$dir/.new.XXXXXX")"
/usr/bin/grep -v "^$key=" "$file" > "$tmp" || true
printf '%s=%s\n' "$key" "$value" >> "$tmp"
unset value
/bin/mv "$tmp" "$file"
/usr/sbin/chown root:wheel "$dir" "$file"; /bin/chmod 700 "$dir"; /bin/chmod 600 "$file"
echo "stored $1" >&2
