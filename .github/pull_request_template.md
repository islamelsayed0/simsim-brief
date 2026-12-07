## What this changes

## Why

## Checks

- [ ] `npm test` passes
- [ ] `scripts/scan-secrets.sh` reports no hits
- [ ] `npm run sync` was run if anything in `shared/` changed
- [ ] No secret, connection string, project ref, real address, or reader data is included
- [ ] No safety check was weakened
- [ ] Any new database function lives in one role's schema, is `security definer`, and sets an empty `search_path`
