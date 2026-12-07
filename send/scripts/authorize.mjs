#!/usr/bin/env node
// One time: the owner signs the sending account in and grants two things only:
//   gmail.send   send mail, with no ability to read the mailbox
//   drive.file   reach only files this app creates (the subscriber sheet)
// The refresh token goes straight into the root only secrets file. It is never printed.
// Run by the owner: sudo /Library/SimsimBrief/runtime/bin/node send/scripts/authorize.mjs
// then open the printed address and sign in as the sending account.
import http from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, chmodSync } from 'node:fs';
import { readSecret, SECRET_NAMES, SECRETS_FILE } from '../lib/secrets.mjs';

if (process.getuid() !== 0) { console.error('run with sudo'); process.exit(1); }

const clientId = readSecret(SECRET_NAMES.googleClientId);
const clientSecret = readSecret(SECRET_NAMES.googleClientSecret);
const verifier = randomBytes(48).toString('base64url');
const state = randomBytes(16).toString('hex');
const scopes = ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/drive.file'];

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname !== '/callback') { res.writeHead(404).end(); return; }
  const done = (msg, code) => { res.writeHead(200, { 'content-type': 'text/plain' }).end(msg); server.close(); process.exitCode = code; };
  if (url.searchParams.get('state') !== state || !url.searchParams.get('code')) return done('Sign in failed. Nothing was stored.', 1);
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: url.searchParams.get('code'), client_id: clientId, client_secret: clientSecret,
      redirect_uri: `http://127.0.0.1:${server.address().port}/callback`, grant_type: 'authorization_code', code_verifier: verifier,
    }),
  });
  const j = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !j.refresh_token) return done('Google did not return a refresh token. Nothing was stored.', 1);
  const granted = String(j.scope || '').split(' ').sort().join(' ');
  if (granted !== [...scopes].sort().join(' ')) return done('The grant does not match the two expected permissions. Nothing was stored.', 1);
  if (/["\\\n]/.test(j.refresh_token)) return done('Unexpected token shape. Nothing was stored.', 1);
  let current = '';
  try { current = readFileSync(SECRETS_FILE, 'utf8'); } catch { /* first secret */ }
  const kept = current.split('\n').filter((l) => l && !l.startsWith(`${SECRET_NAMES.googleRefreshToken}=`));
  const tmp = `${SECRETS_FILE}.new`;
  writeFileSync(tmp, [...kept, `${SECRET_NAMES.googleRefreshToken}=${j.refresh_token}`, ''].join('\n'), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, SECRETS_FILE);
  console.log('Stored. The send script can now send mail and write its own sheet, and nothing else.');
  done('Done. You can close this tab.', 0);
});

server.listen(0, '127.0.0.1', () => {
  const redirect = `http://127.0.0.1:${server.address().port}/callback`;
  const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  auth.search = new URLSearchParams({
    client_id: clientId, redirect_uri: redirect, response_type: 'code', scope: scopes.join(' '),
    access_type: 'offline', prompt: 'consent', state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  }).toString();
  console.log('Open this address in a browser on this Mac and sign in as the sending account:');
  console.log(auth.toString());
});
