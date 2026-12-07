// Copies the files in shared/ into each deployable folder, because each one is deployed on its own.
// With --check it changes nothing and fails when a copy is missing or different.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// shared file -> the folders that get a copy
const plan = {
  'edition.mjs': ['checkpoint/lib', 'send/lib', 'writer/lib'],
  'pgconfig.mjs': ['checkpoint/lib', 'send/lib', 'web/lib'],
};
const targets = Object.entries(plan).flatMap(([file, dirs]) => dirs.map((d) => [file, `${d}/${file}`]));
const check = process.argv.includes('--check');
let bad = 0;

for (const [file, t] of targets) {
  const path = join(root, t);
  const want = `// COPY of shared/${file}. Do not edit here. Edit the original and run \`npm run sync\`.\n` + readFileSync(join(root, 'shared', file), 'utf8');
  if (check) {
    if (!existsSync(path) || readFileSync(path, 'utf8') !== want) {
      console.error(`out of date: ${t} (run npm run sync)`);
      bad++;
    }
  } else {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, want);
    console.log(`synced ${t}`);
  }
}
process.exit(bad ? 1 : 0);
