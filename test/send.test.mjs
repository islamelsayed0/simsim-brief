// BUILD.md section 11, tests 6 to 12, plus the rules added after the review.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runSend } from '../send/lib/run.mjs';
import { renderEmail, pickContent } from '../send/lib/render.mjs';
import { buildMime, isMailbox, sendRaw } from '../send/lib/gmail.mjs';
import { safeCell, toRows } from '../send/lib/sheet.mjs';
import { validateEdition } from '../shared/edition.mjs';
import { freshDb, as, setClock, goodEdition } from './helpers.mjs';

const OWNER = 'owner.test@example.com';

// A database at 5:00 AM New York with today's edition saved and a mixed list of readers.
async function world({ time = '2026-12-01 05:00', readers = 4 } = {}) {
  const pg = await freshDb();
  await setClock(pg, time);
  await as(pg, 'brief_checkpoint').query('select brief_checkpoint.save_edition($1::jsonb)', [JSON.stringify(goodEdition())]);
  for (let i = 1; i <= readers; i++) {
    await pg.query("insert into public.subscribers (email, first_name, created_at) values ($1, $2, now() + ($3 || ' seconds')::interval)", [`reader${i}@example.com`, `Reader${i}`, String(i)]);
  }
  await pg.exec("update public.subscribers set status = 'active'");
  await pg.exec("insert into public.subscribers (email) values ('pending@example.com')");
  await pg.exec("insert into public.subscribers (email, status, unsubscribed_at) values ('gone@example.com', 'unsubscribed', now())");
  await pg.query("update public.settings set publisher_name = 'Test Publisher', postal_address = 'PO Box 1, New York, NY 10001', test_recipient = $1", [OWNER]);
  const sent = [];
  const logs = [];
  const script = new Map(); // address -> list of results to return, in order
  const mailer = async (m) => {
    const next = script.get(m.to)?.shift();
    if (next instanceof Error) throw next;
    const result = next || { kind: 'sent' };
    if (result.kind === 'sent') sent.push(m);
    return result;
  };
  const deps = { db: as(pg, 'brief_send'), mailer, sleep: async () => {}, siteUrl: 'https://brief.example.com', systemZone: 'America/New_York', log: (l) => logs.push(l) };
  const set = (sql) => pg.exec(`update public.settings set ${sql}`);
  const sends = async () => (await pg.query('select s.email, x.status, x.error, x.attempts from public.sends x join public.subscribers s on s.id = x.subscriber_id order by s.created_at')).rows;
  const edition = async () => (await pg.query('select status from public.editions')).rows[0].status;
  const runs = async () => (await pg.query('select mode, outcome, expected, sent, failed, skipped, unknown from public.send_runs order by id')).rows;
  return { pg, deps, sent, logs, script, set, sends, edition, runs };
}
const to = (w) => w.sent.map((m) => m.to).sort();
const four = ['reader1@example.com', 'reader2@example.com', 'reader3@example.com', 'reader4@example.com'];

test('a fresh database sends nothing, and so does the pause switch in every mode', async () => {
  const w = await world();
  let r = await runSend(w.deps);
  assert.equal(r.outcome, 'paused');
  for (const mode of ['test', 'live']) {
    await w.set(`mode = '${mode}'`);
    r = await runSend(w.deps);
    assert.equal(r.outcome, 'paused');
  }
  assert.equal(w.sent.length, 0);
  assert.deepEqual(await w.sends(), []);
});

test('dry run builds every email and sends none', async () => {
  const w = await world();
  await w.set('sending_paused = false');
  const r = await runSend(w.deps);
  assert.equal(r.outcome, 'dry_run_ok');
  assert.equal(r.would_send, 4);
  assert.equal(w.sent.length, 0);
  assert.deepEqual(await w.sends(), [], 'a dry run claims nobody, so it cannot block a later live run');
  assert.equal(await w.edition(), 'ready');
  assert.equal(JSON.stringify(r).includes('Headline'), false, 'the report holds no edition text');
  assert.equal(w.logs.join('\n').includes('Headline'), false, 'the log holds no edition text');
  assert.equal(w.logs.join('\n').includes('@'), false, 'the log holds no address');
  assert.match(r.preview.html, /Good morning\./);
});

