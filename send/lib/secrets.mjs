// Where the send script gets its secrets and its plain settings.
// Secrets live in one file that only root can read: /Library/SimsimBrief/secrets/secrets.env.
// The send script runs as a root owned LaunchDaemon, reads them once at the start, keeps them
// in memory only, and never prints or writes them. Nothing that runs as the normal user,
// agents included, can read that file.
// For tests, an environment variable of the same name wins (SIMSIM_BRIEF_SEND_DB_URL).
import { readFileSync } from 'node:fs';

export const SECRETS_FILE = process.env.SIMSIM_BRIEF_SECRETS_FILE || '/Library/SimsimBrief/secrets/secrets.env';

// The name of each secret is also its key in the file.
export const SECRET_NAMES = {
  dbUrl: 'SIMSIM_BRIEF_SEND_DB_URL',
  sheetDbUrl: 'SIMSIM_BRIEF_SHEET_DB_URL',
  googleClientId: 'SIMSIM_BRIEF_GOOGLE_CLIENT_ID',
  googleClientSecret: 'SIMSIM_BRIEF_GOOGLE_CLIENT_SECRET',
  googleRefreshToken: 'SIMSIM_BRIEF_GOOGLE_REFRESH_TOKEN',
  healthcheckUrl: 'SIMSIM_BRIEF_HEALTHCHECK_URL',
};

// One KEY=value per line. Lines that start with # are comments. Values are taken as written.
export function parseSecrets(text) {
  const out = {};
  for (const line of text.split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && m[2] !== '') out[m[1]] = m[2];
  }
  return out;
}

let fileCache;
function fromFile() {
  if (fileCache === undefined) {
    try { fileCache = parseSecrets(readFileSync(SECRETS_FILE, 'utf8')); } catch { fileCache = {}; }
  }
  return fileCache;
}

export function readSecret(name, { optional = false } = {}) {
  const value = process.env[name] || fromFile()[name];
  if (value) return value;
  if (optional) return null;
  throw new Error(`missing_secret_${name.toLowerCase()}`.slice(0, 60));
}

// Reads every secret once, so the process can give up root before it touches the network.
export function loadAllSecrets() {
  const out = {};
  for (const [key, name] of Object.entries(SECRET_NAMES)) out[key] = readSecret(name, { optional: key !== 'dbUrl' });
  return out;
}

// Plain settings that are not secret. See config.example.json.
export function readConfig(path) {
  const c = JSON.parse(readFileSync(path, 'utf8'));
  for (const k of ['site_url', 'from_name', 'from_address']) {
    if (typeof c[k] !== 'string' || !c[k]) throw new Error(`config_missing_${k}`);
  }
  if (!/^https:\/\/[a-z0-9.-]+$/.test(c.site_url)) throw new Error('config_bad_site_url');
  return c;
}
