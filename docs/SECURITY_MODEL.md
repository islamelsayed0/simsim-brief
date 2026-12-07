# Security model

This page states what the system protects, against what, and how. It also states what it does not protect yet. Every grant below was read from `db/001_init.sql`, `db/002_roles_and_functions.sql`, and `db/003_sheet_role.sql`. Every header was read from `web/vercel.json` and `checkpoint/vercel.json`.

## Assets

1. Reader email addresses and first names.
2. Reader link tokens, which act as the only credential for the sections and unsubscribe pages.
3. The sending Gmail account.
4. Database credentials for each component.
5. The checkpoint secret and the model API key.
6. The operator's private data on the home Mac, which must never reach an edition.
7. Reader trust: no double sends, no sends after unsubscribe, no false content passed off as fact.

## Threat model

| Asset | Threat | Control |
|---|---|---|
| Reader list | A leaked web credential is used to dump every address | `brief_web` can only call `signup`, `get_prefs`, `set_prefs`, and `unsubscribe`. None of them lists readers. No table privilege. |
| Reader list | A compromised send host dumps every address | `brief_send` gets one address per `claim` call, and only during a live send inside the morning window. The full export lives in `brief_sheet`, a separate login (migration 003). |
| Reader list | Direct access through the Supabase Data API | No function schema is exposed to the Data API. Every table has RLS on with zero policies. Execute is revoked from `anon` and `authenticated`. |
| Reader list | Enumeration through the signup form | Same response for new, existing, and unsubscribed addresses. |
| Reader settings | Someone types a reader's address to change their sections | A signup never changes a pending or active reader. Changes require the reader's own token. |
| Unsubscribed reader | Reactivation by a typed address | Becomes a flagged pending request with a new token. The database refuses `unsubscribed` to `active` directly. The operator confirms with the person. |
| Link tokens | Leak through referrer, cache, or search index | 64 hex character random token. `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, `noindex`. Tokens never appear in titles or app logs. |
| Database traffic | Interception or a forged server | TLS with the Supabase root CA pinned in `shared/pgconfig.mjs`. `rejectUnauthorized` is always true for remote hosts. A URL that tries to set its own `ssl` option is refused. |
| Edition content | Prompt injection from a web page makes the model leak a secret | The model never sees a secret and has no tool that posts. Plain code posts. |
| Edition content | Injected markup or a malicious link reaches an inbox | Checkpoint rejects `<`, `>`, control and hidden formatting characters, non `https` links, IP hosts, ports, credentials in URLs, and encoded lookalike hosts. All text is escaped again at render time. The email shows the real host beside every link. |
| Edition content | The model writes something false | Not solved by code. Every story links its source, every email carries an AI notice, and test mode sends only to the operator first. The checkpoint checks shape, not truth. |
| Operator data | Personal data flows into a public edition | The writer runs in a clean place with no connectors, no memory, and no access to the operator's files. |
| Gmail account | Script reads the inbox | OAuth scope is `gmail.send` only. Sheet access is `drive.file`, which reaches only files the script created. |
| Send secrets | Agents on the same Mac read them | Secrets sit in a root owned file at mode 600. The daemon runs as root from a root owned copy of the code and a private, hash checked Node runtime. |
| Delivery | Double send after a crash or rerun | A `sends` row is claimed before each email. A unique key on reader and date blocks a second claim. Uncertain outcomes are never retried. |
| Delivery | Mass send by mistake | Fresh database is `dry_run` and paused. `live` requires a publisher name and postal address. `max_live_recipients` caps a morning. Mode, pause, hold, and clock are rechecked inside the database for every reader. |
| Signup form | Bot flood | Hidden trap field, five signups per ten minutes per address in code, a host firewall rule, and a database cap of 30 new signups per hour in total. |
| Checkpoint | Forged edition | Shared secret compared with `timingSafeEqual`. A wrong secret is never recorded. |

## Roles and grants

Every component role is created `nologin noinherit` with a connection limit and a statement timeout. The operator turns on login and sets each password by hand, outside any file. `alter default privileges revoke execute on functions from public` runs first, and every function is created with `set search_path = ''`.

| Role | Login | Conn limit | Timeout | Schema usage | Functions it may execute | Tables |
|---|---|---|---|---|---|---|
| `brief_web` | operator enables | 10 | 5s | `brief_web` | `signup`, `get_prefs`, `set_prefs`, `unsubscribe` | none |
| `brief_checkpoint` | operator enables | 3 | 5s | `brief_checkpoint` | `save_edition`, `record_rejection`, `edition_status` | none |
| `brief_send` | operator enables | 3 | 15s | `brief_send` | `get_run_context`, `list_recipients`, `claim`, `finish`, `reclaim_failed`, `list_retryable`, `claim_test`, `finish_test`, `mark_edition_sent`, `record_run`, `run_report` | none |
| `brief_sheet` | operator enables | 2 | 15s | `brief_sheet` | `sheet_export` | none |
| `brief_watchdog` | operator enables | 2 | 5s | `brief_watchdog` | `status` (counts only, no personal data) | none |
| `anon`, `authenticated` | Supabase managed | | | none of the above | none of the above (explicitly revoked) | RLS on, no policies |
| `PUBLIC` | | | | none of the above | none (default and explicit revoke) | none |
| `brief_internal` schema | not a role | | | no role has usage | clock, date helpers, guard triggers | |

What each read returns, so the boundary is clear:

- `brief_send.list_recipients` returns reader ids, first names, and section flags. No address and no token. Enough for a dry run build.
- `brief_send.claim` returns one address and token, only after it has inserted the `sends` row and every live condition holds at that moment.
- `brief_sheet.sheet_export` returns the full list without tokens. It moved out of `brief_send` in migration 003 so the send login alone cannot export every address.

The database also enforces these rules itself, whatever the code does: an active reader has at least one section and an approval date, an unsubscribed reader has an unsubscribe date, edition content cannot change once saved, a sent edition cannot change status, test mode needs a test address, and live mode needs the publisher name and postal address. Changes to mode and pause are written to `settings_log` by a trigger.

## Secrets handling

| Secret | Where it lives | Who can read it |
|---|---|---|
| Web DB connection string | Vercel environment variable, marked Sensitive | Web functions at run time |
| Checkpoint DB connection string, checkpoint secret | Vercel environment variables on the checkpoint project | Checkpoint function |
| Model API key, checkpoint URL and secret | Runner secret store | Writer harness, never the model |
| Send DB, sheet DB, Google OAuth client and refresh token, watchdog URL | `/Library/SimsimBrief/secrets/secrets.env`, root owned, mode 600 | The root LaunchDaemon |
| Supabase service key | Exists in the project | Deployed nowhere |

The web role password is never typed or seen by a person. `web/set-web-db.mjs` generates 24 random bytes on the operator machine, computes a SCRAM SHA 256 verifier locally, and puts only the verifier on the clipboard for the Supabase SQL editor. It then tests a login through the pooler and writes the connection string straight into Vercel as a Sensitive variable. The project ref and pooler host come from environment variables. To rotate, run it again.

Each folder has a `.env.example` with names and empty values. `scripts/scan-secrets.sh` and the gitleaks workflow check for anything that looks like a key, a token, a connection string with a password, or an IP address.

## Web headers

From `web/vercel.json`, applied to every path:

| Header | Value |
|---|---|
| `Content-Security-Policy` | `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'` |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains` |
| `Referrer-Policy` | `no-referrer` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), interest-cohort=()` |

Pages that carry a token also send `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow`. The checkpoint sends `no-store`, `nosniff`, and `noindex` on every response.

`style-src` allows `'unsafe-inline'` because the approved design uses inline style attributes. Scripts are not allowed inline.

## Rate limiting

| Layer | Limit |
|---|---|
| Vercel firewall rule | Five signups per ten minutes per network address |
| Web code (`web/lib/handlers.mjs`) | The same limit, best effort, per function instance |
| Database (`brief_web.signup`) | At most 30 new signups per hour across everyone |
| Role connection limits | 10 for web, 3 for checkpoint and send, 2 for sheet and watchdog |

## What is not protected yet

- **Content truth.** The checkpoint validates shape. It cannot tell whether a source supports a claim. Human review during test week is the only control.
- **Fonts are third party.** Pages load Google Fonts, so Google sees page loads. The privacy page says so.
- **Vercel request logs** hold the full URL that was opened, including a token. Tokens are kept out of app logs, but platform logs are outside this code.
- **The in code rate limit** is per instance and resets on cold start. The firewall rule and the database cap are the real limits.
- **Single Mac.** The send path depends on one home machine. A power cut stops sending until the operator logs in. The outside watchdog is the detection, not a failover.
- **Gmail as a sender.** Deliverability and volume limits are untested at real scale.
- **Legal text** is a draft with placeholders and has not been reviewed by a lawyer.
- **Root on the Mac.** Anyone with root on that machine can read the send secrets. That is accepted for a single operator home setup.
