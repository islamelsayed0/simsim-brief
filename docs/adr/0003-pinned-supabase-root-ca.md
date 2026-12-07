# ADR 0003: Pin the Supabase root CA

**Status:** Accepted, 2026-11-25

## Context

Supabase signs Postgres server certificates with its own root CA, which is not in Node's trust store. Connections fail verification by default. The common workaround is `rejectUnauthorized: false`, which keeps encryption but drops authentication of the server.

## Decision

- Embed the Supabase Root 2021 CA in `shared/pgconfig.mjs`, with its SHA 256 fingerprint and expiry in a comment.
- Always set `rejectUnauthorized: true` for any host other than localhost.
- Refuse any connection string that carries its own `ssl` option, so it cannot override the pin.
- Copy the file into every component with `npm run sync`. `npm test` fails if a copy differs.

## Consequences

- A forged or intercepted database server is rejected.
- The CA expires in April 2031. It must be replaced before then, and a rotation by Supabase would need a code change.
- Local tests connect to PGlite on localhost without TLS.
