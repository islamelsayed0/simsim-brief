// Vercel entry point for the checkpoint. Its own Vercel project, with two secrets only:
// CHECKPOINT_DB_URL (the brief_checkpoint role) and CHECKPOINT_SECRET.
import pg from 'pg';
import { handleCheckpoint } from '../lib/checkpoint.mjs';
import { MAX_BODY_BYTES } from '../lib/edition.mjs';
import { pgOptions } from '../lib/pgconfig.mjs';

export const config = { api: { bodyParser: false }, maxDuration: 15 };

let pool;
function db() {
  if (!pool) {
    pool = new pg.Pool(pgOptions(process.env.CHECKPOINT_DB_URL, { max: 1 }));
  }
  return pool;
}

// Reads the raw bytes and stops early when the body is over the limit.
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES + 1) { resolve(Buffer.alloc(MAX_BODY_BYTES + 1)); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export default async function handler(req, res) {
  let out;
  try {
    const rawBody = req.method === 'POST' ? await readBody(req) : null;
    out = await handleCheckpoint({ method: req.method, headers: req.headers, rawBody }, db(), process.env);
  } catch {
    // Never echo an error message. It could carry text from the request.
    out = { status: 500, headers: { 'content-type': 'application/json' }, body: '{"ok":false,"code":"server_error"}' };
  }
  res.statusCode = out.status;
  for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
  res.end(out.body);
}
