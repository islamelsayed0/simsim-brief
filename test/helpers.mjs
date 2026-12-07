// A real Postgres, in memory, for the tests. It loads the same two migration files that go
// to Supabase, after creating the two roles Supabase already has.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export async function freshDb() {
  const pg = new PGlite();
  await pg.exec('create role anon nologin; create role authenticated nologin;');
  await pg.exec(readFileSync(join(root, 'db/001_init.sql'), 'utf8'));
  await pg.exec(readFileSync(join(root, 'db/002_roles_and_functions.sql'), 'utf8'));
  await pg.exec(readFileSync(join(root, 'db/003_sheet_role.sql'), 'utf8'));
  return pg;
}

// A client that runs every statement as one component role, the way production does.
export function as(pg, role) {
  return {
    async query(text, params) {
      await pg.exec(`set role ${role}`);
      try {
        return await pg.query(text, params);
      } finally {
        await pg.exec('reset role');
      }
    },
  };
}

// Moves the database clock. Give a New York wall clock time such as '2026-12-01 05:00'.
export async function setClock(pg, nyLocal) {
  await pg.exec(`create or replace function brief_internal.clock() returns timestamptz
    language sql stable set search_path = '' as $$ select timestamp '${nyLocal}' at time zone 'America/New_York' $$;`);
}

export function goodEdition() {
  const story = (n) => ({
    headline: `Headline number ${n} for the test`,
    body: `First sentence of story ${n}. Second sentence says why it matters.`,
    source_name: 'Example News',
    source_url: `https://www.example.com/story/${n}`,
  });
  return {
    greeting_line: 'Three things to know today, and none of them are real.',
    top_story: {
      section: 'business',
      headline: 'The top story of the test day',
      body: 'Something happened. It was big. People noticed.',
      why_it_matters: 'It shows the system works.',
      source_name: 'Example Wire',
      source_url: 'https://www.example.org/top',
    },
    sections: {
      ai_tech: { glance: 'Tech had a day.', stories: [story(1), story(2)] },
      business: { glance: 'Markets moved.', stories: [story(3), story(4)] },
      world_us: { glance: 'The world turned.', stories: [story(5), story(6)] },
      nyc: { glance: 'The city was busy.', stories: [story(7), story(8)] },
    },
  };
}
