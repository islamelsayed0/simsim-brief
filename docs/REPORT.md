# The Simsim Brief: project report

A case study for anyone reviewing this repository: what the problem was, what limited the design, what was decided and why, and what is still open.

Live waitlist: https://simsimbrief.vercel.app

## The problem

I already get a personal morning briefing from my own AI agent. I wanted my New York coworkers to have an easy way into the news too. The personal one carries private information, so it cannot be shared. The plan was simple: a separate edition, with none of my data in it, that a few coworkers could read over coffee.

The goal is a daily reading habit inside a small group. Growth, revenue, and search ranking are explicit non goals. If readers stop opening it after a week, the test has answered the question and the brief stays personal.

## Constraints

- **Free tier everywhere.** Vercel hobby, Supabase free, a normal Gmail account, a Mac that was already on.
- **One operator.** I build it, run it, approve every reader, and get every alert. Nothing can depend on a team or an on call rotation.
- **Nothing leaves dry run without a human.** The system starts unable to send. Every step toward live is a manual switch, and the database enforces the switches, not just the code.
- **AI writes the content.** That means the content is untrusted input, and the model must be kept away from every secret and every piece of my private data.
- **Readers are real people I see every day.** A double email, a leaked address, or a missed unsubscribe is a personal problem, not a metric.

## Decisions and tradeoffs

### Serverless web plus a local send daemon

The waitlist, sections, and unsubscribe pages need to be reachable from anywhere, cheap, and boring. Vercel serverless fits. Sending is different. It runs once a morning, needs a long lived Gmail OAuth token, and should be impossible to trigger from the internet. A root owned LaunchDaemon on a home Mac does that: launchd owns the schedule, there is no inbound port, and the code and secrets sit in root owned paths that the agents running as my normal user cannot write or read.

The cost is a single point of failure. If the Mac is off, nobody gets mail that morning. I accepted that for a group this size, added a catch up window until 11:00, and put the alert outside the Mac so a dead Mac is still noticed. See [ADR 0001](adr/0001-serverless-web-and-local-send-daemon.md).

### One Postgres role per component instead of the Data API and RLS

Supabase's default path is the Data API with row level security policies. For a system with no end user logins, every policy would be written for a service, and one wrong policy exposes a table. I went the other way. Every table has RLS on with zero policies, so the Data API sees nothing. Each component gets its own login role that can call only the `SECURITY DEFINER` functions in its own schema. No role has a single table grant. Functions run with an empty `search_path`, and execute is revoked from `PUBLIC`, `anon`, and `authenticated`.

The function bodies are the whole boundary, so the boundary is reviewable in one file. A leaked web credential can sign someone up or change sections for a token it already has. It cannot list readers. A later migration (003) went one step further: the send role lost the full list export, which moved to its own role, so the send login hands out one address at a time and only during a live send. See [ADR 0002](adr/0002-one-postgres-role-per-component.md).

The cost is more setup: five logins to manage and every new query becomes a function. For eight tables that is fine.

### Pinned CA

Supabase signs database certificates with its own root, which Node does not ship. The common fix online is `rejectUnauthorized: false`, which turns TLS into encryption without authentication. Instead the Supabase root CA is pinned in `shared/pgconfig.mjs`, verification stays on, and a connection string that tries to set its own `ssl` option is refused so it cannot quietly override the pin. See [ADR 0003](adr/0003-pinned-supabase-root-ca.md).

### Manual approval

Every signup lands as `pending`. I approve each one by hand in the SQL editor. No confirmation email is sent in this release. For a list of people I know by name, a human check is stronger than a double opt in flow and costs nothing to build. If the list ever opens to strangers, a confirmation email replaces this. See [ADR 0004](adr/0004-human-gates-before-any-send.md).

### Random password with a SCRAM hash

Custom roles need a password, and the web role's password has to end up in Vercel. I did not want it in my clipboard history, a chat, or the Supabase dashboard. `web/set-web-db.mjs` generates a random password on my machine, computes the SCRAM SHA 256 verifier locally, and gives Supabase only the verifier. It tests a real login through the pooler, then writes the connection string straight into Vercel as a Sensitive variable. Nobody ever sees the password. Rotating it is one command. See [ADR 0005](adr/0005-random-password-scram-verifier.md).

## How the design was reviewed

Before any code was written, the business requirements and build plan went to three independent AI reviewers, each working from the same documents without seeing the others' output: Claude Code, Codex, and Hermes acting as the operator. Their findings were merged and deduplicated into one list of 54 items, ranked by severity.

Several decisions in this repository came straight from that list: checking mode, pause, hold, and the clock inside the database for every single reader instead of once per run; leaving a timed out send as `sending` forever instead of retrying it; making a signup for an existing address change nothing; making the unsubscribe link show a button instead of acting on GET, because mail scanners open links; and moving secrets on the Mac out of reach of the agents that run as the same user. The review files themselves are private and not part of this repository.

## What was hard

**A paused free tier database.** Supabase pauses free projects after a period of inactivity. The project paused during the build, and while it is paused nothing can connect. It had to be restored before work could go on. The lesson: when every connection fails at once, check the project state before debugging credentials, and remember that a quiet test phase can let the database go idle again.

**Pooler auth for custom roles.** Vercel functions need the Supabase connection pooler, not a direct connection. Custom roles log in through the pooler with the user name `role.projectref`, and the pooler host for a project is region specific. Getting a role created by migration, given login, given a password that nobody sees, and accepted by the pooler took several rounds. `web/set-web-db.mjs` now tests the login before it touches Vercel, so a bad host or password fails on my machine and leaves production unchanged.

**Keeping secrets away from my own agents.** The Mac that sends mail also runs AI agents as my user. Anything in my user keychain or home folder is reachable by them. The answer was to run the send script as a root owned daemon with a root only secrets file, a private copy of Node checked by its hash, and a root owned copy of the code. Installing it is a manual `sudo` step, never something an agent runs.

## Results so far

- The waitlist is live at https://simsimbrief.vercel.app, with manual approval of every signup.
- Editions run in dry run and test mode. Test mode sends one email to me only.
- Nothing has been sent to a reader yet.
- 41 automated tests run on every commit against an in memory Postgres loaded with the real migrations, covering signups, tokens, unsubscribe, double send protection, the send window, pause and hold mid run, the circuit breaker, role isolation, and checkpoint rejections.

## What is next

1. Fill the legal page placeholders and the publisher name and postal address. Live mode is blocked in the database until they exist.
2. Confirm the outside watchdog alert reaches me with the Mac off.
3. Run one week in test mode: check the Google grant survives, check spam placement in an outside inbox, and review every site the writer links to.
4. Approve the first coworkers and run a two week live trial.
5. Measure the only number that matters: are more than half of readers still reading in week two.
6. If the list grows to about 50, or at the first spam report, move off Gmail to a delivery service on an owned domain.
