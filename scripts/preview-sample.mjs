// Checks a sample edition with the real rules and builds the email a reader with all four
// sections would get. For the owner to look at. Sends nothing and touches no database.
//   node scripts/preview-sample.mjs path/to/edition.json 2026-11-28
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateRawEdition } from '../shared/edition.mjs';
import { renderEmail } from '../send/lib/render.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const [file, date] = process.argv.slice(2);
if (!file || !/^\d{4}-\d{2}-\d{2}$/.test(date || '')) { console.error('usage: preview-sample.mjs <edition.json> <YYYY-MM-DD>'); process.exit(2); }

const checked = validateRawEdition(readFileSync(resolve(file)));
if (!checked.ok) { console.error(`refused: ${checked.code}`); process.exit(1); }

const email = renderEmail(
  checked.edition,
  { first_name: null, prefs: { ai_tech: true, business: true, world_us: true, nyc: true }, links: { prefs: '#', unsubscribe: '#', legal: '#' } },
  { editionDate: date, publisherName: null, postalAddress: null },
);
const out = resolve(file).replace(/\.json$/, '');
writeFileSync(`${out}.html`, email.html.replace('cid:sun', join(root, 'send/assets/sun.png')));
writeFileSync(`${out}.txt`, email.text);

const words = email.text.split(/\s+/).filter(Boolean).length;
const texts = JSON.stringify(checked.edition, (k, v) => (k === 'source_url' ? undefined : v));
const hyphens = (texts.match(/\S*[-\u2013\u2014]\S*/g) || []);
console.log(`valid. subject: ${email.subject}`);
console.log(`words in the plain text email: ${words}`);
console.log(`words with a hyphen or dash: ${hyphens.length ? hyphens.join(', ') : 'none'}`);