test('test mode: only the test address gets mail, whatever the list holds', async () => {
  const w = await world();
  await w.set("mode = 'test', sending_paused = false");
  let r = await runSend(w.deps);
  assert.equal(r.outcome, 'test_ok');
  assert.deepEqual(to(w), [OWNER]);
  assert.match(w.sent[0].subject, /^\[TEST\] Your Simsim Brief for Tuesday, December 1$/);
  assert.deepEqual(await w.sends(), [], 'no reader is claimed in test mode');
  assert.equal(await w.edition(), 'ready', 'a test never marks the edition sent');
  r = await runSend(w.deps);
  assert.equal(r.outcome, 'test_already_sent');
  assert.equal(w.sent.length, 1, 'one test email per edition');
  // Daytime tests work: no morning cutoff in test mode.
  const w2 = await world({ time: '2026-12-01 15:30' });
  await w2.set("mode = 'test', sending_paused = false");
  assert.equal((await runSend(w2.deps)).outcome, 'test_ok');
  // The database refuses test mode without a test address.
  await assert.rejects(w2.pg.exec('update public.settings set test_recipient = null'), /settings_test_needs_recipient/);
});

test('live: each active reader gets exactly one email, and a second run sends nothing more', async () => {
  const w = await world();
  await w.set("mode = 'live', sending_paused = false");
  let r = await runSend(w.deps);
  assert.equal(r.outcome, 'ok');
  assert.deepEqual([r.sent, r.failed, r.unknown], [4, 0, 0]);
  assert.deepEqual(to(w), four, 'pending and unsubscribed readers get nothing');
  assert.equal(await w.edition(), 'sent');
  for (const m of w.sent) {
    const token = /prefs\?t=([0-9a-f]{64})/.exec(m.html)[1];
    assert.equal(m.unsubscribeUrl, `https://brief.example.com/unsubscribe?t=${token}`);
    assert.equal((await w.pg.query('select email from public.subscribers where token = $1', [token])).rows[0].email, m.to, 'each reader gets their own links');
    assert.equal(four.filter((a) => m.html.includes(a) || m.text.includes(a)).length, 0, 'no address appears in any email body');
  }
  r = await runSend(w.deps);
  assert.equal(r.outcome, 'already_sent');
  assert.equal(w.sent.length, 4);
  assert.deepEqual((await w.runs()).map((x) => [x.mode, x.outcome, x.expected, x.sent]), [['live', 'ok', 4, 4]]);
  assert.equal(w.logs.join('\n').includes('@'), false, 'the log holds no address');
});

