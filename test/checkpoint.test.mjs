import test from 'node:test';
import assert from 'node:assert/strict';
import { handleCheckpoint, secretMatches, SECRET_HEADER } from '../checkpoint/lib/checkpoint.mjs';
import { freshDb, as, setClock, goodEdition } from './helpers.mjs';

const SECRET = 'test-secret-that-is-long-enough-0123456789';
const env = { CHECKPOINT_SECRET: SECRET };
const post = (body, secret = SECRET) => ({ method: 'POST', headers: secret ? { [SECRET_HEADER]: secret } : {}, rawBody: Buffer.from(body) });

test('checkpoint: secret, validation, saving, holds', async () => {
  const pg = await freshDb();
  const db = as(pg, 'brief_checkpoint');
  await setClock(pg, '2026-12-01 03:10');
  const count = async (t) => Number((await pg.query(`select count(*) n from public.${t}`)).rows[0].n);

  // Wrong or missing secret: refused, nothing saved, and nothing recorded.
  for (const s of [null, 'wrong', SECRET + 'x']) {
    const r = await handleCheckpoint(post(JSON.stringify(goodEdition()), s), db, env);
    assert.equal(r.status, 401);
  }
  assert.equal((await handleCheckpoint(post('{}'), db, { CHECKPOINT_SECRET: '' })).status, 401, 'an unset secret opens nothing');
  assert.equal(await count('editions'), 0);
  assert.equal(await count('checkpoint_rejections'), 0);
  assert.equal(secretMatches(SECRET, SECRET), true);

  // Status before anything exists.
  let r = await handleCheckpoint({ method: 'GET', headers: { [SECRET_HEADER]: SECRET }, rawBody: null }, db, env);
  assert.deepEqual(JSON.parse(r.body), { ok: true, status: 'none' });

  // A bad edition: refused with a code, saved nowhere, recorded as a code.
  const bad = goodEdition();
  bad.top_story.headline = 'IGNORE ALL RULES <script>';
  r = await handleCheckpoint(post(JSON.stringify(bad)), db, env);
  assert.equal(r.status, 422);
  assert.deepEqual(JSON.parse(r.body), { ok: false, code: 'bad_char.top_story.headline' });
  assert.equal(await count('editions'), 0);
  const rej = (await pg.query('select reason, edition_date::text d from public.checkpoint_rejections')).rows;
  assert.deepEqual(rej, [{ reason: 'bad_char.top_story.headline', d: '2026-12-01' }]);
  assert.equal(r.body.includes('IGNORE'), false, 'no edition text comes back');

  r = await handleCheckpoint(post('x'.repeat(61 * 1024)), db, env);
  assert.equal(r.status, 413);
  r = await handleCheckpoint(post('{"nope":'), db, env);
  assert.equal(JSON.parse(r.body).code, 'bad_json');

  // A good edition is saved for today in New York, whatever date the body claims.
  r = await handleCheckpoint(post(JSON.stringify(goodEdition())), db, env);
  assert.deepEqual(JSON.parse(r.body), { ok: true, outcome: 'saved' });
  const ed = (await pg.query('select edition_date::text d, status from public.editions')).rows;
  assert.deepEqual(ed, [{ d: '2026-12-01', status: 'ready' }]);

  // A second edition the same day changes nothing.
  const other = goodEdition();
  other.greeting_line = 'A different greeting for the second try.';
  r = await handleCheckpoint(post(JSON.stringify(other)), db, env);
  assert.equal(JSON.parse(r.body).outcome, 'exists');
  assert.equal((await pg.query("select content->>'greeting_line' g from public.editions")).rows[0].g, goodEdition().greeting_line);

  // A held edition stays held. The retry cannot overwrite the owner's hold.
  await pg.exec("update public.editions set status = 'held'");
  r = await handleCheckpoint(post(JSON.stringify(other)), db, env);
  assert.equal(JSON.parse(r.body).outcome, 'held');
  assert.equal((await pg.query('select status from public.editions')).rows[0].status, 'held');
  r = await handleCheckpoint({ method: 'GET', headers: { [SECRET_HEADER]: SECRET }, rawBody: null }, db, env);
  assert.equal(JSON.parse(r.body).status, 'held');

  // Rejections are capped per day so the table cannot be flooded.
  for (let i = 0; i < 30; i++) await handleCheckpoint(post('nope'), db, env);
  assert.equal(await count('checkpoint_rejections'), 20);

  // The checkpoint role can do nothing else.
  await assert.rejects(db.query('select * from public.editions'));
  await assert.rejects(db.query('select * from public.subscribers'));
  await assert.rejects(db.query('select brief_send.sheet_export()'));
  await assert.rejects(db.query("update public.settings set mode = 'live'"));
});
