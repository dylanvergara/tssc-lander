import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GENERATE_SYSTEM,
  INTERVIEW_SYSTEM,
  PARSE_SYSTEM,
  REVISE_SYSTEM,
  TIGHTEN_SYSTEM,
  ULTRA_COMPACT_SYSTEM,
} from './prompts.js';
import { replaceBrandPunctuation, sanitizeModelTree } from './punctuation.js';

const EM = '\u2014';
const DOT = '\u00B7';

test('spaced em dashes become commas and ranges become hyphens', () => {
  assert.equal(replaceBrandPunctuation(`Closed deals ${EM} ranked first`), 'Closed deals, ranked first');
  assert.equal(replaceBrandPunctuation(`2019${EM}2021`), '2019-2021');
  assert.equal(replaceBrandPunctuation(`2019 ${EM} 2021`), '2019-2021');
  assert.equal(replaceBrandPunctuation(`remotely${EM}hitting`), 'remotely-hitting');
});

test('en dash numeric ranges become ASCII hyphens', () => {
  assert.equal(replaceBrandPunctuation('15\u201325'), '15-25');
  assert.equal(replaceBrandPunctuation('2019\u20132021'), '2019-2021');
  assert.equal(replaceBrandPunctuation('$1,500\u2013$2,500'), '$1,500-$2,500');
});

test('every resume builder prompt forbids em dashes and interpuncts', () => {
  for (const prompt of [PARSE_SYSTEM, INTERVIEW_SYSTEM, GENERATE_SYSTEM, TIGHTEN_SYSTEM, ULTRA_COMPACT_SYSTEM, REVISE_SYSTEM]) {
    assert.match(prompt, /em dash \(U\+2014\)/);
    assert.match(prompt, /interpunct \(U\+00B7\)/);
    assert.equal(prompt.includes(EM), false);
    assert.equal(prompt.includes(DOT), false);
  }
});

test('interpuncts become pipes', () => {
  assert.equal(replaceBrandPunctuation(`Sales ${DOT} Coaching`), 'Sales | Coaching');
  assert.equal(replaceBrandPunctuation(`Sales${DOT}Coaching`), 'Sales | Coaching');
});

test('model JSON trees are cleaned before they reach the user', () => {
  const cleaned = sanitizeModelTree({
    message: `What was the quota ${EM} and where did you rank?`,
    questions: [`Rank ${DOT} quota?`],
    bullets: [`Set meetings ${EM} booked 10 a week`],
    readyToGenerate: true,
  });
  assert.equal(cleaned.message, 'What was the quota, and where did you rank?');
  assert.deepEqual(cleaned.questions, ['Rank | quota?']);
  assert.deepEqual(cleaned.bullets, ['Set meetings, booked 10 a week']);
  assert.equal(cleaned.readyToGenerate, true);
  assert.equal(JSON.stringify(cleaned).includes(EM), false);
  assert.equal(JSON.stringify(cleaned).includes(DOT), false);
});
