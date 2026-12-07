// Runs the real send script, as launchd would, against a real Postgres wire connection.
// Only the modes that cannot send are exercised here: paused and dry run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { freshDb, as, setClock, goodEdition, root } from './helpers.mjs';

const run = (args, env) => new Promise((resolve) => {
  const child = spawn(process.execPath, [join(root, 'send/bin/send.mjs'), ...args], { env: { PATH: process.env.PATH, HOME: process.env.HOME, TZ: 'America/New_York', ...env } });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  child.on('close', (code) => resolve({ code, out }));
});

test('the real send script: paused, then dry run, then a quiet timer run', async () => {
  const pg = await freshDb();
  await setClock(pg, '2026-12-01 05:00');
  await as(pg, 'brief_checkpoint').query('select brief_checkpoint.save_edition($1::jsonb)', [JSON.stringify(goodEdition())]);
  await pg.exec(`insert into public.subscribers (email, first_name) values ('one@example.com', 'One'), ('two@example.com', null);
                 update public.subscribers set status = 'active';`);
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = new PGLiteSocketServer({ db: pg, port, host: '127.0.0.1' });
  await server.start();
  const dir = mkdtempSync(join(tmpdir(), 'brief-'));
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ site_url: 'https://brief.example.com', from_name: 'The Simsim Brief', from_address: 'sender@example.com' }));
  const env = { SIMSIM_BRIEF_SEND_DB_URL: `postgres://postgres@127.0.0.1:${port}/postgres`, SIMSIM_BRIEF_STATE_DIR: dir, SIMSIM_BRIEF_CONFIG: join(dir, 'config.json'), SIMSIM_BRIEF_HEALTHCHECK_URL: '' };
  const report = () => JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'));
  try {
    // Fresh settings: paused. Nothing is built or sent.
    let r = await run([], env);
    assert.equal(r.code, 0, r.out);
    assert.equal(report().outcome, 'paused');

    await pg.exec('update public.settings set sending_paused = false');
    r = await run(['--scheduled'], env);
    assert.equal(r.code, 0, r.out);
    const rep = report();
    assert.deepEqual([rep.outcome, rep.mode, rep.would_send, rep.sent, rep.healthy], ['dry_run_ok', 'dry_run', 2, 0, true]);
    assert.equal(/Headline|@example|Good morning/.test(r.out + JSON.stringify(rep)), false, 'output and report hold no edition text and no address');
    assert.equal(Number((await pg.query('select count(*) n from public.sends')).rows[0].n), 0);

    // The state file is keyed to the real date, so move the real clock question aside:
    // write today's date into it and check that a timer run after a finished run does nothing.
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ date: today, outcome: 'dry_run_ok' }));
    const before = Number((await pg.query('select count(*) n from public.send_runs')).rows[0].n);
    r = await run(['--scheduled'], env);
    assert.equal(r.code, 0);
    assert.equal(r.out, '');
    assert.equal(Number((await pg.query('select count(*) n from public.send_runs')).rows[0].n), before);
  } finally {
    await server.stop();
  }
});
