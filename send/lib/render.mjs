// Builds one reader's email from the validated edition. Plain code. No model reads anything here.
// Every piece of text from the writer or a reader is escaped before it goes into markup.
import { SECTIONS, SECTION_LABELS, checkUrl } from './edition.mjs';

export const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const NEUTRAL_GREETING = 'Here is what you need this morning.';

function joinList(items) {
  if (items.length <= 1) return items.join('');
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

// "2026-11-27" becomes "Friday, November 27, 2026". Pure calendar math, no time zone involved.
export function longDate(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

// The host shown beside a source name, so a reader sees where a link really goes.
function hostOf(url) {
  const r = checkUrl(url, 'url');
  if (!r.ok) throw new Error('bad_url');
  return r.host.replace(/^www\./, '');
}

// Picks what this reader gets. Returns null when none of their sections has a story today.
// prefs: { ai_tech, business, world_us, nyc } booleans.
export function pickContent(edition, prefs) {
  const chosen = SECTIONS.filter((k) => prefs[k] === true);
  if (chosen.length === 0) return null;

  const sections = chosen.map((k) => ({ key: k, label: SECTION_LABELS[k], stories: [...edition.sections[k].stories] }));
  let top;
  if (chosen.includes(edition.top_story.section)) {
    top = { ...edition.top_story };
  } else {
    // Their top story is the first story of their first chosen section that has one.
    // It is moved up, not repeated, and it has no separate "why it matters" line.
    const donor = sections.find((s) => s.stories.length > 0);
    if (!donor) return null;
    top = { ...donor.stories.shift(), why_it_matters: null };
  }
  return {
    // The writer's greeting names the day's biggest stories across all four sections,
    // so it is used only for a reader who gets all four.
    greeting: chosen.length === SECTIONS.length ? edition.greeting_line : NEUTRAL_GREETING,
    top,
    sections: sections.filter((s) => s.stories.length > 0),
    chosenLabels: chosen.map((k) => SECTION_LABELS[k]),
  };
}

const F_SERIF = "'Old Standard TT', Georgia, 'Times New Roman', serif";
const F_SANS = "'Libre Franklin', Arial, Helvetica, sans-serif";

function sourceLine(story) {
  const host = hostOf(story.source_url);
  return `<a href="${esc(story.source_url)}" style="font-family:${F_SANS};font-size:14px;color:#666666;">${esc(story.source_name)} (${esc(host)})</a>`;
}

const rule = '<tr><td style="padding:0 0 28px 0;"><div style="border-top:1px solid #DDDDDD;font-size:0;line-height:0;">&nbsp;</div></td></tr>';
const label = (text) => `<p style="margin:0 0 12px 0;font-family:${F_SANS};font-size:14px;font-weight:600;color:#666666;">${esc(text)}</p>`;

// reader: { first_name or null, prefs, links: { prefs, unsubscribe, legal } }
// meta:   { editionDate: 'YYYY-MM-DD', publisherName, postalAddress }
// Returns { subject, html, text } or null when there is nothing to send this reader.
export function renderEmail(edition, reader, meta) {
  const c = pickContent(edition, reader.prefs);
  if (!c) return null;

  const dateLine = longDate(meta.editionDate);
  const hello = reader.first_name ? `Good morning, ${reader.first_name}.` : 'Good morning.';
  const subject = `Your Simsim Brief for ${dateLine.replace(/, \d{4}$/, '')}`;
  const youGet = `You get ${joinList(c.chosenLabels)}.`;
  const address = meta.postalAddress || '[mailing address not set]';
  const publisher = meta.publisherName || '[publisher not set]';
  const notice = 'Written by AI agents, so check the source before you rely on a story. Not financial advice.';
  const linkNote = 'The links below are yours alone. Forwarding this email shares them.';

  const html = [];
  html.push(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title></head>`);
  html.push('<body style="margin:0;padding:0;background:#FFFFFF;">');
  html.push('<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#FFFFFF;"><tr><td align="center" style="padding:0;">');
  html.push('<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;margin:0 auto;"><tr><td style="padding:40px 24px 48px 24px;color:#111111;">');
  html.push('<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">');

  // Nameplate
  html.push(`<tr><td align="center" style="padding:0 0 44px 0;">
<img src="cid:sun" width="64" height="64" alt="" style="display:block;margin:0 auto 10px auto;border:0;">
<div style="font-family:${F_SERIF};font-weight:700;font-size:30px;line-height:1;color:#111111;">The Simsim Brief</div>
<div style="font-family:${F_SANS};font-size:13px;color:#666666;padding-top:10px;">${esc(dateLine)}</div>
</td></tr>`);

  // Greeting
  html.push(`<tr><td style="padding:0 0 44px 0;">
<h1 style="margin:0 0 12px 0;font-family:${F_SERIF};font-weight:700;font-size:40px;line-height:1.05;color:#111111;">${esc(hello)}</h1>
<p style="margin:0;font-family:${F_SANS};font-size:17px;line-height:1.6;color:#222222;">${esc(c.greeting)}</p>
</td></tr>`);

  // Top story
  html.push(rule);
  html.push(`<tr><td style="padding:0 0 44px 0;">
${label('Top story')}
<h2 style="margin:0 0 12px 0;font-family:${F_SERIF};font-weight:700;font-size:30px;line-height:1.12;color:#111111;">${esc(c.top.headline)}</h2>
<p style="margin:0 0 12px 0;font-family:${F_SANS};font-size:17px;line-height:1.65;color:#222222;">${esc(c.top.body)}</p>
${c.top.why_it_matters ? `<p style="margin:0 0 12px 0;font-family:${F_SANS};font-size:17px;line-height:1.65;color:#222222;"><strong>Why it matters:</strong> ${esc(c.top.why_it_matters)}</p>` : ''}
${sourceLine(c.top)}
</td></tr>`);

  // Sections
  for (const s of c.sections) {
    html.push(rule);
    html.push(`<tr><td style="padding:0 0 14px 0;"><h2 style="margin:0 0 18px 0;font-family:${F_SANS};font-size:14px;font-weight:600;color:#666666;">${esc(s.label)}</h2>`);
    for (const st of s.stories) {
      html.push(`<div style="padding:0 0 30px 0;">
<h3 style="margin:0 0 8px 0;font-family:${F_SERIF};font-weight:700;font-size:23px;line-height:1.2;color:#111111;">${esc(st.headline)}</h3>
<p style="margin:0 0 8px 0;font-family:${F_SANS};font-size:16px;line-height:1.65;color:#222222;">${esc(st.body)}</p>
${sourceLine(st)}
</div>`);
    }
    html.push('</td></tr>');
  }

  // Footer
  html.push(rule);
  html.push(`<tr><td>
<p style="margin:0 0 14px 0;font-family:${F_SERIF};font-style:italic;font-size:24px;line-height:1.1;color:#111111;">See you tomorrow morning.</p>
<p style="margin:0 0 14px 0;font-family:${F_SANS};font-size:14px;line-height:1.7;color:#666666;">${esc(youGet)}<br>
<a href="${esc(reader.links.prefs)}" style="color:#111111;">Change my sections</a> &nbsp;&middot;&nbsp; <a href="${esc(reader.links.unsubscribe)}" style="color:#111111;">Unsubscribe</a> &nbsp;&middot;&nbsp; <a href="${esc(reader.links.legal)}" style="color:#111111;">Terms and privacy</a></p>
<p style="margin:0;font-family:${F_SANS};font-size:12px;line-height:1.6;color:#666666;">${esc(notice)} ${esc(linkNote)}<br>${esc(publisher)} &middot; ${esc(address)}</p>
</td></tr>`);

  html.push('</table></td></tr></table></td></tr></table></body></html>');

  // Plain text part
  const t = [];
  t.push('THE SIMSIM BRIEF', dateLine, '', hello, c.greeting, '');
  t.push('TOP STORY', c.top.headline, c.top.body);
  if (c.top.why_it_matters) t.push(`Why it matters: ${c.top.why_it_matters}`);
  t.push(`${c.top.source_name}: ${c.top.source_url}`, '');
  for (const s of c.sections) {
    t.push(s.label.toUpperCase(), '');
    for (const st of s.stories) t.push(st.headline, st.body, `${st.source_name}: ${st.source_url}`, '');
  }
  t.push('See you tomorrow morning.', '', youGet);
  t.push(`Change my sections: ${reader.links.prefs}`);
  t.push(`Unsubscribe: ${reader.links.unsubscribe}`);
  t.push(`Terms and privacy: ${reader.links.legal}`, '');
  t.push(notice, linkNote, `${publisher} · ${address}`);

  return { subject, html: html.join('\n'), text: t.join('\n') + '\n' };
}
