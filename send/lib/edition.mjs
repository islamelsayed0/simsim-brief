// COPY of shared/edition.mjs. Do not edit here. Edit the original and run `npm run sync`.
// The Simsim Brief: the one definition of a valid edition.
// The checkpoint and the send script both use this file. `npm run sync` copies it into each
// deployable folder, and the test suite fails when a copy differs from this original.
// Plain code, no dependencies. Every refusal is a fixed code plus a field path, never content.

export const SECTIONS = ['ai_tech', 'business', 'world_us', 'nyc'];

export const SECTION_LABELS = {
  ai_tech: 'AI and tech',
  business: 'Business and markets',
  world_us: 'World and US headlines',
  nyc: 'NYC local news',
};

export const LIMITS = {
  headline: 120,
  story_body: 900,
  top_body: 1100,
  why_it_matters: 300,
  glance: 160,
  greeting_line: 200,
  source_name: 60,
  source_url: 500,
};

// Stories per section, decided by the owner on November 30: one by default, two or three
// when a lot is happening there, never more than three. A section may be empty on a slow day,
// as long as the edition carries at least three section stories besides the top story.
export const MIN_STORIES_PER_SECTION = 0;
export const MAX_STORIES_PER_SECTION = 3;
export const MIN_SECTION_STORIES_TOTAL = 3;

export const MAX_BODY_BYTES = 60 * 1024;

const fail = (code, path) => ({ ok: false, code: path ? `${code}.${path}` : code });

// Strict JSON reader. Same grammar as JSON.parse, and it also refuses duplicate keys,
// which JSON.parse silently accepts.
export function parseStrictJson(text) {
  let i = 0;
  const n = text.length;
  const err = (m) => { throw new SyntaxError(m); };
  const ws = () => { while (i < n && (text[i] === ' ' || text[i] === '\n' || text[i] === '\r' || text[i] === '\t')) i++; };
  const str = () => {
    const start = i;
    i++;
    while (i < n) {
      const c = text[i];
      if (c === '"') { i++; return JSON.parse(text.slice(start, i)); }
      if (c === '\\') i += 2; else i++;
    }
    err('unterminated string');
  };
  const value = (depth) => {
    if (depth > 8) err('too deep');
    ws();
    const c = text[i];
    if (c === '{') {
      i++;
      const out = Object.create(null);
      ws();
      if (text[i] === '}') { i++; return { ...out }; }
      for (;;) {
        ws();
        if (text[i] !== '"') err('expected key');
        const k = str();
        if (k === '__proto__' || Object.prototype.hasOwnProperty.call(out, k)) err('duplicate key');
        ws();
        if (text[i] !== ':') err('expected colon');
        i++;
        out[k] = value(depth + 1);
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === '}') { i++; return { ...out }; }
        err('expected comma');
      }
    }
    if (c === '[') {
      i++;
      const out = [];
      ws();
      if (text[i] === ']') { i++; return out; }
      for (;;) {
        out.push(value(depth + 1));
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === ']') { i++; return out; }
        err('expected comma');
      }
    }
    if (c === '"') return str();
    const m = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i, i + 40));
    if (!m) err('unexpected token');
    i += m[0].length;
    return JSON.parse(m[0]);
  };
  const v = value(0);
  ws();
  if (i !== n) err('trailing data');
  return v;
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function exactKeys(obj, keys) {
  const have = Object.keys(obj);
  return have.length === keys.length && keys.every((k) => Object.prototype.hasOwnProperty.call(obj, k));
}

// Control, format, line separator and paragraph separator characters. This covers line
// breaks, zero width characters and the direction overrides used to disguise text.
const BAD_CHARS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>]/u;

function checkText(value, limit, path, { allowEmpty = false } = {}) {
  if (typeof value !== 'string') return fail('not_text', path);
  const text = value.normalize('NFC');
  if (BAD_CHARS.test(text)) return fail('bad_char', path);
  if (text !== text.trim()) return fail('padded', path);
  if (text.length === 0) return allowEmpty ? { ok: true, text } : fail('empty', path);
  if ([...text].length > limit) return fail('too_long', path);
  return { ok: true, text };
}

