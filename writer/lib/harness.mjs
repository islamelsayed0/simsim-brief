// The writer's harness. Plain code around one model call.
// The model gets the writer instructions and two tools, web search and page reading, both run
// on the model provider's side. It returns text. This code checks that text and makes the one
// POST to the checkpoint. The model never sees the checkpoint secret and has no tool that posts.
//
// deps: {
//   callModel: async (messages) => { text, stopReason }   one full model turn, tools included
//   checkpoint: { status(): 'none'|'ready'|'held'|'sent', post(jsonText): { ok, code?, outcome? } }
//   instructions: full text of WRITER_PROMPT.md
//   today: 'Friday, November 27, 2026' in New York
//   log: (line) => void     codes only
// }
import { validateRawEdition } from './edition.mjs';

// The model is asked for JSON and nothing else. If it wraps the JSON in a code fence, unwrap it.
export function extractJson(text) {
  const t = String(text).trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(t);
  return (fenced ? fenced[1] : t).trim();
}

export async function runWriter(deps) {
  const { callModel, checkpoint, instructions, today, log } = deps;

  const status = await checkpoint.status();
  if (status !== 'none') { log(`skip edition_${status}`); return { outcome: `edition_${status}` }; }

  const messages = [{
    role: 'user',
    content: `${instructions}\n\nToday is ${today}, New York time. Write today's edition now and return only the JSON object.`,
  }];

  // Two tries at most. On a refusal the model is told the fixed code and field path only,
  // never any text that came from the web or from its own edition.
  for (let attempt = 1; attempt <= 2; attempt++) {
    const reply = await callModel(messages);
    const candidate = extractJson(reply.text);
    let refusal = null;

    const local = validateRawEdition(candidate);
    if (!local.ok) {
      refusal = local.code;
    } else {
      const posted = await checkpoint.post(JSON.stringify(local.edition));
      if (posted.ok) { log(`posted ${posted.outcome} attempt_${attempt}`); return { outcome: posted.outcome, attempts: attempt }; }
      refusal = posted.code;
    }

    const code = /^[a-z0-9_.]{1,80}$/.test(refusal ?? '') ? refusal : 'refused';
    log(`refused ${code} attempt_${attempt}`);
    if (code === 'unauthorized') return { outcome: 'unauthorized', attempts: attempt };
    messages.push({ role: 'assistant', content: reply.text || '(no text)' });
    messages.push({
      role: 'user',
      content: `The edition was refused by an automatic check. Refusal code: ${code}. Fix that field and return the complete JSON object again, and nothing else.`,
    });
  }
  return { outcome: 'refused_twice', attempts: 2 };
}
