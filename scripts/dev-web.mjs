// Local preview of the website, with a throwaway in memory database. Nothing leaves this Mac.
//   node scripts/dev-web.mjs            http://127.0.0.1:4310
// It prints the links for one sample reader so the change sections and unsubscribe pages can be tried.
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, normalize, extname } from 'node:path';
import { freshDb, as, root } from '../test/helpers.mjs';
import { handleSignup, handlePrefs, handleUnsubscribe } from '../web/lib/handlers.mjs';

const port = Number(process.env.PORT || 4310);
const pg = await freshDb();
const db = as(pg, 'brief_web');
const pub = join(root, 'web/public');
const vercel = JSON.parse(readFileSync(join(root, 'web/vercel.json'), 'utf8'));
const siteHeaders = Object.fromEntries(vercel.headers[0].headers.map((h) => [h.key, h.value]).filter(([k]) => k !== 'Strict-Transport-Security'));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };
const routes = { '/api/signup': handleSignup, '/prefs': handlePrefs, '/unsubscribe': handleUnsubscribe };

await pg.exec(`insert into public.subscribers (email, first_name, nyc) values ('sample.reader@example.com', 'Sam', false);
               update public.subscribers set status = 'active';`);
const sample = (await pg.query('select token from public.subscribers limit 1')).rows[0].token;

const readBody = (req) => new Promise((resolve) => {
  let data = '';
  req.on('data', (c) => { data += c; if (data.length > 20000) req.destroy(); });
  req.on('end', () => resolve(data));
});

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  for (const [k, v] of Object.entries(siteHeaders)) res.setHeader(k, v);
  const handler = routes[url.pathname];
  if (handler) {
    const raw = req.method === 'POST' ? await readBody(req) : '';
    const type = String(req.headers['content-type'] || '');
    let body = null;
    try { body = type.includes('json') ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw)); } catch { body = null; }
    const out = await handler({
      method: req.method, query: Object.fromEntries(url.searchParams), body, ip: req.socket.remoteAddress,
      wantsJson: String(req.headers.accept || '').includes('application/json') || type.includes('application/json'),
    }, db);
    res.writeHead(out.status, out.headers);
    res.end(out.body);
    return;
  }
  let path = url.pathname === '/' ? '/index.html' : url.pathname;
  if (!extname(path)) path += '.html';
  const file = normalize(join(pub, path));
  if (!file.startsWith(pub) || !existsSync(file)) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('Not found'); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
}).listen(port, '127.0.0.1', () => {
  console.log(`The Simsim Brief preview: http://127.0.0.1:${port}`);
  console.log(`Sample reader sections:  http://127.0.0.1:${port}/prefs?t=${sample}`);
  console.log(`Sample reader unsubscribe: http://127.0.0.1:${port}/unsubscribe?t=${sample}`);
});
