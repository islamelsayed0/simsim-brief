# Changelog

All notable changes to this project are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] 2026-12-07

### Added

- Waitlist, change sections, and unsubscribe pages on Vercel with a strict CSP.
- Checkpoint function that validates and stores each edition.
- Writer harness and `WRITER_PROMPT.md`.
- Send daemon for a root owned LaunchDaemon, with dry run, test, and live paths.
- Database migrations 001 to 003: tables, one role and one function schema per component, and a separate role for the full reader export.
- Pinned Supabase root CA for every database connection.
- `web/set-web-db.mjs`, which sets a random web role password and stores only its SCRAM verifier in Supabase.
- Tests on an in memory Postgres (PGlite).
- Documentation: report, architecture, security model, and decision records.
- CI, CodeQL, secret scanning, and Dependabot configuration.

### Status at release

- Waitlist live with manual approval. Editions in dry run and test mode. No reader has been sent an email.
