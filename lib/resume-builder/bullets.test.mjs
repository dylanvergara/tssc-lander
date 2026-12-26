import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compactBulletNumbers,
  compressBulletToFit,
  endsOnBrokenPhrase,
  expandBannedShorthand,
  hasBannedShorthand,
  hasThirdPersonCandidate,
  preferCompleteBullet,
  rewriteImpliedFirstPerson,
  sanitizeBullet,
  stripLeadingFirstPersonI,
  withTrailingPeriod,
} from './bullets.js';
import { ensureFittedPeriod, fitBulletToOneLine } from './fit.js';
import { bulletFitsOneLine } from './measure.js';
import { GENERATE_SYSTEM, REVISE_SYSTEM, TIGHTEN_SYSTEM } from './prompts.js';
import { tightenBullets } from './tighten.js';

const DANGLING_ENDINGS = ['for', 'with', 'to', 'of', 'in', 'on', 'at', 'a', 'an', 'the', 'and', 'while', 'via', '&'];
const MANGLED_FRAGMENTS = [
  'via door 65% 25% 10% team avg.',
  '25% on 10% team avg.',
  'posting 10%.',
  '& eliminate.',
  'while 3-5.',
];

test('a bullet that already fits keeps its words', () => {
  const input = 'Closed 4 deals for account executives and hit quota';
  assert.equal(bulletFitsOneLine(input), true);
  assert.equal(compressBulletToFit(input), input);
});

