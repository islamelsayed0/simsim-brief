// BUILD.md section 4: the checkpoint must refuse each of these. Same file guards the send script.
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEdition, validateRawEdition, parseStrictJson, checkUrl, LIMITS } from '../shared/edition.mjs';
import { goodEdition } from './helpers.mjs';

const refuse = (mutate, code) => {
  const e = goodEdition();
  mutate(e);
  const r = validateEdition(e);
  assert.equal(r.ok, false, `expected refusal ${code}`);
  assert.equal(r.code, code);
  assert.match(r.code, /^[a-z0-9_.]{1,80}$/, 'a refusal is a code, never content');
};

test('a good edition passes and comes back unchanged', () => {
  const r = validateEdition(goodEdition());
  assert.equal(r.ok, true);
  assert.deepEqual(r.edition, goodEdition());
});

test('missing and extra fields are refused', () => {
  refuse((e) => { delete e.greeting_line; }, 'bad_shape.root');
  refuse((e) => { e.date = '2026-01-01'; }, 'bad_shape.root');
  refuse((e) => { e.top_story.extra = 'x'; }, 'bad_shape.top_story');
  refuse((e) => { delete e.sections.nyc; }, 'bad_shape.sections');
  refuse((e) => { e.sections.sports = { glance: 'x', stories: [] }; }, 'bad_shape.sections');
  refuse((e) => { e.sections.nyc.stories[0].why = 'x'; }, 'bad_shape.sections.nyc.stories.0');
  refuse((e) => { e.sections.nyc.stories = 'none'; }, 'bad_shape.sections.nyc.stories');
});

test('a section name outside the four is refused', () => {
  refuse((e) => { e.top_story.section = 'sports'; }, 'bad_section.top_story.section');
});

test('markup, line breaks, control and hidden characters are refused', () => {
  refuse((e) => { e.top_story.headline = 'Hello <b>world</b>'; }, 'bad_char.top_story.headline');
  refuse((e) => { e.top_story.body = 'a > b'; }, 'bad_char.top_story.body');
  refuse((e) => { e.greeting_line = 'line one\nline two'; }, 'bad_char.greeting_line');
  refuse((e) => { e.greeting_line = 'tab\there'; }, 'bad_char.greeting_line');
  refuse((e) => { e.sections.nyc.glance = 'zero\u200bwidth'; }, 'bad_char.sections.nyc.glance');
  refuse((e) => { e.sections.nyc.glance = 'override\u202e'; }, 'bad_char.sections.nyc.glance');
  refuse((e) => { e.sections.nyc.glance = 'sep\u2028'; }, 'bad_char.sections.nyc.glance');
  refuse((e) => { e.top_story.source_name = 7; }, 'not_text.top_story.source_name');
});

test('empty and padded text is refused', () => {
  refuse((e) => { e.top_story.headline = ''; }, 'empty.top_story.headline');
  refuse((e) => { e.top_story.headline = '   '; }, 'padded.top_story.headline');
  refuse((e) => { e.sections.ai_tech.glance = ''; }, 'empty.sections.ai_tech.glance');
});

test('every length limit is enforced, counted in characters', () => {
  const over = (n) => 'x'.repeat(n + 1);
  refuse((e) => { e.top_story.headline = over(LIMITS.headline); }, 'too_long.top_story.headline');
  refuse((e) => { e.top_story.body = over(LIMITS.top_body); }, 'too_long.top_story.body');
  refuse((e) => { e.top_story.why_it_matters = over(LIMITS.why_it_matters); }, 'too_long.top_story.why_it_matters');
  refuse((e) => { e.top_story.source_name = over(LIMITS.source_name); }, 'too_long.top_story.source_name');
  refuse((e) => { e.greeting_line = over(LIMITS.greeting_line); }, 'too_long.greeting_line');
  refuse((e) => { e.sections.nyc.glance = over(LIMITS.glance); }, 'too_long.sections.nyc.glance');
  refuse((e) => { e.sections.nyc.stories[1].body = over(LIMITS.story_body); }, 'too_long.sections.nyc.stories.1.body');
  // Exactly at the limit is fine, and an emoji counts as one character.
  const e = goodEdition();
  e.top_story.headline = '😀'.repeat(LIMITS.headline);
  assert.equal(validateEdition(e).ok, true);
});

test('only plain https links to a named host pass', () => {
  const bad = [
    'http://www.example.com/a', 'ftp://example.com/a', 'https://', 'https:///nohost', 'javascript:alert(1)',
    'https://user@example.com/a', 'https://user:pw@example.com/a', 'https://example.com:8443/a',
    'https://127.0.0.1/a', 'https://[::1]/a', 'https://localhost/a', 'https://xn--pple-43d.com/a',
    'https://exämple.com/a', 'https://example.com/a b', 'https://example.com/a"b', "https://example.com/a'b",
    'https://example.com/<x>', 'https://example.com\\@evil.com/', 'https://EXAMPLE.com/a', 'https://example.123/a',
    `https://example.com/${'a'.repeat(500)}`, '', 'https://example.com./a',
  ];
  for (const u of bad) assert.equal(checkUrl(u, 'u').ok, false, `should refuse ${u}`);
  for (const u of ['https://www.reuters.com/world/a-story-2026-11-27/', 'https://apnews.com/article/abc?x=1&y=2#top', 'https://www1.nyc.gov/site/page.page']) {
    assert.equal(checkUrl(u, 'u').ok, true, `should accept ${u}`);
  }
  refuse((e) => { e.sections.nyc.stories[0].source_url = 'https://user@evil.example/a'; }, 'bad_url.sections.nyc.stories.0.source_url');
});

test('story counts are enforced', () => {
  refuse((e) => { e.sections.nyc.stories.push(e.sections.nyc.stories[0], e.sections.nyc.stories[0]); }, 'too_many.sections.nyc.stories');
  const three = goodEdition();
  three.sections.nyc.stories.push(three.sections.nyc.stories[0]);
  assert.equal(validateEdition(three).ok, true, 'three stories in a section is the cap');
  refuse((e) => { for (const k of ['ai_tech', 'world_us', 'nyc']) { e.sections[k].stories = []; e.sections[k].glance = ''; } }, 'too_few.sections');
  const one = goodEdition();
  one.sections.nyc.stories.pop();
  assert.equal(validateEdition(one).ok, true, 'one story in a section is allowed');
});

test('raw body: size on bytes, valid JSON, no duplicate keys', () => {
  assert.equal(validateRawEdition(JSON.stringify(goodEdition())).ok, true);
  assert.equal(validateRawEdition('not json').code, 'bad_json');
  assert.equal(validateRawEdition('').code, 'bad_json');
  assert.equal(validateRawEdition(Buffer.from([0xff, 0xfe, 0x7b])).code, 'bad_json');
  assert.equal(validateRawEdition(JSON.stringify(goodEdition()) + ' '.repeat(61 * 1024)).code, 'too_large');
  assert.equal(validateRawEdition('[1,2]').code, 'bad_shape.root');
  const dup = JSON.stringify(goodEdition()).replace('{"greeting_line"', '{"greeting_line":"first","greeting_line"');
  assert.equal(validateRawEdition(dup).code, 'bad_json');
  assert.throws(() => parseStrictJson('{"a":1,"a":2}'));
  assert.throws(() => parseStrictJson('{"a":1} x'));
  assert.deepEqual(parseStrictJson(' {"a":[1,true,null,"s\\n"],"b":{"c":-1.5e2}} '), { a: [1, true, null, 's\n'], b: { c: -150 } });
});
