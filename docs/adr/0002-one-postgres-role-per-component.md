# ADR 0002: One Postgres role per component, no Data API

**Status:** Accepted, 2026-11-25. Amended by migration 003 on 2026-12-07.

## Context

Supabase usually exposes tables through its Data API and protects them with row level security policies. This system has no end user logins. Every caller is a service. Writing RLS policies for services spreads the access rules across many policies, and one mistake exposes a table to the public API.

## Decision

- Every table in `public` has RLS enabled with zero policies.
- Each component gets its own role (`brief_web`, `brief_checkpoint`, `brief_send`, `brief_sheet`, `brief_watchdog`), created `nologin noinherit` with a connection limit and statement timeout.
- Each role has usage on its own schema only, and execute on the `SECURITY DEFINER` functions in that schema only. No role has any table privilege.
- Every function sets `search_path = ''`. Execute is revoked from `PUBLIC`, `anon`, and `authenticated`.
- No function schema is added to the Data API.
- Migration 003 moves the full reader export out of `brief_send` into `brief_sheet`, so the send login can only obtain one address at a time through `claim` during a live send.

## Consequences

- The whole access boundary is readable in `db/002_roles_and_functions.sql` and `db/003_sheet_role.sql`.
- A leaked credential is limited to what that component's functions allow.
- Every new query needs a new function and a migration.
- Five logins to provision and rotate by hand.
