// Thin adapter between Vercel's request and response objects and the plain handlers.
// The website holds one secret: WEB_DB_URL, the login of the brief_web role.
import pg from 'pg';
import { pgOptions } from './pgconfig.mjs';

let pool;
export function db() {
  if (!pool) pool = new pg.Pool(pgOptions(process.env.WEB_DB_URL, { max: 2 }));
  return pool;
}

export function adapt(handler) {
  return async function vercelHandler(req, res) {
    let out;
    try {
      const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
      out = await handler({
        method: req.method,
        query: req.query || {},
        body: req.body && typeof req.body === 'object' ? req.body : null,
        ip: req.headers['x-real-ip'] || forwarded || null,
        wantsJson: String(req.headers.accept || '').includes('application/json') || String(req.headers['content-type'] || '').includes('application/json'),
      }, db());
    } catch {
      out = { status: 500, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' }, body: 'Something went wrong.' };
    }
    res.statusCode = out.status;
    for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
    res.end(out.body);
  };
}
