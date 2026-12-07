# ADR 0005: Random web role password, SCRAM verifier only

**Status:** Accepted, 2026-12-07

## Context

The `brief_web` role logs in through the Supabase connection pooler from Vercel. It needs a password. A password typed by a person ends up in clipboard history, shell history, a chat, or the database dashboard. It also tends to be weak and is rarely rotated.

## Decision

`web/set-web-db.mjs`, run on the operator machine:

1. Reads the project ref and pooler host from `SUPABASE_PROJECT_REF` and `SUPABASE_POOLER_HOST`, and refuses to run without them.
2. Generates 24 random bytes as the password. It is never printed.
3. Computes a SCRAM SHA 256 verifier locally and puts only an `alter role ... password '<verifier>'` statement on the clipboard for the Supabase SQL editor.
4. Tests a real login through the pooler. On failure it stops and Vercel is not changed.
5. Writes the connection string to Vercel as a Sensitive `WEB_DB_URL` and redeploys.

## Consequences

- No person ever sees the password. Supabase never receives it in clear text.
- Rotation is one command.
- The script depends on the Vercel CLI, `pbcopy`, and a browser on macOS.
- The other component roles still have their passwords set by hand. Moving them to the same flow is open.
