// BUILD.md section 11, tests 1 to 5, plus the rejoin rule and the all sections off rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleSignup, handlePrefs, handleUnsubscribe, resetRateLimit, allow } from '../web/lib/handlers.mjs';
import { freshDb, as } from './helpers.mjs';

const signup = (db, body, ip = '10.0.0.1') => handleSignup({ method: 'POST', body, ip, wantsJson: true }, db);
const all = { ai_tech: true, business: true, world_us: true, nyc: true };
const rows = async (pg) => (await pg.query('select email, first_name, ai_tech, business, world_us, nyc, status, token, resubscribe_requested_at r from public.subscribers order by created_at')).rows;

test('signup: one pending reader, no duplicates, nothing changes for an existing reader', async () => {
  resetRateLimit();
  const pg = await freshDb();
  const db = as(pg, 'brief_web');

  let r = await signup(db, { email: '  Dana@Example.COM ', first_name: 'Dana', ai_tech: true, nyc: true });
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(r.body), { ok: true });
  let s = await rows(pg);
  assert.equal(s.length, 1);
  assert.deepEqual({ ...s[0], token: null }, { email: 'dana@example.com', first_name: 'Dana', ai_tech: true, business: false, world_us: false, nyc: true, status: 'pending', token: null, r: null });

  // Same address in another mix of upper and lower case, with other choices: same answer, no change.
  r = await signup(db, { email: 'DANA@example.com', first_name: 'Mallory', ...all });
  assert.deepEqual(JSON.parse(r.body), { ok: true });
  assert.deepEqual(await rows(pg), s);

  // Same for an active reader.
  await pg.exec("update public.subscribers set status = 'active'");
  s = await rows(pg);
  r = await signup(db, { email: 'dana@example.com', business: true });
  assert.deepEqual(JSON.parse(r.body), { ok: true });
  assert.deepEqual(await rows(pg), s);
});

test('signup: invalid input and the trap field', async () => {
  resetRateLimit();
  const pg = await freshDb();
  const db = as(pg, 'brief_web');
  const code = async (body) => JSON.parse((await signup(db, body)).body).code;

  for (const email of ['', 'nope', 'a@b', 'a b@example.com', 'a@@example.com', 'a@example.com\nbcc: x@y.com', 'a@example.com, b@example.com', '<a@example.com>']) {
    assert.equal(await code({ email, ...all }), 'bad_email', email);
  }
  for (const first_name of ['=HYPERLINK("x")', '<b>Bob</b>', '+1', '@cmd', 'Bob\nSmith', 'x'.repeat(61)]) {
    assert.equal(await code({ email: 'ok@example.com', first_name, ...all }), 'bad_name', first_name);
  }
  assert.equal(await code({ email: 'ok@example.com' }), 'no_sections');
  assert.equal((await rows(pg)).length, 0);

  // A filled trap gets the same success answer and saves nothing.
  const r = await signup(db, { email: 'bot@example.com', website: 'http://spam', ...all });
  assert.deepEqual(JSON.parse(r.body), { ok: true });
  assert.equal((await rows(pg)).length, 0);

  // Real names with accents, apostrophes and hyphens are fine.
  for (const [i, n] of ["Zoë", "O'Brien", 'Mary-Jane', 'José María', 'محمد'].entries()) {
    assert.equal(await code({ email: `n${i}@example.com`, first_name: n, ...all }), undefined, n);
  }
  assert.equal((await rows(pg)).length, 5);
});

test('signup: rate limit per address and the global cap', async () => {
  resetRateLimit();
  const pg = await freshDb();
  const db = as(pg, 'brief_web');
  for (let i = 0; i < 5; i++) assert.equal((await signup(db, { email: `r${i}@example.com`, ...all }, '10.9.9.9')).status, 200);
  assert.equal((await signup(db, { email: 'r5@example.com', ...all }, '10.9.9.9')).status, 429);
  assert.equal(allow('10.9.9.9', Date.now() + 11 * 60 * 1000), true, 'the window passes');
  // Global cap inside the database: 30 new signups an hour, whatever address they come from.
  for (let i = 0; i < 25; i++) await signup(db, { email: `g${i}@example.com`, ...all }, `10.1.0.${i}`);
  assert.equal((await rows(pg)).length, 30);
  assert.equal((await signup(db, { email: 'late@example.com', ...all }, '10.2.0.1')).status, 429);
  assert.equal((await rows(pg)).length, 30);
});

