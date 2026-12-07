#!/usr/bin/env node
// One time, after authorize.mjs: creates the private sheet "The Simsim Brief subscribers" with a
// Subscribers tab, owned by the sending account. Because the grant is drive.file, this sheet is
// the only file the script can ever reach. Prints the sheet id, which goes in config.json.
// The owner then shares the sheet with his own account, to view only, and never by link.
import { getAccessToken } from '../lib/gmail.mjs';
import { readSecret, SECRET_NAMES } from '../lib/secrets.mjs';

const token = await getAccessToken({
  clientId: readSecret(SECRET_NAMES.googleClientId),
  clientSecret: readSecret(SECRET_NAMES.googleClientSecret),
  refreshToken: readSecret(SECRET_NAMES.googleRefreshToken),
});
const res = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
  method: 'POST',
  headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  body: JSON.stringify({ properties: { title: 'The Simsim Brief subscribers' }, sheets: [{ properties: { title: 'Subscribers' } }] }),
});
if (!res.ok) { console.error(`failed sheet_${res.status}`); process.exit(1); }
const j = await res.json();
console.log(`sheet_id: ${j.spreadsheetId}`);
