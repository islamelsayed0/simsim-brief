# The Simsim Brief

A free morning news email for a small group of New York coworkers, written overnight by AI agents and approved by a human before anything is sent.

Live waitlist: **https://simsimbrief.vercel.app**

Each reader picks the sections they want: AI and tech, Business and markets, World and US headlines, and NYC local news. One edition is written each night and every reader gets only their own sections. The goal is a daily reading habit inside a small group. It is not built for growth or revenue.

This is the public edition of the repository. Infrastructure identifiers, addresses, and private review notes are left out on purpose. See [What is not in this repository](#what-is-not-in-this-repository).

---

## Contents

- [Status](#status)
- [Architecture](#architecture)
- [Components](#components)
- [Security model](#security-model)
- [Run it locally](#run-it-locally)
- [Repository layout](#repository-layout)
- [Roadmap](#roadmap)
- [What is not in this repository](#what-is-not-in-this-repository)
- [Author](#author)

---

## Status

True as of 2026-12-07.

| Part | State | Notes |
|---|---|---|
| Waitlist page | Live | Signups are saved as pending. Each one is approved by hand. |
| Change sections and unsubscribe pages | Live | Reached only through a private link token. |
| Database | Live | Postgres on Supabase, one locked down role per component. |
| Checkpoint | Built | Validates and stores each edition. |
| Writer | Built | Runs on demand. The scheduled runner is an example file and is not switched on. |
| Send daemon | Built, gated | Runs in dry run and test mode only. Test mode sends to the operator alone. |
| Live sends to readers | Not started | Nothing has been sent to a reader yet. |

## Architecture

```mermaid
flowchart LR
  reader["Reader browser"]

  subgraph vercel["Vercel (serverless, Node 22)"]
    web["web: waitlist, sections, unsubscribe"]
    cp["checkpoint: validate and store edition"]
  end

  subgraph runner["Clean runner, no connectors"]
    writer["writer: model plus WRITER_PROMPT.md"]
  end

  subgraph supa["Supabase Postgres (no Data API exposure)"]
    rweb["brief_web role"]
    rcp["brief_checkpoint role"]
    rsend["brief_send role"]
    rsheet["brief_sheet role"]
    rwd["brief_watchdog role"]
    tables[("tables: RLS on, no policies, no grants")]
    rweb --> tables
    rcp --> tables
    rsend --> tables
    rsheet --> tables
    rwd --> tables
  end

  subgraph mac["Home Mac"]
    send["send: root owned LaunchDaemon"]
  end

  human["Operator: approves signups, mode, and holds"]
  gmail["Gmail API (send only scope)"]
  watchdog["Outside watchdog ping"]

  reader -->|HTTPS| web
  web -->|pooler, pinned CA| rweb
  writer -->|edition JSON plus shared secret| cp
  cp -->|pinned CA| rcp
  send -->|pinned CA| rsend
  send -->|pinned CA| rsheet
  send --> gmail
  send --> watchdog
  human -.->|SQL editor| tables
  gmail --> reader
```

The full walk through of one morning is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Components

| Folder | What it does | Runs on |
|---|---|---|
| `web/` | Waitlist signup, change sections, one click unsubscribe, legal page. Plain HTML and JS, strict CSP. | Vercel serverless, Node 22 |
| `checkpoint/` | The only way an edition enters the database. Checks a shared secret in constant time and rejects anything that is not the exact expected shape. | Vercel serverless, its own project |
| `writer/` | Calls the model with `WRITER_PROMPT.md` and two provider side tools (web search, page reading). Checks the answer and makes one POST to the checkpoint. The model never sees a secret. | A clean runner with no connectors |
| `send/` | Builds one email per reader from their sections and sends it through the Gmail API. Claims each send in the database before it goes out. | Root owned LaunchDaemon on a home Mac |
| `shared/` | `edition.mjs` (the one definition of a valid edition) and `pgconfig.mjs` (Postgres TLS with the Supabase root CA pinned). Copied into each component by `npm run sync`. | Everywhere |
| `db/` | `001_init.sql` tables and constraints, `002_roles_and_functions.sql` one role and one schema of functions per component, `003_sheet_role.sql` moves the full list export to its own role. | Supabase Postgres |
| `test/` | `node --test` against an in memory Postgres (PGlite) loaded with the same migrations. | Local and CI |
| `design/` | The approved page and email designs, as exported. | Reference only |

## Security model

The short version. The long version, with a threat table and a grants matrix, is in [docs/SECURITY_MODEL.md](docs/SECURITY_MODEL.md).

- **Nothing leaves dry run without a human.** A fresh database starts in `dry_run` with sending paused. Only the operator changes the mode, and the database refuses `live` until a publisher name and postal address are set.
- **One database role per component.** Each role can execute only the `SECURITY DEFINER` functions in its own schema. No role has a table privilege. Every function runs with an empty `search_path`. Execute is revoked from `PUBLIC`, `anon`, and `authenticated`. No function schema is exposed through the Supabase Data API.
- **The send role cannot dump the list.** It gets one address at a time, through a claim function that also rechecks mode, pause, hold, and the clock for that one reader. The full export lives in a separate role used only after a live send.
- **TLS is verified.** The Supabase root CA is pinned in code and certificate checks are never turned off for a remote host.
- **Secrets never touch the repository.** Vercel holds its connection strings as Sensitive variables. The web role password is generated at random on the operator machine, and Supabase receives only a SCRAM hash of it (`web/set-web-db.mjs`). The send daemon reads its secrets from a root only file.
- **The model is boxed in.** The writer model has web search and page reading only. Plain code posts its output. The checkpoint treats the output as untrusted input.
- **Strict headers on the site.** `default-src 'none'`, no inline script, `frame-ancestors 'none'`, HSTS, `no-referrer`. Token pages are `no-store` and `noindex`.

## Run it locally

Requirements: Node 22 and npm. No database or cloud account is needed for the tests.

```sh
npm ci
npm --prefix web ci
npm --prefix checkpoint ci
npm --prefix send ci
npm test
```

`npm test` first checks that every copy of the files in `shared/` matches the original, then runs every file in `test/` against PGlite.

To see the site with a sample reader on an in memory database:

```sh
node scripts/dev-web.mjs
```

To render a sample email from an edition file:

```sh
node scripts/preview-sample.mjs path/to/edition.json 2026-11-28
```

Before committing, run the secret scan:

```sh
scripts/scan-secrets.sh
```

## Repository layout

```
.
├── web/              waitlist, sections, unsubscribe, legal (Vercel)
├── checkpoint/       edition intake and validation (Vercel)
├── writer/           model harness and an example scheduled workflow
├── send/             send daemon, Gmail client, LaunchDaemon plist, install scripts
├── shared/           edition rules and pinned CA, copied into each component
├── db/               SQL migrations 001 to 003
├── test/             node --test suites on PGlite
├── scripts/          dev server, sample preview, shared sync, secret scan
├── design/           approved designs
├── docs/             report, architecture, security model, ADRs
├── BRD.md            business requirements
├── BUILD.md          build instructions and approval gates
└── WRITER_PROMPT.md  the writer's instructions and the edition schema
```

## Roadmap

These are open. None of them is done.

- **Legal page placeholders.** The terms and privacy page still has bracketed fields for the publisher name and postal address. Live mode is blocked in the database until they are filled.
- **Gmail limits are untested.** Sending one message per reader from a normal account has not been tried at real volume. The plan is to move to a dedicated delivery service on an owned domain at about 50 readers or at the first spam report.
- **Watchdog alert channel off the Mac.** The send daemon pings an outside check, but the alert path still needs to be confirmed end to end so a dead Mac is noticed without the Mac's help.
- **First readers.** Approve the first coworkers on the waitlist, run a week in test mode, then switch to live for a two week trial.
- **Writer schedule.** Choose where the writer runs on a timer. `writer/github-actions.example.yml` is one option and stays inactive until approved.

## What is not in this repository

- The Supabase project ref, pooler host, and every connection string. `web/set-web-db.mjs` reads them from environment variables.
- The private design reviews and research notes. They are summarized in [docs/REPORT.md](docs/REPORT.md).
- Any reader data. There is none in this repository and there never was.

## Further reading

- [docs/REPORT.md](docs/REPORT.md): the case study. Problem, constraints, decisions, what was hard.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): components and one morning step by step.
- [docs/SECURITY_MODEL.md](docs/SECURITY_MODEL.md): threats, controls, grants, headers, gaps.
- [docs/adr/](docs/adr/): architecture decision records.
- [SECURITY.md](SECURITY.md): how to report a vulnerability.

## License

MIT. See [LICENSE](LICENSE).

## Author

Built by Islam Elsayed.

- GitHub: https://github.com/islamelsayed0
- Site: https://www.islamelsayed.net
