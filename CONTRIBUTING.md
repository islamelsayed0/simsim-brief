# Contributing

This is a small personal project. Issues and pull requests are welcome, but please keep them focused.

## Before you open a pull request

1. Run the tests. They must pass.

   ```sh
   npm ci
   npm --prefix web ci
   npm --prefix checkpoint ci
   npm --prefix send ci
   npm test
   ```

2. If you changed anything in `shared/`, run `npm run sync` so every copy matches.
3. Run `scripts/scan-secrets.sh`. It must report no hits.
4. Never commit a secret, a connection string, a project ref, a real email address, or reader data. Use the `.env.example` files for names only.
5. Do not weaken a safety check to make a test pass.

## Database changes

Add a new numbered file in `db/`. Never edit an applied migration. A new function goes in the schema of the one role that needs it, with `security definer` and `set search_path = ''`, and execute granted to that role only.

## Writing style

Short plain sentences. No marketing words.
