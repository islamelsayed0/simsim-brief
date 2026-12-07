// The Simsim Brief website routes. Pure logic, so the same code runs on Vercel and in the tests.
// request: { method, query: {..}, body: {..} or null, ip, wantsJson }
// db: { query(text, params) } connected as the brief_web role, which can call four functions
// and read no table.
import { page, esc } from './pages.mjs';

const SECTIONS = [
  ['ai_tech', 'AI and tech'],
  ['business', 'Business and markets'],
  ['world_us', 'World and US headlines'],
  ['nyc', 'NYC local news'],
];
const EMAIL = /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const NAME = /^\p{L}[\p{L}\p{M} '.\-]{0,59}$/u;
const TOKEN = /^[0-9a-f]{64}$/;

// Pages that carry a reader's token are never cached, never indexed, and send no referrer.
const PRIVATE = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
};
const html = (status, body) => ({ status, headers: PRIVATE, body });
const json = (status, body) => ({ status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(body) });

const truthy = (v) => v === true || v === 'true' || v === '1' || v === 'on' || v === 1;
const one = (v) => (Array.isArray(v) ? v[0] : v);

// ---------- rate limit: a small best effort guard per network address ----------
// The firewall rule on the host is the real limit, and the database has its own global cap.
const hits = new Map();
export function allow(ip, now = Date.now(), max = 5, windowMs = 10 * 60 * 1000) {
  if (!ip) return true;
  const recent = (hits.get(ip) || []).filter((t) => now - t < windowMs);
  if (recent.length >= max) { hits.set(ip, recent); return false; }
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return true;
}
export const resetRateLimit = () => hits.clear();

// ---------- signup ----------
const SIGNUP_MESSAGES = {
  bad_email: 'Enter a valid email address to join.',
  bad_name: 'Use letters only for your first name, or leave it empty.',
  no_sections: 'Pick at least one section.',
  busy: 'Too many signups right now. Please try again in a few minutes.',
  error: 'That did not go through. Please try again in a minute.',
};

export async function handleSignup(request, db) {
  const reply = (status, code) => {
    if (request.wantsJson) return json(status, code ? { ok: false, code } : { ok: true });
    const ok = !code;
    return html(status, page({
      title: ok ? 'You are on the waitlist' : 'Something needs fixing',
      heading: ok ? "You're on the waitlist." : 'One thing to fix.',
      body: `<p>${esc(ok ? 'Your first issue arrives once your spot is approved.' : SIGNUP_MESSAGES[code])}</p><p><a href="/">Back to the waitlist page</a></p>`,
    }));
  };
  if (request.method !== 'POST') return reply(405, 'error');
  const b = request.body && typeof request.body === 'object' ? request.body : {};

  // The hidden trap field. Real people never see it, so anything in it is a bot.
  // The bot gets the same success answer and nothing is saved.
  if (typeof b.website === 'string' && b.website !== '') return reply(200);

  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
  if (email.length < 6 || email.length > 254 || !EMAIL.test(email)) return reply(400, 'bad_email');
  const name = typeof b.first_name === 'string' ? b.first_name.trim().normalize('NFC') : '';
  if (name !== '' && !NAME.test(name)) return reply(400, 'bad_name');
  const picks = SECTIONS.map(([k]) => truthy(b[k]));
  if (!picks.some(Boolean)) return reply(400, 'no_sections');

  if (!allow(request.ip)) return reply(429, 'busy');

  try {
    // One call. It answers the same way for a new address and for one already on the list,
    // so the form never reveals who is subscribed.
    await db.query('select brief_web.signup($1, $2, $3, $4, $5, $6)', [email, name || null, ...picks]);
  } catch (err) {
    if (err && err.code === '53400') return reply(429, 'busy');
    return reply(500, 'error');
  }
  return reply(200);
}

// ---------- shared pieces for the token pages ----------
const notValid = () => html(200, page({
  title: 'This link is not valid',
  heading: 'This link is not valid.',
  body: '<p>It may be old or incomplete. Use the links at the bottom of your most recent brief.</p><p><a href="/">Go to the waitlist page</a></p>',
}));

const tokenOf = (request) => {
  const t = one(request.query?.t) ?? one(request.body?.t);
  return typeof t === 'string' && TOKEN.test(t) ? t : null;
};

