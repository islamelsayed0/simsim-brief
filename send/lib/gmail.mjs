// Builds the raw message and sends it through the Gmail API with send only access.
// The script cannot read the mailbox: the only scope it is ever granted for mail is gmail.send.
import { randomBytes } from 'node:crypto';

// Exactly one ordinary mailbox, nothing else. This guards the To line against header injection.
const MAILBOX = /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/;
export const isMailbox = (s) => typeof s === 'string' && s.length <= 254 && MAILBOX.test(s);

const b64lines = (buf) => buf.toString('base64').replace(/(.{76})/g, '$1\r\n');
const headerSafe = (s) => {
  if (/[\r\n\0]/.test(s)) throw new Error('bad_header');
  return s;
};
// Encodes a header value that may hold characters outside plain ASCII.
const encodeWord = (s) => (/^[\x20-\x7e]*$/.test(s) ? headerSafe(s) : `=?UTF-8?B?${Buffer.from(headerSafe(s), 'utf8').toString('base64')}?=`);

// message: { fromName, fromAddress, replyTo, to, subject, html, text, unsubscribeUrl, sunPng (Buffer) }
export function buildMime(m) {
  for (const a of [m.fromAddress, m.to, ...(m.replyTo ? [m.replyTo] : [])]) {
    if (!isMailbox(a)) throw new Error('bad_address');
  }
  const outer = `rel_${randomBytes(12).toString('hex')}`;
  const inner = `alt_${randomBytes(12).toString('hex')}`;
  const headers = [
    `From: "${headerSafe(m.fromName).replace(/["\\]/g, '')}" <${m.fromAddress}>`,
    `To: <${m.to}>`,
    ...(m.replyTo ? [`Reply-To: <${m.replyTo}>`] : []),
    `Subject: ${encodeWord(m.subject)}`,
    'MIME-Version: 1.0',
    ...(m.unsubscribeUrl
      ? [`List-Unsubscribe: <${headerSafe(m.unsubscribeUrl)}>`, 'List-Unsubscribe-Post: List-Unsubscribe=One-Click']
      : []),
    `Content-Type: multipart/related; boundary="${outer}"`,
  ];
  const parts = [
    headers.join('\r\n'),
    '',
    `--${outer}`,
    `Content-Type: multipart/alternative; boundary="${inner}"`,
    '',
    `--${inner}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64lines(Buffer.from(m.text, 'utf8')),
    `--${inner}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64lines(Buffer.from(m.html, 'utf8')),
    `--${inner}--`,
    '',
    `--${outer}`,
    // The sun travels inside the email. Nothing is fetched when it opens, so opens are not tracked.
    'Content-Type: image/png; name="sun.png"',
    'Content-Transfer-Encoding: base64',
    'Content-ID: <sun>',
    'Content-Disposition: inline; filename="sun.png"',
    '',
    b64lines(m.sunPng),
    `--${outer}--`,
    '',
  ];
  return parts.join('\r\n');
}

// Codes that prove the request never reached Google. Only these may be retried.
const CONNECT_CODES = new Set(['ENOTFOUND', 'ECONNREFUSED', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT', 'ENETUNREACH', 'EHOSTUNREACH']);

function classifyThrow(err) {
  const code = err?.cause?.code || err?.code;
  return CONNECT_CODES.has(code) ? { kind: 'retryable', code: 'connect_failed' } : { kind: 'unknown' };
}

export async function getAccessToken({ clientId, clientSecret, refreshToken }, fetchImpl = fetch) {
  const res = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`token_${res.status}`);
  const j = await res.json();
  if (!j.access_token) throw new Error('token_missing');
  return j.access_token;
}

// Returns one of:
//   { kind: 'sent' }
//   { kind: 'retryable', code }  nothing was delivered, one retry is allowed
//   { kind: 'failed', code }     Google refused it, do not retry
//   { kind: 'unknown' }          nobody knows whether it went out, never send again
export async function sendRaw(accessToken, rawMime, fetchImpl = fetch) {
  let res;
  try {
    res = await fetchImpl('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ raw: Buffer.from(rawMime, 'utf8').toString('base64url') }),
      signal: AbortSignal.timeout(30000),
    });
  } catch (err) {
    return classifyThrow(err);
  }
  if (res.status === 200) return { kind: 'sent' };
  if (res.status === 429) return { kind: 'retryable', code: 'rate_limited' };
  if (res.status >= 400 && res.status < 500) return { kind: 'failed', code: `gmail_${res.status}` };
  return { kind: 'unknown' };
}