test('over-length bullets compress with allowed abbreviations and never end on for account', () => {
  const clippedByWords = 'Owned outbound for the east pod and sent 30 emails plus 4 meetings daily for account executives';
  const out = compressBulletToFit(clippedByWords);
  assert.match(out, /\bAEs\b/);
  assert.match(out, /\b30\b/);
  assert.match(out, /\b4\b/);
  assert.equal(out.includes('for account executives') || out.includes('for AEs'), true);
  assert.equal(endsOnBrokenPhrase(out), false);

  const crowded = 'Sent approximately 30 emails and booked 4 meetings per day for account executives, beating the team average versus 2 per day, and coached Sales Development Representatives and Business Development Representatives who sent 120 emails per week and 400 per month';
  const long = compressBulletToFit(crowded);
  for (const token of ['30', '4', '2', '120', '400', 'AEs', 'SDRs', 'BDRs', '/day', '/wk', '/mo', 'average', 'vs.', '~', '&']) {
    assert.equal(long.includes(token), true, token);
  }
  assert.equal(/\bavg\b/.test(long), false, long);
  assert.equal(/\bhrs?\b/.test(long), false, long);
  assert.equal(long.includes('for account'), false);
  assert.equal(endsOnBrokenPhrase(long), false);
  for (const ending of DANGLING_ENDINGS) {
    assert.equal(new RegExp(`(?:^|\\s)${ending.replace('&', '\\&')}$`, 'i').test(long), false, ending);
  }
  for (const fragment of MANGLED_FRAGMENTS) {
    assert.equal(long.includes(fragment.replace(/\.$/, '')), false, fragment);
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
  assert.match(out.text, /average/);
  assert.equal(/\bavg\b/.test(out.text), false, out.text);
  for (const n of ['30', '4', '2']) assert.equal(out.text.includes(n), true, n);
  assert.equal(out.text.includes('for account'), false);
  assert.equal(endsOnBrokenPhrase(out.text), false);
  assert.match(out.text, /Generated pipeline/);
  assert.match(out.text, /booking 4 meetings/);
});

test('local fit never chops a bullet into broken fragments', () => {
  const input =
    'Generated 3-5 daily appointments via door-knocking while posting a 65% close rate versus a 25% team average and 10% company average';
  const out = fitBulletToOneLine(input);
  assert.match(out, /3-5/);
  assert.match(out, /65%/);
  assert.match(out, /25%/);
  assert.match(out, /10%/);
  assert.match(out, /door-knocking/);
  assert.match(out, /appointments/);
  assert.equal(/\bappts?\b/.test(out), false, out);
  for (const fragment of MANGLED_FRAGMENTS) {
    assert.notEqual(out.replace(/[.]+$/, ''), fragment.replace(/[.]+$/, ''));
    assert.equal(out.includes(fragment.replace(/\.$/, '')), false, fragment);
  }
  assert.equal(endsOnBrokenPhrase(out), false);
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
  assert.equal(endsOnBrokenPhrase('Closed deals &'), true);
  assert.equal(endsOnBrokenPhrase('Hit quota posting'), true);
  assert.equal(endsOnBrokenPhrase('Booked 4 meetings /day for AEs'), false);
});

test('sanitize keeps the full grammatical bullet instead of slicing words', () => {
  const piece = 'Reviewed pipeline health with the regional manager';
  const input = `${Array.from({ length: 8 }, () => piece).join('. ')} for account executives`;
  const out = sanitizeBullet(input);
  assert.equal(out.includes('Reviewed pipeline health'), true);
  assert.equal(out.includes('for account executives') || out.includes('for AEs'), true);
  assert.equal(endsOnBrokenPhrase(out), false);
  assert.equal(/for account$/i.test(out), false);
  assert.match(out, /[A-Za-z0-9]$/);
});

test('bullets stay implied first-person past tense, end with a period, and fit 555px', () => {
  const rewritten = rewriteImpliedFirstPerson('Earned 50+ 5-star Google reviews naming the rep directly');
  assert.equal(rewritten, 'Earned 50+ 5-star Google reviews naming me directly');
  assert.equal(hasThirdPersonCandidate(rewritten), false);
  assert.equal(hasThirdPersonCandidate('Closed 12 deals as the candidate'), true);
  assert.equal(hasThirdPersonCandidate('Trained 12 new servers as the manager'), true);
  assert.equal(hasThirdPersonCandidate('Covered peak sections as the bartender'), true);

  const fitted = ensureFittedPeriod('Earned 50+ 5-star Google reviews naming the candidate directly');
  assert.equal(fitted.endsWith('.'), true);
  assert.match(fitted, /naming me directly/);
  assert.equal(/the candidate/i.test(fitted), false);
  assert.equal(/the rep/i.test(fitted), false);
  assert.equal(bulletFitsOneLine(fitted), true);
  assert.equal(withTrailingPeriod('Closed 4 deals').endsWith('.'), true);
  assert.equal(sanitizeBullet('Earned 50+ 5-star Google reviews naming the employee directly').includes('the employee'), false);
});

test('sanitize converts spelled-out numbers and percent to compact digits', () => {
  assert.equal(compactBulletNumbers('Led three crews of five across twenty sites'), 'Led 3 crews of 5 across 20 sites');
  assert.equal(sanitizeBullet('Held 99.8 percent pick accuracy across a two year safety streak.'), 'Held 99.8% pick accuracy across a 2 year safety streak.');
  assert.equal(sanitizeBullet('Promoted six servers after twenty months on the floor.'), 'Promoted 6 servers after 20 months on the floor.');
  assert.equal(sanitizeBullet('Closed 4 deals for account executives and hit quota'), 'Closed 4 deals for account executives and hit quota');
  assert.equal(compactBulletNumbers('Worked at Four Seasons and Five Guys'), 'Worked at Four Seasons and Five Guys');
  assert.equal(compactBulletNumbers('Opened Seven Eleven near Three Rivers'), 'Opened Seven Eleven near Three Rivers');
});

test('rank phrases compact to #1 and standalone percent stays a word', () => {
  assert.equal(
    compactBulletNumbers('Ranked number one out of 5 site managers based on safety, schedule, and budget results.'),
    'Ranked #1 out of 5 site managers based on safety, schedule, and budget results.',
  );
  assert.equal(compactBulletNumbers('Ranked number 1 out of 5 site managers.'), 'Ranked #1 out of 5 site managers.');
  assert.equal(compactBulletNumbers('Finished number two among 8 managers.'), 'Finished #2 among 8 managers.');
  assert.equal(compactBulletNumbers('Placed number three overall.'), 'Placed #3 overall.');
  assert.equal(sanitizeBullet('Ranked number one out of 5 site managers based on safety, schedule, and budget results.'), 'Ranked #1 out of 5 site managers based on safety, schedule, and budget results.');
  assert.equal(compactBulletNumbers('Held 99.8 percent pick accuracy.'), 'Held 99.8% pick accuracy.');
  assert.equal(compactBulletNumbers('Kept 10-15 percent under budget.'), 'Kept 10-15% under budget.');
  assert.equal(compactBulletNumbers('Kept 10 to 15 percent under budget.'), 'Kept 10-15% under budget.');
  assert.equal(compactBulletNumbers('Stayed in the top percent of site managers.'), 'Stayed in the top percent of site managers.');
  assert.equal(sanitizeBullet('Stayed in the top percent of site managers.'), 'Stayed in the top percent of site managers.');
  assert.match(GENERATE_SYSTEM, /#1, #2, and #3/);
  assert.match(GENERATE_SYSTEM, /number one/);
});

test('leading I is stripped so bullets start with the past-tense verb', () => {
  assert.equal(stripLeadingFirstPersonI('I established a referral program.'), 'Established a referral program.');
  assert.equal(stripLeadingFirstPersonI('I closed $1.2M in new revenue.'), 'Closed $1.2M in new revenue.');
  assert.equal(sanitizeBullet('I established a referral program that booked 12 inspections weekly.'), 'Established a referral program that booked 12 inspections weekly.');
  assert.equal(sanitizeBullet('Established a referral program that booked 12 inspections weekly.'), 'Established a referral program that booked 12 inspections weekly.');
  assert.equal(/^I\s+/i.test(sanitizeBullet('I established weekly inspections.')), false);
});

test('duration hr shorthand expands to hour or hours and leaves HR untouched', () => {
  assert.equal(expandBannedShorthand('Worked 40hr/wk managing 5 techs.'), 'Worked 40 hours/wk managing 5 technicians.');
  assert.equal(expandBannedShorthand('8hr'), '8 hours');
  assert.equal(expandBannedShorthand('1hr'), '1 hour');
  assert.equal(expandBannedShorthand('1.5hr'), '1.5 hours');
  assert.equal(expandBannedShorthand('40 hrs'), '40 hours');
  assert.equal(expandBannedShorthand('Worked 8hr shifts'), 'Worked 8-hour shifts');
  assert.equal(expandBannedShorthand('Led 1.5hr workshop'), 'Led 1.5-hour workshop');
  assert.equal(expandBannedShorthand('1hr onboarding'), '1-hour onboarding');
  assert.equal(expandBannedShorthand('8hr shifts'), '8-hour shifts');
  assert.equal(expandBannedShorthand('1.5hr workshop'), '1.5-hour workshop');
  assert.equal(
    expandBannedShorthand('Partnered with HR to onboard 12 new hires'),
    'Partnered with HR to onboard 12 new hires',
  );
  assert.equal(hasBannedShorthand('Partnered with HR to onboard 12 new hires'), false);
  assert.equal(expandBannedShorthand('HR department'), 'HR department');
});

test('generate and tighten prompts demand a finished line and distinct facts', () => {
  for (const prompt of [GENERATE_SYSTEM, TIGHTEN_SYSTEM]) {
    assert.match(prompt, /complete grammatical sentence|complete, grammatically finished phrase/);
    assert.match(prompt, /Never cut off mid-phrase|Never chop words/);
    assert.match(prompt, /dangling preposition, article, or adjective/);
    assert.equal(prompt.includes('\u2014'), false);
    assert.equal(prompt.includes('\u00B7'), false);
  }
  assert.match(GENERATE_SYSTEM, /4 distinct bullets/);
  assert.match(GENERATE_SYSTEM, /Never mix targets with actuals/);
  assert.match(GENERATE_SYSTEM, /explicit timeframes/);
  assert.match(GENERATE_SYSTEM, /6\.0" width/);
  assert.match(GENERATE_SYSTEM, /AEs, SDRs, BDRs/);
  assert.match(GENERATE_SYSTEM, /Never chop words off the end or delete words from the middle/);
  assert.match(GENERATE_SYSTEM, /100\+ hours of appointments/);
  assert.match(TIGHTEN_SYSTEM, /Preserve ALL numbers and data points/);
  assert.match(TIGHTEN_SYSTEM, /Never swap a daily figure for a weekly/);
  assert.match(TIGHTEN_SYSTEM, /Preserve actual results as actuals and targets as targets/);
  assert.match(TIGHTEN_SYSTEM, /Never chop, slice, or drop words into a fragment/);
  assert.match(TIGHTEN_SYSTEM, /78 to 86/);
  assert.match(GENERATE_SYSTEM, /75 to 86 characters/);
  assert.match(REVISE_SYSTEM, /Honor the full feedback history|full feedback history/);
});