async function prefsFor(db, token) {
  const r = await db.query('select status, ai_tech, business, world_us, nyc from brief_web.get_prefs($1)', [token]);
  return r.rows[0] || null;
}

const unsubscribedPage = () => html(200, page({
  title: 'You are unsubscribed',
  heading: 'You are unsubscribed.',
  body: '<p>You will not get another brief. If you change your mind, you can join the waitlist again.</p><p><a href="/">Go to the waitlist page</a></p>',
}));

function prefsForm(token, prefs, note) {
  const boxes = SECTIONS.map(([k, label]) =>
    `<label class="row"><input type="checkbox" name="${k}" value="1"${prefs[k] ? ' checked' : ''}> ${esc(label)}</label>`).join('\n');
  return page({
    title: 'Change your sections',
    heading: 'Your sections.',
    body: `${note ? `<p class="note" role="status">${esc(note)}</p>` : ''}
<form method="post" action="/prefs">
<input type="hidden" name="t" value="${esc(token)}">
<fieldset><legend>Pick what your brief covers</legend>
${boxes}
</fieldset>
<button type="submit" class="primary">Save my sections</button>
</form>
<p class="small">Changes apply from the next morning. <a href="/unsubscribe?t=${esc(token)}">Unsubscribe instead</a></p>`,
  });
}

// ---------- change sections ----------
export async function handlePrefs(request, db) {
  const token = tokenOf(request);
  if (!token) return notValid();
  try {
    const prefs = await prefsFor(db, token);
    if (!prefs) return notValid();
    if (prefs.status === 'unsubscribed') return unsubscribedPage();

    if (request.method === 'GET') return html(200, prefsForm(token, prefs));
    if (request.method !== 'POST') return notValid();

    const b = request.body || {};
    const picks = SECTIONS.map(([k]) => truthy(b[k]));
    if (!picks.some(Boolean)) {
      // All four off means unsubscribe, and that needs the reader to say so.
      return html(200, page({
        title: 'Unsubscribe?',
        heading: 'Turn off every section?',
        body: `<p>With no sections there is nothing to send, so this unsubscribes you. There is no undo. To come back you would join the waitlist again.</p>
<form method="post" action="/unsubscribe"><input type="hidden" name="t" value="${esc(token)}">
<button type="submit" class="primary">Yes, unsubscribe me</button></form>
<p><a href="/prefs?t=${esc(token)}">No, go back to my sections</a></p>`,
      }));
    }
    const saved = await db.query('select brief_web.set_prefs($1, $2, $3, $4, $5) as ok', [token, ...picks]);
    if (!saved.rows[0].ok) return notValid();
    const next = Object.fromEntries(SECTIONS.map(([k], i) => [k, picks[i]]));
    return html(200, prefsForm(token, next, 'Saved. Your changes apply from the next morning.'));
  } catch {
    return html(500, page({ title: 'Something went wrong', heading: 'Something went wrong.', body: '<p>Nothing was changed. Please try again in a minute.</p>' }));
  }
}

// ---------- unsubscribe ----------
// Opening the link changes nothing, because mail scanners open links on their own.
// Only a POST unsubscribes: the button on this page, or the one click POST a mail app sends.
export async function handleUnsubscribe(request, db) {
  const token = tokenOf(request);
  if (!token) return notValid();
  try {
    if (request.method === 'POST') {
      const r = await db.query('select brief_web.unsubscribe($1) as ok', [token]);
      return r.rows[0].ok ? unsubscribedPage() : notValid();
    }
    if (request.method !== 'GET') return notValid();
    const prefs = await prefsFor(db, token);
    if (!prefs) return notValid();
    if (prefs.status === 'unsubscribed') return unsubscribedPage();
    return html(200, page({
      title: 'Unsubscribe',
      heading: 'Unsubscribe from the brief?',
      body: `<p>Press the button and you will not get another brief. It takes effect at once and there is no undo.</p>
<form method="post" action="/unsubscribe"><input type="hidden" name="t" value="${esc(token)}">
<button type="submit" class="primary">Unsubscribe</button></form>
<p><a href="/prefs?t=${esc(token)}">Change my sections instead</a></p>`,
    }));
  } catch {
    return html(500, page({ title: 'Something went wrong', heading: 'Something went wrong.', body: '<p>Please try again in a minute. If it keeps failing, reply to any brief and you will be removed by hand.</p>' }));
  }
}
