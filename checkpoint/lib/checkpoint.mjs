// The checkpoint: the only way an edition enters the database.
// Pure logic here, so the same code runs on Vercel and in the tests.
import { createHash, timingSafeEqual } from 'node:crypto';
import { validateRawEdition, MAX_BODY_BYTES } from './edition.mjs';

export const SECRET_HEADER = 'x-brief-checkpoint-secret';

const json = (status, body) => ({
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});

// Constant time comparison. Hashing first makes the two inputs the same length.
export function secretMatches(given, expected) {
  if (typeof given !== 'string' || typeof expected !== 'string' || expected.length < 32) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

// request: { method, path, headers (lower case names), rawBody (Buffer or null) }
// db: { query(text, params) } connected as the brief_checkpoint role.
export async function handleCheckpoint(request, db, env) {
  // A wrong or missing secret gets one flat answer and is never recorded anywhere.
  if (!secretMatches(request.headers[SECRET_HEADER], env.CHECKPOINT_SECRET)) {
    return json(401, { ok: false, code: 'unauthorized' });
  }

  if (request.method === 'GET') {
    const r = await db.query('select brief_checkpoint.edition_status() as status');
    return json(200, { ok: true, status: r.rows[0].status });
  }
  if (request.method !== 'POST') return json(405, { ok: false, code: 'bad_method' });

  const raw = request.rawBody;
  if (!raw || raw.length > MAX_BODY_BYTES) {
    await reject(db, raw ? 'too_large' : 'bad_json');
    return json(raw ? 413 : 400, { ok: false, code: raw ? 'too_large' : 'bad_json' });
  }

  const result = validateRawEdition(raw);
  if (!result.ok) {
    await reject(db, result.code);
    return json(422, { ok: false, code: result.code });
  }

  // The date is set inside the database, in New York time. Nothing in the body can choose it.
  const saved = await db.query('select brief_checkpoint.save_edition($1::jsonb) as outcome', [
    JSON.stringify(result.edition),
  ]);
  return json(200, { ok: true, outcome: saved.rows[0].outcome });
}

async function reject(db, code) {
  try {
    await db.query('select brief_checkpoint.record_rejection($1)', [code]);
  } catch {
    // Recording is best effort. The refusal itself still stands.
  }
}
