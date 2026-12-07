#!/usr/bin/env node
// Entry point for the 3:00 AM writer run. Meant for a clean cloud runner with three secrets
// and nothing else on the machine: no files of the owner's, no connectors, no memory.
//
//   ANTHROPIC_API_KEY     pays for the model call
//   CHECKPOINT_URL        https address of the checkpoint
//   CHECKPOINT_SECRET     sent in a header by this code, never shown to the model
//   WRITER_MODEL          the model id to use (required, no default, so it is always a choice)
//
// Optional: WRITER_MAX_SEARCHES (default 25), WRITER_MAX_FETCHES (default 30),
// WRITER_MAX_TOKENS (default 8000), WRITER_TIMEOUT_MS (default 900000),
// WRITER_SEARCH_TOOL and WRITER_FETCH_TOOL (tool versions), WRITER_BETA (beta header).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runWriter } from '../lib/harness.mjs';

const here = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
const log = (line) => console.log(`${new Date().toISOString()} ${line}`);
const need = (k) => { if (!env[k]) { log(`fatal missing_${k.toLowerCase()}`); process.exit(2); } return env[k]; };

const apiKey = need('ANTHROPIC_API_KEY');
const checkpointUrl = need('CHECKPOINT_URL');
const checkpointSecret = need('CHECKPOINT_SECRET');
const model = need('WRITER_MODEL');
if (!/^https:\/\//.test(checkpointUrl)) { log('fatal bad_checkpoint_url'); process.exit(2); }

const deadline = Date.now() + Number(env.WRITER_TIMEOUT_MS || 900000);
const tools = [
  { type: env.WRITER_SEARCH_TOOL || 'web_search_20250305', name: 'web_search', max_uses: Number(env.WRITER_MAX_SEARCHES || 25) },
  { type: env.WRITER_FETCH_TOOL || 'web_fetch_20250910', name: 'web_fetch', max_uses: Number(env.WRITER_MAX_FETCHES || 30) },
];

// One model turn. Search and page reading run on the provider's side, so a long turn can pause
// and has to be continued. Only the text of the final answer is returned.
async function callModel(messages) {
  const convo = [...messages];
  for (let hop = 0; hop < 8; hop++) {
    const left = deadline - Date.now();
    if (left <= 0) throw new Error('timeout');
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-beta': env.WRITER_BETA || 'web-fetch-2025-09-10',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ model, max_tokens: Number(env.WRITER_MAX_TOKENS || 8000), tools, messages: convo }),
      signal: AbortSignal.timeout(Math.min(left, 600000)),
    });
    if (!res.ok) throw new Error(`model_${res.status}`);
    const data = await res.json();
    if (data.stop_reason === 'pause_turn') { convo.push({ role: 'assistant', content: data.content }); continue; }
    // The answer is the text that comes after the last tool block. Notes the model wrote
    // between searches are dropped.
    const blocks = data.content || [];
    let last = -1;
    blocks.forEach((b, i) => { if (b.type !== 'text') last = i; });
    const text = blocks.slice(last + 1).map((b) => b.text).join('');
    return { text, stopReason: data.stop_reason };
  }
  throw new Error('too_many_pauses');
}

const headers = { 'x-brief-checkpoint-secret': checkpointSecret };
const checkpoint = {
  async status() {
    const res = await fetch(checkpointUrl, { headers, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`checkpoint_${res.status}`);
    return (await res.json()).status;
  },
  async post(jsonText) {
    const res = await fetch(checkpointUrl, {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: jsonText, signal: AbortSignal.timeout(20000),
    });
    if (res.status === 401) return { ok: false, code: 'unauthorized' };
    const j = await res.json().catch(() => ({}));
    return res.ok && j.ok ? { ok: true, outcome: j.outcome } : { ok: false, code: j.code || `checkpoint_${res.status}` };
  },
};

const today = new Intl.DateTimeFormat('en-US', {
  weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York',
}).format(new Date());

runWriter({ callModel, checkpoint, instructions: readFileSync(join(here, '..', 'WRITER_PROMPT.md'), 'utf8'), today, log }).then(
  (r) => { log(`done ${r.outcome}`); process.exit(['saved', 'exists', 'edition_ready', 'edition_sent', 'edition_held'].includes(r.outcome) ? 0 : 1); },
  (err) => { log(`fatal ${/^[a-z0-9_]{1,40}$/.test(err?.message ?? '') ? err.message : 'crashed'}`); process.exit(2); },
);
