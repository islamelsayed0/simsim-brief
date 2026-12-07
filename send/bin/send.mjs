#!/usr/bin/env node
// The Simsim Brief send script. Started by launchd as a root owned LaunchDaemon, never by an
// agent's own judgment. It reads its secrets, then gives up root before it touches the network.
// It sends nothing unless the database says mode, pause, edition and clock all allow it.
//
//   node bin/send.mjs              one run
//   node bin/send.mjs --scheduled  a timer run: exits quietly when today's run is already final
//   node bin/send.mjs --preview    in dry run mode, also writes out/preview.html for the owner to open
//
// Output is codes and counts only. The report file holds integers and fixed codes, nothing else.
import pg from 'pg';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { runSend, HEALTHY } from '../lib/run.mjs';
import { buildMime, getAccessToken, sendRaw } from '../lib/gmail.mjs';
import { readConfig, loadAllSecrets } from '../lib/secrets.mjs';
import { refreshSheet, toRows } from '../lib/sheet.mjs';
import { pgOptions } from '../lib/pgconfig.mjs';

const here = join(dirname(fileURLToPath(import.meta.url)), '..');
const asRoot = typeof process.getuid === 'function' && process.getuid() === 0;
const stateDir = process.env.SIMSIM_BRIEF_STATE_DIR
  || (asRoot ? '/Library/SimsimBrief/state' : join(homedir(), 'Library/Application Support/simsim-brief'));
const statePath = join(stateDir, 'state.json');
const reportPath = join(stateDir, 'report.json');
const args = new Set(process.argv.slice(2));
const log = (line) => console.log(`${new Date().toISOString()} ${line}`);

// A run with one of these outcomes is finished for the day. A timer run after it does nothing.
const FINAL = new Set(['ok', 'partial', 'dry_run_ok', 'test_ok', 'test_already_sent', 'already_sent', 'past_cutoff', 'test_unknown']);

const nyToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());

async function main() {
  // Everything that needs root happens first: read the secrets, the settings and the image.
  const secrets = loadAllSecrets();
  const config = readConfig(process.env.SIMSIM_BRIEF_CONFIG || join(here, 'config.json'));
  const sunPng = readFileSync(join(here, 'assets/sun.png'));
  if (asRoot) {
    // From here on the process is the powerless system user. The state folder belongs to it.
    process.setgroups([]);
    process.setgid('nobody');
    process.setuid('nobody');
  }
  mkdirSync(stateDir, { recursive: true });
  let state = {};
  try { state = JSON.parse(readFileSync(statePath, 'utf8')); } catch { /* first run */ }
  if (args.has('--scheduled') && state.date === nyToday() && FINAL.has(state.outcome)) return 0;

  const client = new pg.Client(pgOptions(secrets.dbUrl, { statement_timeout: 15000 }));
  await client.connect();

  // Google access is asked for only when a mode that sends or writes the sheet needs it.
  let accessToken = null;
  const google = async () => {
    accessToken ??= await getAccessToken({
      clientId: secrets.googleClientId,
      clientSecret: secrets.googleClientSecret,
      refreshToken: secrets.googleRefreshToken,
    });
    return accessToken;
  };

  const mailer = async ({ to, subject, html, text, unsubscribeUrl }) => {
    let token;
    try { token = await google(); } catch { return { kind: 'failed', code: 'google_login_failed' }; }
    const raw = buildMime({
      fromName: config.from_name, fromAddress: config.from_address, replyTo: config.reply_to || null,
      to, subject, html, text, unsubscribeUrl, sunPng,
    });
    return sendRaw(token, raw);
  };

  let report;
  try {
    report = await runSend({
      db: client, mailer, log,
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      siteUrl: config.site_url,
      systemZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });

    if (args.has('--preview') && report.preview) {
      mkdirSync(join(here, 'out'), { recursive: true });
      writeFileSync(join(here, 'out/preview.html'), report.preview.html.replace('cid:sun', '../assets/sun.png'));
      writeFileSync(join(here, 'out/preview.txt'), report.preview.text);
      log('preview written');
    }

    // The sheet is refreshed after a real send. Its failure is its own code and never a send failure.
    report.sheet = 'not_run';
    // The full list is read with a separate login. The send login cannot export it.
    if (config.sheet_id && secrets.sheetDbUrl && (report.outcome === 'ok' || report.outcome === 'partial' || args.has('--sheet'))) {
      const sheetDb = new pg.Client(pgOptions(secrets.sheetDbUrl, { statement_timeout: 15000 }));
      try {
        await sheetDb.connect();
        const rows = (await sheetDb.query('select * from brief_sheet.sheet_export()')).rows;
        await refreshSheet({ accessToken: await google(), sheetId: config.sheet_id, rows: toRows(rows) });
        report.sheet = 'ok';
      } catch {
        report.sheet = 'sheet_failed';
      } finally {
        await sheetDb.end().catch(() => {});
      }
    }
  } finally {
    await client.end().catch(() => {});
  }

  writeFileSync(reportPath, JSON.stringify({ ...report, written_at: new Date().toISOString() }, null, 2));
  writeFileSync(statePath, JSON.stringify({ date: report.date ?? nyToday(), outcome: report.outcome }));

  // Tell the outside watchdog. It alerts the owner by itself when no healthy ping arrives by 5:30.
  const ping = secrets.healthcheckUrl;
  if (ping) {
    try {
      await fetch(HEALTHY.has(report.outcome) ? ping : `${ping}/fail`, { method: 'POST', body: report.outcome, signal: AbortSignal.timeout(10000) });
    } catch { log('ping_failed'); }
  }
  return HEALTHY.has(report.outcome) ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    // Only a fixed code or the error's own short name is printed, never a message that could hold data.
    const code = /^[a-z0-9_]{1,60}$/.test(err?.message ?? '') ? err.message : (err?.code || 'crashed');
    log(`fatal ${String(code).slice(0, 60)}`);
    try {
      mkdirSync(stateDir, { recursive: true });
      writeFileSync(reportPath, JSON.stringify({ date: nyToday(), outcome: 'crashed', healthy: false, written_at: new Date().toISOString() }, null, 2));
    } catch { /* nothing more to do */ }
    process.exit(2);
  },
);
