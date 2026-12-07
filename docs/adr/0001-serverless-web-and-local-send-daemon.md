# ADR 0001: Serverless web, local send daemon

**Status:** Accepted, 2026-11-25

## Context

The public pages must be reachable from anywhere at any hour and cost nothing. Sending runs once a morning, needs a long lived Gmail OAuth refresh token, and must never be triggerable from the internet. The only always on machine available is a home Mac that also runs AI agents as the normal user.

## Decision

- Host `web/` and `checkpoint/` as Vercel serverless functions on Node 22, each in its own project with only its own secrets.
- Run `send/` as a root owned LaunchDaemon on the home Mac. launchd owns the schedule. There is no inbound port. The code, a private hash checked Node runtime, and a mode 600 secrets file all live under a root owned path.

## Consequences

- The send path has no internet facing surface and is out of reach of agents running as the normal user.
- The send path depends on one machine. A power cut or a sleeping Mac means no mail that morning. Mitigated by timer retries until 10:45, a database enforced send window that closes at 11:00, and an outside watchdog. Not mitigated by failover.
- Installing or updating the daemon is a manual `sudo` step by the operator.
