// The Simsim Brief: set the brief_web database password and the Vercel WEB_DB_URL variable.
// The password is made here at random. It is never printed, logged, or written to a file.
// Supabase only receives a SCRAM hash of it (pasted into the SQL editor from the clipboard).
// Run from the web folder:
//   SUPABASE_PROJECT_REF=<project-ref> SUPABASE_POOLER_HOST=<region>.pooler.supabase.com node set-web-db.mjs
// Both values are shown in the Supabase dashboard under Connect. Neither is a secret, but they
// identify one project, so they are kept out of the repository.
import crypto from 'node:crypto';
import readline from 'node:readline';
import { execFileSync, spawnSync } from 'node:child_process';
import pg from 'pg';
import { pgOptions } from './lib/pgconfig.mjs';

const REF = process.env.SUPABASE_PROJECT_REF || '';
const POOLER_HOST = process.env.SUPABASE_POOLER_HOST || '';
if (!/^[a-z0-9]{20}$/.test(REF)) {
  console.log('Set SUPABASE_PROJECT_REF to the 20 character Supabase project ref. Nothing was changed.');
  process.exit(1);
}
if (!/^[a-z0-9-]+\.pooler\.supabase\.com$/.test(POOLER_HOST)) {
  console.log('Set SUPABASE_POOLER_HOST to the pooler host, for example <region>.pooler.supabase.com. Nothing was changed.');
  process.exit(1);
}
const ROLE = 'brief_web';

function ask(q, hidden) {
  return new Promise((res) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = (s) => { if (s.startsWith(q)) rl.output.write(q); };
    rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); res(a); });
  });
}

function scram(pw) {
  const salt = crypto.randomBytes(16), iter = 4096;
  const salted = crypto.pbkdf2Sync(pw.normalize('NFKC'), salt, iter, 32, 'sha256');
  const hmac = (k, m) => crypto.createHmac('sha256', k).update(m).digest();
  const stored = crypto.createHash('sha256').update(hmac(salted, 'Client Key')).digest();
  const server = hmac(salted, 'Server Key');
  return `SCRAM-SHA-256$${iter}:${salt.toString('base64')}$${stored.toString('base64')}:${server.toString('base64')}`;
}

// Made here at random and never shown. Nobody needs to remember it: only Vercel keeps it.
// Lost or leaked later? Just run this script again to replace it.
const pw = crypto.randomBytes(24).toString('base64url');
console.log('A strong random password was made. It stays hidden and only goes to Vercel.');

const sql = `alter role ${ROLE} with login password '${scram(pw)}';\nselect rolname, rolcanlogin from pg_roles where rolname = '${ROLE}';`;
execFileSync('pbcopy', { input: sql });
console.log('\nA SQL line is on your clipboard (it holds only a hash, not the password).');
execFileSync('open', ['-a', 'Google Chrome', `https://supabase.com/dashboard/project/${REF}/sql/new`]);
console.log('\nDO NOT paste here. Chrome just opened the Supabase SQL editor.');
console.log('In CHROME: click in the editor, press Cmd+V, click Run.');
console.log('You should see a row: brief_web | true');
await ask('\nThen come back here and press Enter (do not paste here)... ');

const hosts = [POOLER_HOST];
const user = `${ROLE}.${REF}`;
let url = null;
for (const h of hosts) {
  const u = `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(pw)}@${h}:6543/postgres`;
  const c = new pg.Client({ ...pgOptions(u), connectionTimeoutMillis: 6000 });
  try {
    await c.connect();
    const r = await c.query('select current_user');
    await c.end();
    console.log(`Connected through ${h} as ${r.rows[0].current_user}.`);
    url = u; break;
  } catch (e) {
    try { await c.end(); } catch {}
    const m = String(e.message || e);
    console.log(`${h}: ${m.split(pw).join('***')}`);
  }
}
if (!url) { console.log('Could not log in through the pooler. Vercel was not changed.'); process.exit(1); }

spawnSync('vercel', ['env', 'rm', 'WEB_DB_URL', 'production', '--yes'], { stdio: 'ignore' });
const add = spawnSync('vercel', ['env', 'add', 'WEB_DB_URL', 'production', '--sensitive'], { input: url, encoding: 'utf8' });
if (add.status !== 0) {
  const add2 = spawnSync('vercel', ['env', 'add', 'WEB_DB_URL', 'production'], { input: url, encoding: 'utf8' });
  if (add2.status !== 0) { console.log('Vercel refused the variable:', (add2.stderr || '').replace(pw, '***')); process.exit(1); }
}
console.log('WEB_DB_URL is set on Vercel (production). Redeploying...');
const dep = spawnSync('vercel', ['deploy', '--prod', '--yes'], { stdio: 'inherit' });
console.log(dep.status === 0 ? '\nDONE.' : '\nRedeploy failed. Check the Vercel output above.');
