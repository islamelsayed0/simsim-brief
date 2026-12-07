# Architecture

This page describes the parts of The Simsim Brief, how one morning edition moves through them, and when each step runs. All times are New York time (America/New_York). Daylight saving changes do not move the schedule, because every component computes the date and the clock in that time zone.

## Components

| Component | Code | Host | Talks to | Holds |
|---|---|---|---|---|
| Web | `web/` | Vercel serverless, Node 22 | Postgres as `brief_web` | `WEB_DB_URL` (Sensitive) |
| Checkpoint | `checkpoint/` | Vercel serverless, separate project | Postgres as `brief_checkpoint` | `CHECKPOINT_DB_URL`, `CHECKPOINT_SECRET` |
| Writer | `writer/` | A clean runner with no connectors and no operator data | Model API, then the checkpoint | Model API key, checkpoint URL, checkpoint secret |
| Send | `send/` | Root owned LaunchDaemon on a home Mac | Postgres as `brief_send` and `brief_sheet`, Gmail API, outside watchdog | Root only secrets file |
| Shared | `shared/` | Copied into each component | Nothing | The edition rules and the pinned Supabase root CA |
| Database | `db/` | Supabase Postgres | Nothing | Readers, editions, sends, settings |

Each deployable folder has its own `package.json` and is deployed on its own. `shared/` is copied into each one by `npm run sync`, and `npm test` fails if a copy drifts from the original.

### Web

Three routes and two static pages.

- `POST /api/signup` validates email and first name, checks a hidden trap field, applies a per address rate limit, and calls `brief_web.signup`. The response is the same whether the address is new, already on the list, or previously unsubscribed, so the form never reveals who is on the list.
- `/prefs?t=<token>` shows and saves one reader's sections.
- `/unsubscribe?t=<token>` shows a single button. Opening the link alone changes nothing, because mail scanners open links. The button, or a one click POST from a mail client, unsubscribes at once.
- `public/index.html` and `public/legal.html` are static. The only script is `public/signup.js`, loaded from the same origin.

### Checkpoint

One function. A `POST` with the edition JSON and the shared secret in the `x-brief-checkpoint-secret` header. The secret is compared in constant time. The body is parsed strictly: no repeated keys, no unknown fields, a size cap on the raw bytes, length limits on every field, no markup or control characters, and only plain `https` links on named hosts. The database sets the edition date itself. A rejection returns and records a fixed code such as `too_long.top_story.body`, never edition text. A `GET` with the same header returns today's status: `none`, `ready`, `held`, or `sent`.

### Writer

Plain code around one model call. The model receives `WRITER_PROMPT.md` and two tools that run on the provider side: web search and page reading. It returns text. The harness checks the text with the shared rules and makes the one POST. On a refusal the model is told the fixed code only and gets one more try. The run has a named model, a cap on tool calls and answer length, and a time limit.

### Send

A Node script started by launchd as root. Before anything is built it asserts the machine time zone, reads the run context from the database, and validates the edition again with the same shared rules. Then it takes one of three paths:

- `dry_run`: build every email, send none, write no `sends` rows.
- `test`: one email with all four sections to the configured test address. Recorded in `test_sends`. Never marks the edition sent.
- `live`: claim each reader in the database, send one email per reader, record the outcome.

### Database

Eight tables in `public`, all with row level security on and no policies. Five component roles, each with its own schema of `SECURITY DEFINER` functions. No role has a table privilege. Details are in [SECURITY_MODEL.md](SECURITY_MODEL.md).

## One morning, step by step

1. **3:00 AM. The writer runs.** It asks the checkpoint for today's status first. If an edition already exists or is held, it stops.
2. **The model writes.** It searches, reads pages, and returns one JSON edition: a greeting line, a top story, and up to two stories for each of the four sections, each with a source name and link.
3. **The harness checks it.** The same rules the checkpoint uses run locally first. A failure is sent back to the model as a code, once.
4. **The checkpoint stores it.** On success the row is saved for today with status `ready`. An existing row is never replaced, including a `held` one.
5. **3:45 AM. Second chance.** If there is still no valid edition, the writer runs once more.
6. **Before 5:00. The operator can hold.** Setting the edition to `held` means it will never be sent and never be replaced that day.
7. **5:00 AM. The send daemon starts.** launchd starts it at 5:00 and every 15 minutes until 10:45, plus once at boot. A run after the day's run has finished does nothing.
8. **Preflight.** If sending is paused, or there is no ready edition, or the edition fails validation, nothing is sent and the outcome is recorded. In live mode, if the reader count is over `max_live_recipients`, nobody gets mail.
9. **Claim, then send.** For each reader the daemon calls `brief_send.claim`. Inside one statement the database checks live mode, pause, edition status, the 4:55 to 11:00 window, the reader's status, and the daily ceiling, then inserts a `sends` row as `sending` and returns that one address. Only then is the email built from the reader's sections and sent through the Gmail API.
10. **Record the outcome.** Accepted by Google is `sent`. A clear refusal is `failed` with a fixed code. A connection that never opened, or a rate limit, is retried once. Anything uncertain, such as a timeout, stays `sending` and is never retried. Missing one email is better than sending two.
11. **Circuit breaker.** At three or more failures that are also more than a fifth of attempts, the run stops.
12. **Close out.** The edition is marked `sent` once no active reader is left without a row. The run is written to `send_runs` with counts read from the database.
13. **After a live send.** The subscriber sheet is refreshed through the separate `brief_sheet` role.
14. **5:15 AM. Report.** A one line summary of counts and codes is produced for the operator. It carries no addresses and no edition text.
15. **5:30 AM. Outside watchdog.** The daemon pings an outside check after every run. If no healthy ping has arrived by 5:30, the check alerts the operator without any help from the Mac. A paused or dry run morning counts as healthy.

## Schedule summary

| Time (New York) | What | Where |
|---|---|---|
| 3:00 AM | Writer run | Clean runner |
| Right after | Checkpoint validates and stores | Vercel |
| 3:45 AM | Writer retry if no valid edition | Clean runner |
| 4:55 AM | Live send window opens in the database | Postgres |
| 5:00 AM, then every 15 min to 10:45 | Send daemon | Home Mac |
| 5:15 AM | Run report to the operator | Home Mac |
| 5:30 AM | Watchdog deadline | Outside service |
| 11:00 AM | Live send window closes in the database | Postgres |

The writer timer is not active in this repository. `writer/github-actions.example.yml` shows one way to run it and stays an example until the operator approves where the writer runs.

## Failure behavior

| Situation | What happens |
|---|---|
| No valid edition at 5:00 | Nothing is sent. The run is recorded and the watchdog alerts. |
| Mac is off or asleep at 5:00 | The next timer run or the boot run catches up, but only until 11:00 the same morning. |
| Power cut | The Mac waits at the login screen and nothing runs. The watchdog alerts. |
| Daemon killed mid run | A rerun only picks up readers with no `sends` row, so nobody gets two emails. |
| Operator pauses mid run | The next claim is refused and the run stops. |
| Reader unsubscribes mid run | Their claim is refused. |
