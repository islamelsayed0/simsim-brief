// One morning run of the send script. Plain code, no model.
// Everything it touches comes in through `deps`, so the tests drive the real logic
// against a real database with a fake mailer.
//
// deps: {
//   db:        { query(text, params) } connected as the brief_send role
//   mailer:    async ({ to, subject, html, text, unsubscribeUrl }) => { kind, code? }   (see gmail.mjs)
//   sleep:     async (ms) => void
//   siteUrl:   'https://...'  no trailing slash
//   systemZone: the Mac's time zone name
//   log:       (line) => void   codes and counts only, never an address, a token or edition text
// }
import { validateEdition } from './edition.mjs';
import { renderEmail } from './render.mjs';
import { isMailbox } from './gmail.mjs';

const prefsOf = (r) => ({ ai_tech: r.ai_tech, business: r.business, world_us: r.world_us, nyc: r.nyc });
const ALL_ON = { ai_tech: true, business: true, world_us: true, nyc: true };

// Outcomes that mean the morning is healthy. Anything else is an alert.
export const HEALTHY = new Set(['ok', 'dry_run_ok', 'test_ok', 'test_already_sent', 'already_sent', 'paused', 'nobody_to_send']);

export async function runSend(deps) {
  const { db, mailer, sleep, siteUrl, log } = deps;
  const one = async (text, params) => (await db.query(text, params)).rows;
  const record = (outcome, expected = 0) => one('select brief_send.record_run($1, $2)', [outcome, expected]);

  const report = async (outcome, extra = {}) => {
    const [counts] = await one('select * from brief_send.run_report()');
    const out = { date: ctx?.edition_date ?? null, mode: ctx?.mode ?? null, outcome, healthy: HEALTHY.has(outcome), ...counts, ...extra };
    log(`run ${JSON.stringify(out)}`);
    return out;
  };

  let ctx;
  if (deps.systemZone !== 'America/New_York') return report('bad_timezone');

  [ctx] = await one(`select edition_date::text as edition_date, mode, sending_paused, has_test_recipient,
                            edition_status, content, past_cutoff, before_window, max_live_recipients,
                            publisher_name, postal_address
                       from brief_send.get_run_context()`);
  if (!ctx) return report('no_settings');

  const stop = async (outcome, expected = 0, extra = {}) => { await record(outcome, expected); return report(outcome, extra); };

  if (ctx.sending_paused) return stop('paused');
  if (ctx.edition_status === 'none') return stop('no_edition');
  if (ctx.edition_status === 'held') return stop('held');
  if (ctx.edition_status === 'sent') return report('already_sent');

  // Same rules as the checkpoint, checked again on the way out.
  const checked = validateEdition(ctx.content);
  if (!checked.ok) return stop('edition_invalid');
  const edition = checked.edition;

  const meta = { editionDate: ctx.edition_date, publisherName: ctx.publisher_name, postalAddress: ctx.postal_address };
  const links = (token) => ({
    prefs: token ? `${siteUrl}/prefs?t=${token}` : `${siteUrl}/prefs`,
    unsubscribe: token ? `${siteUrl}/unsubscribe?t=${token}` : `${siteUrl}/unsubscribe`,
    legal: `${siteUrl}/legal`,
  });

  // ---------- dry run: build everything, write nothing, send nothing ----------
  if (ctx.mode === 'dry_run') {
    const recipients = await one('select * from brief_send.list_recipients()');
    let built = 0;
    let noContent = 0;
    for (const r of recipients) {
      const email = renderEmail(edition, { first_name: r.first_name, prefs: prefsOf(r), links: links(null) }, meta);
      if (email) built++; else noContent++;
    }
    // Also prove the full four section email builds, even with nobody on the list.
    const sample = renderEmail(edition, { first_name: null, prefs: ALL_ON, links: links(null) }, meta);
    if (!sample) return stop('render_failed');
    // The sample is handed back for an optional local preview. It never goes into the log or the report.
    const out = await stop('dry_run_ok', built, { would_send: built, no_content: noContent });
    Object.defineProperty(out, 'preview', { value: sample, enumerable: false });
    return out;
  }

  // ---------- test: one email, to the owner's test address only ----------
  if (ctx.mode === 'test') {
    if (!ctx.has_test_recipient) return stop('no_test_recipient');
    const email = renderEmail(edition, { first_name: null, prefs: ALL_ON, links: links(null) }, meta);
    if (!email) return stop('render_failed');
    const [claim] = await one('select email from brief_send.claim_test()');
    if (!claim) return report('test_already_sent');
    if (!isMailbox(claim.email)) {
      await one('select brief_send.finish_test($1, $2)', ['failed', 'bad_address']);
      return stop('test_failed', 1);
    }
    const result = await mailer({ to: claim.email, ...email, subject: `[TEST] ${email.subject}`, unsubscribeUrl: null });
    if (result.kind === 'sent') {
      await one('select brief_send.finish_test($1)', ['sent']);
      return stop('test_ok', 1);
    }
    if (result.kind === 'unknown') return stop('test_unknown', 1);
    await one('select brief_send.finish_test($1, $2)', ['failed', result.code]);
    return stop('test_failed', 1);
  }

  // ---------- live ----------
  if (ctx.mode !== 'live') return stop('bad_mode');
  if (ctx.past_cutoff) return stop('past_cutoff');
  if (ctx.before_window) return stop('too_early');

  const recipients = await one('select * from brief_send.list_recipients()');
  if (recipients.length === 0) {
    const marked = await one('select brief_send.mark_edition_sent() as done');
    return stop(marked[0].done ? 'ok' : 'nobody_to_send');
  }

  // Preflight, before the first email leaves: the ceiling, and every reader's email must build.
  if (recipients.length > ctx.max_live_recipients) return stop('over_cap', recipients.length);
  for (const r of recipients) {
    try {
      renderEmail(edition, { first_name: r.first_name, prefs: prefsOf(r), links: links(null) }, meta);
    } catch {
      return stop('render_failed', recipients.length);
    }
  }

  let attempts = 0;
  let failures = 0;
  let stopped = null;

  const deliver = async (row) => {
    if (!isMailbox(row.email)) return { kind: 'failed', code: 'bad_address' };
    const email = renderEmail(edition, { first_name: row.first_name, prefs: prefsOf(row), links: links(row.token) }, meta);
    if (!email) return { kind: 'skipped', code: 'no_content' };
    return mailer({ to: row.email, ...email, unsubscribeUrl: links(row.token).unsubscribe });
  };

  const settle = async (id, result) => {
    if (result.kind === 'sent') return one('select brief_send.finish($1, $2)', [id, 'sent']);
    if (result.kind === 'skipped') return one('select brief_send.finish($1, $2, $3)', [id, 'skipped', result.code]);
    if (result.kind === 'unknown') return null; // stays as sending, never sent again
    return one('select brief_send.finish($1, $2, $3)', [id, 'failed', result.code]);
  };

  for (const r of recipients) {
    // The claim is the lock. It also checks pause, mode, hold, the clock and the reader's
    // status again at this very moment, inside the database.
    const [row] = await one('select * from brief_send.claim($1)', [r.subscriber_id]);
    if (!row) {
      const [again] = await one('select mode, sending_paused, edition_status, past_cutoff from brief_send.get_run_context()');
      if (again.sending_paused || again.mode !== 'live' || again.edition_status !== 'ready' || again.past_cutoff) {
        stopped = 'stopped_midrun';
        break;
      }
      continue; // this reader was taken by another run, or left the list
    }
    let result;
    try {
      result = await deliver(row);
    } catch {
      result = { kind: 'failed', code: 'build_error' };
    }
    await settle(r.subscriber_id, result);
    if (result.kind !== 'skipped') attempts++;
    if (result.kind === 'failed' || result.kind === 'retryable' || result.kind === 'unknown') failures++;
    if (failures >= 3 && failures / attempts > 0.2) { stopped = 'too_many_failures'; break; }
    await sleep(2000 + Math.floor(Math.random() * 1000));
  }

  // One more try, only for failures that prove nothing went out.
  if (!stopped) {
    const retry = await one('select subscriber_id from brief_send.list_retryable()');
    for (const r of retry) {
      const [row] = await one('select * from brief_send.reclaim_failed($1)', [r.subscriber_id]);
      if (!row) continue;
      let result;
      try { result = await deliver(row); } catch { result = { kind: 'failed', code: 'build_error' }; }
      // A second passing fault is final.
      if (result.kind === 'retryable') result = { kind: 'failed', code: result.code };
      await settle(r.subscriber_id, result);
      await sleep(2000 + Math.floor(Math.random() * 1000));
    }
  }

  if (stopped) return stop(stopped, recipients.length);
  await one('select brief_send.mark_edition_sent()');
  const [counts] = await one('select * from brief_send.run_report()');
  return stop(counts.failed === 0 && counts.unknown === 0 ? 'ok' : 'partial', recipients.length);
}
