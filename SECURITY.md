# Security policy

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Report it privately through GitHub: open the **Security** tab of this repository and choose **Report a vulnerability**. This creates a private security advisory that only the maintainer can see.

Include what you found, how to reproduce it, and what you think the impact is. You will get an acknowledgement within a few days. This is a one person project, so a fix may take longer than that.

## Scope

In scope:

- The code in this repository: `web/`, `checkpoint/`, `writer/`, `send/`, `shared/`, `db/`, `scripts/`.
- The live waitlist at https://simsimbrief.vercel.app, limited to issues you can show without harming readers or the service.

Out of scope:

- Load testing, denial of service, or automated scanning that sends high volumes of requests.
- Signing up addresses you do not own, or trying to read other readers' data.
- Social engineering, physical attacks, and issues in Vercel, Supabase, or Google themselves.
- Missing headers or best practice notes with no demonstrated impact.

## Supported versions

Only the latest commit on `main` is supported.

## Secrets

If you find a secret committed to this repository, report it the same way. It will be rotated first and removed from history second.