test('token pages: a wrong token reveals nothing', async () => {
  const pg = await freshDb();
  const db = as(pg, 'brief_web');
  await signup(db, { email: 'dana@example.com', first_name: 'Dana', ...all }, '10.3.0.1');
  const wrong = ['', 'abc', 'f'.repeat(64), "' or 1=1 --", 'F'.repeat(64)];
  const seen = new Set();
  for (const t of wrong) {
    for (const [h, m] of [[handlePrefs, 'GET'], [handlePrefs, 'POST'], [handleUnsubscribe, 'GET'], [handleUnsubscribe, 'POST']]) {
      const r = await h({ method: m, query: { t }, body: { ai_tech: '1' } }, db);
      assert.equal(r.status, 200);
      assert.match(r.body, /This link is not valid/);
      assert.equal(r.body.includes('dana'), false);
      seen.add(r.body);
    }
  }
  assert.equal(seen.size, 1, 'every wrong token gets the identical page');
  assert.equal((await rows(pg))[0].status, 'pending');
});

test('change sections, all off, and unsubscribe', async () => {
  const pg = await freshDb();
  const db = as(pg, 'brief_web');
  await signup(db, { email: 'dana@example.com', first_name: 'Dana', ...all }, '10.4.0.1');
  await pg.exec("update public.subscribers set status = 'active'");
  const t = (await rows(pg))[0].token;

  let r = await handlePrefs({ method: 'GET', query: { t } }, db);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.equal(r.headers['referrer-policy'], 'no-referrer');
  assert.equal((r.body.match(/ checked/g) || []).length, 4);
  assert.equal(/<title>[^<]*[0-9a-f]{64}/.test(r.body), false, 'the token is never in the page title');
  assert.equal(r.body.includes('dana@example.com'), false, 'the page never shows the address');

  r = await handlePrefs({ method: 'POST', query: {}, body: { t, nyc: '1', business: 'on' } }, db);
  assert.match(r.body, /Saved/);
  let s = (await rows(pg))[0];
  assert.deepEqual([s.ai_tech, s.business, s.world_us, s.nyc, s.status], [false, true, false, true, 'active']);

  // All four off: asks first, changes nothing.
  r = await handlePrefs({ method: 'POST', query: {}, body: { t } }, db);
  assert.match(r.body, /Yes, unsubscribe me/);
  s = (await rows(pg))[0];
  assert.deepEqual([s.business, s.nyc, s.status], [true, true, 'active']);

  // Opening the unsubscribe link alone changes nothing, however many times a scanner opens it.
  for (let i = 0; i < 3; i++) {
    r = await handleUnsubscribe({ method: 'GET', query: { t } }, db);
    assert.match(r.body, /<button type="submit" class="primary">Unsubscribe<\/button>/);
  }
  assert.equal((await rows(pg))[0].status, 'active');

  // Pressing the button (or a mail app's one click POST, token in the address) unsubscribes at once.
  r = await handleUnsubscribe({ method: 'POST', query: { t }, body: { 'List-Unsubscribe': 'One-Click' } }, db);
  assert.match(r.body, /You are unsubscribed/);
  assert.equal((await rows(pg))[0].status, 'unsubscribed');
  r = await handleUnsubscribe({ method: 'POST', query: { t }, body: {} }, db);
  assert.match(r.body, /You are unsubscribed/, 'safe to repeat');

  // The old link can no longer change anything.
  r = await handlePrefs({ method: 'POST', query: {}, body: { t, ...all } }, db);
  assert.match(r.body, /You are unsubscribed/);
  assert.equal((await rows(pg))[0].status, 'unsubscribed');
});

test('an unsubscribed address typed into the form becomes a flagged rejoin request', async () => {
  resetRateLimit();
  const pg = await freshDb();
  const db = as(pg, 'brief_web');
  await signup(db, { email: 'dana@example.com', first_name: 'Dana', ...all });
  await pg.exec("update public.subscribers set status = 'active'");
  const before = (await rows(pg))[0];
  await handleUnsubscribe({ method: 'POST', query: { t: before.token }, body: {} }, db);

  const r = await signup(db, { email: 'dana@example.com', first_name: 'Dana', nyc: true });
  assert.deepEqual(JSON.parse(r.body), { ok: true }, 'same answer as any other signup');
  const after = (await rows(pg))[0];
  assert.equal(after.status, 'pending', 'never straight back to active');
  assert.notEqual(after.r, null, 'flagged so the owner confirms with the person first');
  assert.notEqual(after.token, before.token, 'old links stop working');
  assert.deepEqual([after.ai_tech, after.nyc], [false, true]);

  // Nobody, not even the owner by mistake, can flip unsubscribed straight to active.
  await handleUnsubscribe({ method: 'POST', query: { t: after.token }, body: {} }, db);
  await assert.rejects(pg.exec("update public.subscribers set status = 'active'"), /cannot be activated directly/);

  // The website role cannot read the list or approve anyone.
  await assert.rejects(db.query('select * from public.subscribers'));
  await assert.rejects(db.query("update public.subscribers set status = 'active'"));
  await assert.rejects(db.query('select * from brief_send.sheet_export()'));
});