// A source link must be an ordinary https address on a named host:
// no user part, no port, no IP address, no lookalike encoding, nothing odd in the text.
export function checkUrl(value, path) {
  if (typeof value !== 'string') return fail('not_text', path);
  if (value.length === 0) return fail('empty', path);
  if (value.length > LIMITS.source_url) return fail('too_long', path);
  if (!/^[\x21-\x7e]+$/.test(value) || /["'<>\\`^{}|]/.test(value)) return fail('bad_url', path);
  if (!value.startsWith('https://')) return fail('bad_url', path);
  let u;
  try { u = new URL(value); } catch { return fail('bad_url', path); }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return fail('bad_url', path);
  const host = u.hostname;
  // The host as typed must be the host as parsed, so nothing is hidden by rewriting.
  const typedHost = value.slice(8).split(/[/?#]/)[0];
  if (typedHost !== host) return fail('bad_url', path);
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return fail('bad_url', path);
  const labels = host.split('.');
  if (labels.some((l) => l.startsWith('xn--') || l.startsWith('-') || l.endsWith('-'))) return fail('bad_url', path);
  if (!/^[a-z]{2,}$/.test(labels[labels.length - 1])) return fail('bad_url', path);
  return { ok: true, text: value, host };
}

function checkStory(story, path, { top }) {
  if (!isPlainObject(story)) return fail('bad_shape', path);
  const keys = top
    ? ['section', 'headline', 'body', 'why_it_matters', 'source_name', 'source_url']
    : ['headline', 'body', 'source_name', 'source_url'];
  if (!exactKeys(story, keys)) return fail('bad_shape', path);
  const out = {};
  if (top) {
    if (!SECTIONS.includes(story.section)) return fail('bad_section', `${path}.section`);
    out.section = story.section;
  }
  const fields = [
    ['headline', LIMITS.headline],
    ['body', top ? LIMITS.top_body : LIMITS.story_body],
    ...(top ? [['why_it_matters', LIMITS.why_it_matters]] : []),
    ['source_name', LIMITS.source_name],
  ];
  for (const [name, limit] of fields) {
    const r = checkText(story[name], limit, `${path}.${name}`);
    if (!r.ok) return r;
    out[name] = r.text;
  }
  const u = checkUrl(story.source_url, `${path}.source_url`);
  if (!u.ok) return u;
  out.source_url = u.text;
  return { ok: true, story: out };
}

// Validates an already parsed edition. Returns { ok: true, edition } with normalized text,
// or { ok: false, code }.
export function validateEdition(input) {
  if (!isPlainObject(input)) return fail('bad_shape', 'root');
  if (!exactKeys(input, ['greeting_line', 'top_story', 'sections'])) return fail('bad_shape', 'root');

  const g = checkText(input.greeting_line, LIMITS.greeting_line, 'greeting_line');
  if (!g.ok) return g;

  const top = checkStory(input.top_story, 'top_story', { top: true });
  if (!top.ok) return top;

  if (!isPlainObject(input.sections) || !exactKeys(input.sections, SECTIONS)) return fail('bad_shape', 'sections');

  const sections = {};
  let total = 0;
  for (const key of SECTIONS) {
    const sec = input.sections[key];
    const path = `sections.${key}`;
    if (!isPlainObject(sec) || !exactKeys(sec, ['glance', 'stories'])) return fail('bad_shape', path);
    if (!Array.isArray(sec.stories)) return fail('bad_shape', `${path}.stories`);
    if (sec.stories.length > MAX_STORIES_PER_SECTION) return fail('too_many', `${path}.stories`);
    if (sec.stories.length < MIN_STORIES_PER_SECTION) return fail('too_few', `${path}.stories`);
    // A section needs its glance line when it has a story, or when it carries the top story.
    const hasContent = sec.stories.length > 0 || top.story.section === key;
    const gl = checkText(sec.glance, LIMITS.glance, `${path}.glance`, { allowEmpty: !hasContent });
    if (!gl.ok) return gl;
    if (!hasContent && gl.text !== '') return fail('not_empty', `${path}.glance`);
    const stories = [];
    for (let i = 0; i < sec.stories.length; i++) {
      const s = checkStory(sec.stories[i], `${path}.stories.${i}`, { top: false });
      if (!s.ok) return s;
      stories.push(s.story);
    }
    total += stories.length;
    sections[key] = { glance: gl.text, stories };
  }
  if (total < MIN_SECTION_STORIES_TOTAL) return fail('too_few', 'sections');

  return { ok: true, edition: { greeting_line: g.text, top_story: top.story, sections } };
}

// Validates the raw request body. Size is measured on the raw bytes before anything is parsed.
export function validateRawEdition(raw) {
  const buf = typeof raw === 'string' ? Buffer.from(raw, 'utf8') : raw;
  if (!Buffer.isBuffer(buf) || buf.length === 0) return fail('bad_json');
  if (buf.length > MAX_BODY_BYTES) return fail('too_large');
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return fail('bad_json'); }
  let parsed;
  try { parsed = parseStrictJson(text); } catch { return fail('bad_json'); }
  return validateEdition(parsed);
}
