# ADR 0004: Human gates before any send

**Status:** Accepted, 2026-11-25

## Context

Content is written by an AI model. Readers are coworkers the operator sees every day. A wrong email, a double email, or an email to someone who never asked is a personal cost, not a metric. There is one operator.

## Decision

- Every signup is saved as `pending`. The operator approves each reader by hand. No confirmation email in this release.
- The system has three modes: `dry_run`, `test`, `live`. A fresh database is `dry_run` with sending paused. Only the operator changes mode or pause.
- The database refuses `test` without a test address and `live` without a publisher name and postal address.
- The operator can hold an edition. A held edition is never sent and never replaced that day.
- `max_live_recipients` caps a morning. A list larger than the cap sends to nobody.
- Mode, pause, hold, the send window, and the reader's status are checked again inside the database for every reader at the moment of claim.

## Consequences

- Nothing reaches a reader unless a person has taken several deliberate steps.
- Approval does not scale. If the list opens beyond people the operator knows, a confirmation email replaces manual approval.
- A forgotten switch fails closed: no mail, plus a watchdog alert.