test('killed in the middle: nobody gets a second email, and the unsure one is never resent', async () => {
  const w = await world();
  await w.set("mode = 'live', sending_paused = false");
  // The process dies while reader2's email is in flight: claimed, outcome never recorded.
  let count = 0;
  const real = w.deps.mailer;
  w.deps.mailer = async (m) => { if (++count === 2) { const e = new Error('killed'); e.fatal = true; throw e; } return real(m); };
  const realQuery = w.deps.db.query;
  // Simulate the kill: after the second claim, every later database call fails too.
  w.deps.db = { query: async (t, p) => { if (count >= 2 && !/claim\(/.test(t)) throw new Error('process gone'); return realQuery(t, p); } };
  await assert.rejects(runSend(w.deps));
  assert.deepEqual(to(w), ['reader1@example.com']);
  assert.deepEqual((await w.sends()).map((s) => s.status), ['sent', 'sending']);

  // The Mac comes back and the script runs again.
  w.deps.mailer = real;
  w.deps.db = { query: realQuery };
  const r = await runSend(w.deps);
  assert.deepEqual(to(w), ['reader1@example.com', 'reader3@example.com', 'reader4@example.com']);
  assert.equal(r.outcome, 'partial');
  assert.equal(r.unknown, 1, 'the unsure send is listed for the owner');
  assert.deepEqual((await w.sends()).map((s) => s.status), ['sent', 'sending', 'sent', 'sent']);
  await runSend(w.deps);
  assert.equal(w.sent.length, 3, 'a third run still sends nothing more');
});

test('a timeout stays unsure and is never retried; only proven non deliveries get one retry', async () => {
  // Twenty four readers, so four bad sends at the end stay under the stop threshold.
  const w = await world({ readers: 24 });
  await w.set("mode = 'live', sending_paused = false");
  w.script.set('reader21@example.com', [{ kind: 'unknown' }]);
  w.script.set('reader22@example.com', [{ kind: 'retryable', code: 'rate_limited' }, { kind: 'sent' }]);
  w.script.set('reader23@example.com', [{ kind: 'failed', code: 'gmail_400' }]);
  w.script.set('reader24@example.com', [{ kind: 'retryable', code: 'connect_failed' }, { kind: 'retryable', code: 'connect_failed' }]);
  const r = await runSend(w.deps);
  assert.deepEqual((await w.sends()).slice(20), [
    { email: 'reader21@example.com', status: 'sending', error: null, attempts: 1 },
    { email: 'reader22@example.com', status: 'sent', error: null, attempts: 2 },
    { email: 'reader23@example.com', status: 'failed', error: 'gmail_400', attempts: 1 },
    { email: 'reader24@example.com', status: 'failed', error: 'connect_failed', attempts: 2 },
  ]);
  assert.equal(w.sent.length, 21);
  assert.equal(w.sent.filter((m) => m.to === 'reader22@example.com').length, 1);
  assert.deepEqual([r.outcome, r.sent, r.failed, r.unknown], ['partial', 21, 2, 1]);
  assert.equal(await w.edition(), 'sent', 'every reader has a row, so the day is closed');
  await runSend(w.deps);
  assert.equal(w.sent.length, 21, 'a rerun retries nothing');

  // sendRaw sorts real outcomes the same way.
  const fake = (impl) => sendRaw('tok', 'raw', impl);
  assert.deepEqual(await fake(async () => ({ status: 200 })), { kind: 'sent' });
  assert.deepEqual(await fake(async () => ({ status: 429 })), { kind: 'retryable', code: 'rate_limited' });
  assert.deepEqual(await fake(async () => ({ status: 403 })), { kind: 'failed', code: 'gmail_403' });
  assert.deepEqual(await fake(async () => ({ status: 503 })), { kind: 'unknown' });
  assert.deepEqual(await fake(async () => { throw Object.assign(new Error('x'), { cause: { code: 'ENOTFOUND' } }); }), { kind: 'retryable', code: 'connect_failed' });
  assert.deepEqual(await fake(async () => { throw Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' }); }), { kind: 'unknown' });
  assert.deepEqual(await fake(async () => { throw Object.assign(new Error('x'), { cause: { code: 'ECONNRESET' } }); }), { kind: 'unknown' });
});

test('the run stops when failures pile up, and a few failures in a healthy run do not stop it', async () => {
  const w = await world({ readers: 10 });
  await w.set("mode = 'live', sending_paused = false");
  for (const i of [2, 3, 4]) w.script.set(`reader${i}@example.com`, [{ kind: 'failed', code: 'gmail_400' }]);
  const r = await runSend(w.deps);
  assert.equal(r.outcome, 'too_many_failures');
  assert.deepEqual(to(w), ['reader1@example.com'], 'stopped at the third failure');
  assert.equal(await w.edition(), 'ready');

  const ok = await world({ readers: 10 });
  await ok.set("mode = 'live', sending_paused = false");
  ok.script.set('reader5@example.com', [{ kind: 'failed', code: 'gmail_400' }]);
  const r2 = await runSend(ok.deps);
  assert.equal(r2.outcome, 'partial');
  assert.equal(ok.sent.length, 9);
});

test('pausing, holding or leaving live in the middle of a run stops the rest', async () => {
  for (const change of ['sending_paused = true', "mode = 'dry_run'"]) {
    const w = await world();
    await w.set("mode = 'live', sending_paused = false");
    const real = w.deps.mailer;
    w.deps.mailer = async (m) => { const r = await real(m); if (w.sent.length === 2) await w.set(change); return r; };
    const r = await runSend(w.deps);
    assert.equal(r.outcome, 'stopped_midrun', change);
    assert.equal(w.sent.length, 2, change);
    assert.equal(await w.edition(), 'ready');
  }
  const w = await world();
  await w.set("mode = 'live', sending_paused = false");
  const real = w.deps.mailer;
  w.deps.mailer = async (m) => { const r = await real(m); if (w.sent.length === 1) await w.pg.exec("update public.editions set status = 'held'"); return r; };
  assert.equal((await runSend(w.deps)).outcome, 'stopped_midrun');
  assert.equal(w.sent.length, 1);
  assert.equal((await runSend(w.deps)).outcome, 'held');
});

test('a reader who unsubscribes during the run is skipped', async () => {
  const w = await world();
  await w.set("mode = 'live', sending_paused = false");
  const real = w.deps.mailer;
  w.deps.mailer = async (m) => { const r = await real(m); if (w.sent.length === 1) await w.pg.exec("update public.subscribers set status = 'unsubscribed' where email = 'reader3@example.com'"); return r; };
  const r = await runSend(w.deps);
  assert.equal(r.outcome, 'ok');
  assert.deepEqual(to(w), ['reader1@example.com', 'reader2@example.com', 'reader4@example.com']);
});

test('the clock: nothing before the window, nothing after 11:00, and no edition means no send', async () => {
  for (const [time, outcome] of [['2026-12-01 04:30', 'too_early'], ['2026-12-01 11:00', 'past_cutoff'], ['2026-12-01 23:00', 'past_cutoff']]) {
    const w = await world({ time });
    await w.set("mode = 'live', sending_paused = false");
    assert.equal((await runSend(w.deps)).outcome, outcome);
    assert.equal(w.sent.length, 0);
    // Even calling the claim directly gets no address outside the window.
    const id = (await w.pg.query("select id from public.subscribers where status = 'active' limit 1")).rows[0].id;
    assert.deepEqual((await w.deps.db.query('select * from brief_send.claim($1)', [id])).rows, []);
  }
  // A late start at 10:45 still sends.
  const late = await world({ time: '2026-12-01 10:45' });
  await late.set("mode = 'live', sending_paused = false");
  assert.equal((await runSend(late.deps)).outcome, 'ok');
  // Yesterday's edition is never sent today.
  const w = await world();
  await w.set("mode = 'live', sending_paused = false");
  await setClock(w.pg, '2026-12-02 05:00');
  assert.equal((await runSend(w.deps)).outcome, 'no_edition');
  assert.equal(w.sent.length, 0);
  // The Mac in the wrong time zone sends nothing.
  const z = await world();
  await z.set("mode = 'live', sending_paused = false");
  assert.equal((await runSend({ ...z.deps, systemZone: 'America/Los_Angeles' })).outcome, 'bad_timezone');
  assert.equal(z.sent.length, 0);
});

test('the ceiling: a list larger than the approved maximum sends to nobody', async () => {
  const w = await world({ readers: 6 });
  await w.set("mode = 'live', sending_paused = false, max_live_recipients = 5");
  assert.equal((await runSend(w.deps)).outcome, 'over_cap');
  assert.equal(w.sent.length, 0);
  assert.deepEqual(await w.sends(), []);
  // The database holds the same line on its own.
  await w.set('max_live_recipients = 2');
  const ids = (await w.pg.query("select id from public.subscribers where status = 'active' order by created_at")).rows;
  const got = [];
  for (const { id } of ids) got.push((await w.deps.db.query('select email from brief_send.claim($1)', [id])).rows.length);
  assert.deepEqual(got, [1, 1, 0, 0, 0, 0]);
});

test('live mode cannot be switched on while the publisher name or mailing address is missing', async () => {
  const w = await world();
  await w.pg.exec('update public.settings set postal_address = null');
  await assert.rejects(w.set("mode = 'live'"), /settings_live_needs_legal/);
});

test('an edition with markup can never reach an inbox as live markup', async () => {
  // Path 1: a bad edition that somehow got into the database is refused again on the way out.
  const w = await world();
  const bad = goodEdition();
  bad.top_story.headline = 'Big news <img src=x onerror=alert(1)>';
  await w.pg.exec('alter table public.editions disable trigger editions_guard');
  await w.pg.query('update public.editions set content = $1::jsonb', [JSON.stringify(bad)]);
  await w.set("mode = 'live', sending_paused = false");
  assert.equal((await runSend(w.deps)).outcome, 'edition_invalid');
  assert.equal(w.sent.length, 0);
  // Path 2: even if the validator were skipped, every piece of text is escaped when the email is built.
  const email = renderEmail(bad, { first_name: '<b>Eve</b>', prefs: { ai_tech: true, business: true, world_us: true, nyc: true }, links: { prefs: 'https://x.example/p', unsubscribe: 'https://x.example/u', legal: 'https://x.example/l' } }, { editionDate: '2026-12-01', publisherName: 'P & <Q>', postalAddress: 'A' });
  assert.equal(email.html.includes('<img src=x'), false);
  assert.equal(email.html.includes('<b>Eve</b>'), false);
  assert.match(email.html, /Big news &lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(email.html, /Good morning, &lt;b&gt;Eve&lt;\/b&gt;\./);
  assert.match(email.html, /P &amp; &lt;Q&gt;/);
});

test('each reader gets only their sections, with a top story from them', async () => {
  const e = validateEdition(goodEdition()).edition;
  const meta = { editionDate: '2026-12-01', publisherName: 'P', postalAddress: 'A' };
  const links = { prefs: 'https://x.example/p', unsubscribe: 'https://x.example/u', legal: 'https://x.example/l' };
  const off = { ai_tech: false, business: false, world_us: false, nyc: false };

  // One section only, and it is not the top story's section.
  const nyc = renderEmail(e, { first_name: 'Dana', prefs: { ...off, nyc: true }, links }, meta);
  assert.match(nyc.html, /Good morning, Dana\./);
  assert.match(nyc.text, /TOP STORY\nHeadline number 7 for the test/);
  assert.equal((nyc.text.match(/Headline number 7/g) || []).length, 1, 'the promoted story is not repeated');
  assert.match(nyc.text, /Headline number 8/);
  assert.equal(/Headline number [1-6] /.test(nyc.text), false, 'no other section appears');
  assert.equal(nyc.text.includes('The top story of the test day'), false);
  assert.equal(nyc.text.includes('Why it matters'), false);
  assert.match(nyc.text, /You get NYC local news\./);
  assert.equal(nyc.text.includes(e.greeting_line), false, 'the shared greeting may name stories this reader turned off');

  // The top story's own section: the real top story with its why it matters line.
  const biz = renderEmail(e, { first_name: null, prefs: { ...off, business: true, ai_tech: true }, links }, meta);
  assert.match(biz.html, /<h1[^>]*>Good morning\.<\/h1>/);
  assert.match(biz.text, /TOP STORY\nThe top story of the test day/);
  assert.match(biz.text, /Why it matters: It shows the system works\./);
  assert.match(biz.text, /You get AI and tech and Business and markets\./);
  assert.equal(/Headline number [5-8] /.test(biz.text), false);

  // All four: the writer's greeting is used, and the source host is shown beside the name.
  const all = renderEmail(e, { first_name: 'Sam', prefs: { ai_tech: true, business: true, world_us: true, nyc: true }, links }, meta);
  assert.equal(all.text.includes(e.greeting_line), true);
  assert.match(all.html, /Example Wire \(example\.org\)/);
  assert.equal(/https?:\/\/(?!www\.example\.(com|org)|x\.example)/.test(all.html), false, 'no outside address is fetched or linked except the sources');
  assert.equal(/<img[^>]+src="(?!cid:sun")/.test(all.html), false, 'the only image travels inside the email');

  // Nothing to send: no sections, or the reader's only section is empty today.
  assert.equal(pickContent(e, off), null);
  const thin = goodEdition();
  thin.sections.nyc = { glance: '', stories: [] };
  assert.equal(renderEmail(validateEdition(thin).edition, { first_name: null, prefs: { ...off, nyc: true }, links }, meta), null);
});

test('a reader whose only section is empty today is skipped, not failed', async () => {
  const pg = await freshDb();
  await setClock(pg, '2026-12-01 05:00');
  const thin = goodEdition();
  thin.sections.nyc = { glance: '', stories: [] };
  await as(pg, 'brief_checkpoint').query('select brief_checkpoint.save_edition($1::jsonb)', [JSON.stringify(thin)]);
  await pg.exec(`insert into public.subscribers (email, ai_tech, business, world_us) values ('nyc.only@example.com', false, false, false);
                 insert into public.subscribers (email) values ('everything@example.com');
                 update public.subscribers set status = 'active';
                 update public.settings set publisher_name = 'P', postal_address = 'A', mode = 'live', sending_paused = false;`);
  const sent = [];
  const r = await runSend({ db: as(pg, 'brief_send'), mailer: async (m) => { sent.push(m.to); return { kind: 'sent' }; }, sleep: async () => {}, siteUrl: 'https://b.example.com', systemZone: 'America/New_York', log: () => {} });
  assert.deepEqual(sent, ['everything@example.com']);
  assert.deepEqual([r.outcome, r.sent, r.skipped, r.failed], ['ok', 1, 1, 0]);
});

test('the raw message: one recipient, safe headers, the sun inside', () => {
  const m = { fromName: 'The Simsim Brief', fromAddress: 'sender@example.com', replyTo: 'owner@example.com', to: 'dana@example.com', subject: 'Your Simsim Brief for Tuesday, December 1', html: '<p>hi</p>', text: 'hi', unsubscribeUrl: 'https://b.example.com/unsubscribe?t=abc', sunPng: Buffer.from('png') };
  const raw = buildMime(m);
  assert.match(raw, /^From: "The Simsim Brief" <sender@example\.com>\r\nTo: <dana@example\.com>\r\nReply-To: <owner@example\.com>\r\n/);
  assert.match(raw, /List-Unsubscribe: <https:\/\/b\.example\.com\/unsubscribe\?t=abc>\r\nList-Unsubscribe-Post: List-Unsubscribe=One-Click/);
  assert.match(raw, /Content-ID: <sun>/);
  assert.equal((raw.match(/^(To|Cc|Bcc):/gim) || []).length, 1);
  for (const to of ['a@example.com\r\nBcc: x@evil.com', 'a@example.com, b@example.com', 'A@example.com', 'a@example.com ', '<a@example.com>', '']) {
    assert.equal(isMailbox(to), false);
    assert.throws(() => buildMime({ ...m, to }), /bad_address/);
  }
  assert.throws(() => buildMime({ ...m, subject: 'x\r\nBcc: x@evil.com' }), /bad_header/);
});

test('the sheet copy: no tokens, and nothing can run as a formula', () => {
  assert.equal(safeCell('=IMPORTXML("http://evil")'), '\'=IMPORTXML("http://evil")');
  for (const v of ['+1', '-1', '@x']) assert.equal(safeCell(v)[0], "'");
  assert.equal(safeCell(true), 'yes');
  assert.equal(safeCell(null), '');
  const rows = toRows([{ email: 'a@example.com', first_name: null, ai_tech: true, business: false, world_us: true, nyc: true, status: 'active', created_at: new Date(0), unsubscribed_at: null, rejoin_requested: false, token: 'f'.repeat(64) }]);
  assert.equal(rows[1].length, rows[0].length);
  assert.equal(JSON.stringify(rows).includes('ffff'), false);
});

test('the send role can reach its functions and nothing else', async () => {
  const w = await world();
  const db = w.deps.db;
  for (const sql of ['select * from public.subscribers', 'select * from public.editions', "update public.settings set mode = 'live'", 'update public.settings set sending_paused = false',
    "update public.subscribers set status = 'active'", 'delete from public.sends', "select brief_web.signup('a@example.com', null, true, true, true, true)",
    "select brief_checkpoint.save_edition('{}'::jsonb)", 'select brief_internal.live_edition_date()',
    'select * from brief_sheet.sheet_export()', 'select * from brief_send.sheet_export()']) {
    if (sql.includes('brief_send.sheet_export')) { await assert.rejects(db.query(sql), /does not exist/, sql); continue; }
    await assert.rejects(db.query(sql), /permission denied/, sql);
  }
  // In dry run and while paused, the claim hands out no address at all.
  const id = (await w.pg.query("select id from public.subscribers where status = 'active' limit 1")).rows[0].id;
  assert.deepEqual((await db.query('select * from brief_send.claim($1)', [id])).rows, []);
  assert.deepEqual((await db.query('select * from brief_send.claim_test()')).rows, []);
  // The list for a dry run carries no address and no token.
  const cols = Object.keys((await db.query('select * from brief_send.list_recipients()')).rows[0]);
  assert.deepEqual(cols, ['subscriber_id', 'first_name', 'ai_tech', 'business', 'world_us', 'nyc']);
});

test('the full list export belongs to its own role, with no tokens', async () => {
  const w = await world();
  const sheet = as(w.pg, 'brief_sheet');
  const rows = (await sheet.query('select * from brief_sheet.sheet_export()')).rows;
  assert.equal(rows.length, 6);
  assert.equal('token' in rows[0], false);
  for (const sql of ['select * from public.subscribers', 'select * from brief_send.list_recipients()', "update public.settings set mode = 'live'"]) {
    await assert.rejects(sheet.query(sql), /permission denied/, sql);
  }
});

test('secrets file: plain KEY=value lines, comments and blanks ignored', async () => {
  const { parseSecrets } = await import('../send/lib/secrets.mjs');
  assert.deepEqual(parseSecrets('# note\nSIMSIM_BRIEF_SEND_DB_URL=postgres://a:b=c@h/db\n\nEMPTY=\n bad line\nX_Y=1\n'), { SIMSIM_BRIEF_SEND_DB_URL: 'postgres://a:b=c@h/db', X_Y: '1' });
});
