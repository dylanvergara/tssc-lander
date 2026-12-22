import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compressBulletToFit,
  endsOnBrokenPhrase,
  hasThirdPersonCandidate,
  preferCompleteBullet,
  rewriteImpliedFirstPerson,
  sanitizeBullet,
  withTrailingPeriod,
} from './bullets.js';
import { ensureFittedPeriod } from './fit.js';
import { bulletFitsOneLine } from './measure.js';
import { RESUME_BUILDER_LIMITS } from './limits.js';
import { GENERATE_SYSTEM, REGENERATE_SYSTEM, TIGHTEN_SYSTEM } from './prompts.js';
import { tightenBullets } from './tighten.js';

const DANGLING_ENDINGS = ['for', 'with', 'to', 'of', 'in', 'on', 'at', 'a', 'an', 'the', 'and', 'while'];

test('a bullet that already fits keeps its words', () => {
  const input = 'Closed 4 deals for account executives and hit quota';
  assert.equal(bulletFitsOneLine(input), true);
  assert.equal(compressBulletToFit(input), input);
});

test('over-length bullets compress with abbreviations and never end on for account', () => {
  const clippedByWords = 'Owned outbound for the east pod and sent 30 emails plus 4 meetings daily for account executives';
  const out = compressBulletToFit(clippedByWords);
  assert.match(out, /\bAEs\b/);
  assert.match(out, /\b30\b/);
  assert.match(out, /\b4\b/);
  assert.equal(out.includes('for account'), false);
  assert.equal(endsOnBrokenPhrase(out), false);
  assert.equal(bulletFitsOneLine(out), true);

  const crowded = 'Sent approximately 30 emails and booked 4 meetings per day for account executives, beating the team average versus 2 per day, and coached Sales Development Representatives and Business Development Representatives who sent 120 emails per week and 400 per month';
  const long = compressBulletToFit(crowded);
  for (const token of ['30', '4', '2', '120', '400', 'AEs', 'SDRs', 'BDRs', '/day', '/wk', '/mo', 'avg', 'vs.', '~', '&']) {
    assert.equal(long.includes(token), true, token);
  }
  assert.equal(long.includes('for account'), false);
  assert.equal(endsOnBrokenPhrase(long), false);
  for (const ending of DANGLING_ENDINGS) {
    assert.equal(new RegExp(`\\b${ending}$`, 'i').test(long), false, ending);
  }
});

test('local tighten rewrites by abbreviation and does not chop a trailing phrase', async () => {
  const input = 'Generated pipeline for account executives by sending approximately 30 emails per day and booking 4 meetings per week versus a team average of 2 per month';
  const [out] = await tightenBullets([input], { allowModel: false });
  assert.match(out.text, /\bAEs\b/);
  assert.match(out.text, /\/day/);
  assert.match(out.text, /\/wk/);
  assert.match(out.text, /\/mo/);
  assert.match(out.text, /~/);
  assert.match(out.text, /vs\./);
  assert.match(out.text, /avg/);
  for (const n of ['30', '4', '2']) assert.equal(out.text.includes(n), true, n);
  assert.equal(out.text.includes('for account'), false);
  assert.equal(endsOnBrokenPhrase(out.text), false);
});

test('a broken model ending is discarded in favor of the complete bullet', () => {
  const previous = 'Owned outbound for the east pod and sent 30 emails plus 4 meetings daily for account executives';
  const kept = preferCompleteBullet(previous, 'Owned outbound for the east pod and sent 30 emails plus 4 meetings daily for account');
  assert.match(kept, /\bAEs\b/);
  assert.equal(/for account$/.test(kept), false);
  assert.equal(endsOnBrokenPhrase(kept), false);
  assert.equal(endsOnBrokenPhrase('Booked meetings for account'), true);
  assert.equal(endsOnBrokenPhrase('Sent emails for'), true);
  assert.equal(endsOnBrokenPhrase('Owned a'), true);
  assert.equal(endsOnBrokenPhrase('Booked 4 meetings /day for AEs'), false);
});

test('the hard character cap does not end mid-phrase', () => {
  const piece = 'Reviewed pipeline health with the regional manager';
  const input = `${Array.from({ length: 8 }, () => piece).join('. ')} for account executives`;
  const out = sanitizeBullet(input);
  assert.ok(out.length <= RESUME_BUILDER_LIMITS.maxBulletChars);
  assert.ok(out.length > 40);
  assert.equal(endsOnBrokenPhrase(out), false);
  assert.equal(/for account$/i.test(out), false);
  assert.match(out, /[A-Za-z0-9]$/);
});

test('bullets stay implied first-person past tense, end with a period, and fit 555px', () => {
  const rewritten = rewriteImpliedFirstPerson('Earned 50+ 5-star Google reviews naming the rep directly');
  assert.equal(rewritten, 'Earned 50+ 5-star Google reviews naming me directly');
  assert.equal(hasThirdPersonCandidate(rewritten), false);
  assert.equal(hasThirdPersonCandidate('Closed 12 deals as the candidate'), true);

  const fitted = ensureFittedPeriod('Earned 50+ 5-star Google reviews naming the candidate directly');
  assert.equal(fitted.endsWith('.'), true);
  assert.match(fitted, /naming me directly/);
  assert.equal(/the candidate/i.test(fitted), false);
  assert.equal(/the rep/i.test(fitted), false);
  assert.equal(bulletFitsOneLine(fitted), true);
  assert.equal(withTrailingPeriod('Closed 4 deals').endsWith('.'), true);
  assert.equal(sanitizeBullet('Earned 50+ 5-star Google reviews naming the employee directly').includes('the employee'), false);
});

test('generate and tighten prompts demand a finished line and distinct facts', () => {
  for (const prompt of [GENERATE_SYSTEM, TIGHTEN_SYSTEM, REGENERATE_SYSTEM]) {
    assert.match(prompt, /complete, grammatically finished phrase/);
    assert.match(prompt, /Never cut off mid-phrase/);
    assert.match(prompt, /dangling preposition, article, or adjective/);
    assert.equal(prompt.includes('\u2014'), false);
    assert.equal(prompt.includes('\u00B7'), false);
  }
  assert.match(GENERATE_SYSTEM, /distinct angle or impact/);
  assert.match(GENERATE_SYSTEM, /30 emails and 4 meetings\/day/);
  assert.match(GENERATE_SYSTEM, /Sent 30-35 emails and booked 3-5 meetings/);
  assert.match(GENERATE_SYSTEM, /exact time cadence/);
  assert.match(GENERATE_SYSTEM, /Never swap a daily goal for a weekly goal/);
  assert.match(GENERATE_SYSTEM, /6\.0" width/);
  assert.match(GENERATE_SYSTEM, /AEs, SDRs, BDRs/);
  assert.match(TIGHTEN_SYSTEM, /preserve ALL numbers and data points/i);
  assert.match(TIGHTEN_SYSTEM, /Never swap a daily figure for a weekly/);
  assert.match(TIGHTEN_SYSTEM, /do not rewrite a target range/i);
});
