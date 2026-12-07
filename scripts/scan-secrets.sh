#!/usr/bin/env bash
# Scans tracked files for things that must never be committed: keys and tokens, connection
# strings with a password, Supabase project refs and pooler hosts, personal email addresses,
# IP addresses, tailnet names, and home folder paths. Exits 1 on any hit.
#
# Private terms that cannot be listed in a public file (names, employers, a real project ref)
# go in a local denylist, one fixed string per line, outside the repository:
#   SCAN_DENYLIST=~/.config/simsim-brief/denylist.txt scripts/scan-secrets.sh
# That path is also the default. A missing file is skipped.
#
# Usage: scripts/scan-secrets.sh   (from anywhere inside the repository)
set -uo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root" || exit 2

list_files() {
  if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    git ls-files -co --exclude-standard
  else
    find . -type f -not -path './node_modules/*' -not -path '*/node_modules/*' -not -path './.git/*' | sed 's|^\./||'
  fi
}

files=()
while IFS= read -r f; do
  [ -f "$f" ] || continue
  case "$f" in
    *.png|*.jpg|*.jpeg|*.gif|*.ico|*.woff|*.woff2) continue ;;
    */node_modules/*|node_modules/*) continue ;;
  esac
  files+=("$f")
done < <(list_files)

hits=0
report() { # label, grep output
  [ -z "$2" ] && return
  echo "== $1"
  echo "$2"
  hits=$((hits + 1))
}

scan() { # label, extended regex, optional allow regex
  local out
  out="$(grep -nIE -- "$2" "${files[@]}" 2>/dev/null || true)"
  if [ -n "${3:-}" ] && [ -n "$out" ]; then out="$(echo "$out" | grep -vE -- "$3" || true)"; fi
  report "$1" "$out"
}

# Keys and tokens
scan 'private key'          '-----BEGIN [A-Z ]*PRIVATE KEY-----'
scan 'AWS access key'       '\b(AKIA|ASIA)[0-9A-Z]{16}\b'
scan 'GitHub token'         '\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}'
scan 'Slack token'          '\bxox[abprs]-[A-Za-z0-9-]{10,}'
scan 'Anthropic key'        'sk-ant-[A-Za-z0-9_-]{20,}'
scan 'OpenAI style key'     '\bsk-(proj-)?[A-Za-z0-9]{32,}'
scan 'Stripe key'           '\b(sk|rk)_live_[A-Za-z0-9]{16,}'
scan 'Google API key'       '\bAIza[0-9A-Za-z_-]{35}\b'
scan 'Google OAuth secret'  '\bGOCSPX-[A-Za-z0-9_-]{20,}'
scan 'Google refresh token' '\b1//0[A-Za-z0-9_-]{30,}'
scan 'Supabase secret key'  '\bsb_(secret|publishable)_[A-Za-z0-9_-]{20,}'
scan 'JWT'                  'eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}'
scan 'Healthchecks ping'    'hc-ping\.com/[0-9a-f-]{20,}'
scan 'Google Sheet id'      'docs\.google\.com/spreadsheets/d/[A-Za-z0-9_-]{20,}'
scan 'secret assignment'    '^[A-Z0-9_]*(SECRET|TOKEN|PASSWORD|API_KEY|DB_URL)[A-Z0-9_]*=[^[:space:]]{8,}'

# Connection strings with a password. Placeholders like ${...} and <...> are allowed.
scan 'DB URL with password' 'postgres(ql)?://[^:/@[:space:]"'"'"'`]+:[^@[:space:]"'"'"'`]+@' \
     'postgres(ql)?://[^:/@[:space:]]+:(\$\{|<)|postgres://a:b=c@h/db'

# Supabase project identifiers
scan 'Supabase project URL' '\b[a-z0-9]{20}\.supabase\.(co|in)\b'
scan 'Supabase dashboard'   'supabase\.com/dashboard/project/[a-z0-9]{20}'
scan 'Pooler login'         '\b(postgres|brief_[a-z]+)\.[a-z0-9]{20}\b'
scan 'Pooler host'          '\baws-[0-9]+-[a-z]{2}-[a-z]+-[0-9]+\.pooler\.supabase\.com'

# Personal addresses, networks, machines
scan 'Email address' '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}' \
     '@([Ee]xample\.(com|COM|org|net)|evil\.com|evil\.example|y\.com|users\.noreply\.github\.com)\b|@[0-9]'
scan 'Personal mail domain' '@(gmail|googlemail|yahoo|hotmail|outlook|icloud|me|proton|protonmail)\.(com|me)\b'
scan 'Tailnet name'  '\.ts\.net\b|\btail[0-9a-f]{4,}\.'
scan 'IP address'    '\b([0-9]{1,3}\.){3}[0-9]{1,3}\b' \
     '\b(127\.0\.0\.1|0\.0\.0\.0)\b|^test/[^:]+:[0-9]+:.*\b10\.[0-9]+\.[0-9]+\.[0-9]+\b'
scan 'Home folder path' '/Users/[A-Za-z0-9._-]+/|/home/[a-z][a-z0-9_-]+/'

# Local denylist of private fixed strings, case insensitive
denylist="${SCAN_DENYLIST:-$HOME/.config/simsim-brief/denylist.txt}"
if [ -f "$denylist" ]; then
  while IFS= read -r term; do
    term="${term%%#*}"; term="$(echo "$term" | sed 's/[[:space:]]*$//')"
    [ -z "$term" ] && continue
    out="$(grep -nIiF -- "$term" "${files[@]}" 2>/dev/null || true)"
    # Print where it was found, not the term itself, so the log does not leak it.
    [ -n "$out" ] && report 'denylist term' "$(echo "$out" | cut -d: -f1,2)"
  done < "$denylist"
  echo "denylist: checked $(grep -cvE '^[[:space:]]*(#|$)' "$denylist") terms"
else
  echo "denylist: none at $denylist (skipped)"
fi

echo "scanned ${#files[@]} files"
if [ "$hits" -gt 0 ]; then
  echo "FAIL: $hits pattern group(s) matched"
  exit 1
fi
echo "OK: no hits"
