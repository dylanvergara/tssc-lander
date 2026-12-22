import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { endsOnBrokenPhrase } from './bullets.js';
import { fitBulletToOneLine, fitGeneratedBullets } from './fit.js';
import { produceFittedBullets } from './generate.js';
import { bulletFitsOneLine, measureBulletWidthPx } from './measure.js';
import { GENERATE_SYSTEM, REVISE_SYSTEM, TIGHTEN_SYSTEM } from './prompts.js';

const OVER_LIMIT = [
  'Generated pipeline for account executives by sending approximately 30 emails per day and booking 4 meetings per week versus a team average of 2 per month',
  'Closed 18 enterprise deals totaling $1.2M in new ARR while ranking in the top 10 percent of the 40-person sales organization for 3 consecutive quarters',
  'Built and managed a 12-person SDR team that booked 180 qualified meetings per month and grew pipeline by 42 percent year over year',
  'Earned 50 named 5-star Google reviews of the dealership total of 300 reviews while ranking first among 12 sales reps for the quarter',
];

const FITTED = [
  'Generated pipeline for AEs: ~30 emails/day & 4 meetings/wk vs team avg of 2/mo',
  'Closed 18 deals for $1.2M ARR, ranking top 10% of 40-person sales org for 3 qtrs',
  'Built a 12-person SDR team, booked 180 meetings/mo & grew pipeline 42% YoY',
  'Earned 50 named 5-star Google reviews, 17% of the dealership 300 total',
];

function assertFittedSet(bullets) {
  assert.equal(bullets.length, 4);
  for (const bullet of bullets) {
    assert.equal(bulletFitsOneLine(bullet), true, `${Math.round(measureBulletWidthPx(bullet))}px ${bullet}`);
    assert.equal(endsOnBrokenPhrase(bullet), false, bullet);
    assert.equal(bullet.endsWith('.'), true, bullet);
    assert.equal(measureBulletWidthPx(bullet) <= 555, true, bullet);
    assert.equal(bullet.includes('\u2014'), false);
    assert.equal(bullet.includes('\u00B7'), false);
  }
}

test('local fit rewrites over-limit bullets into complete one-line sentences', () => {
  for (const input of OVER_LIMIT) {
    assert.equal(bulletFitsOneLine(input), false, input);
    const out = fitBulletToOneLine(input);
    assert.equal(bulletFitsOneLine(out), true, `${Math.round(measureBulletWidthPx(out))}px ${out}`);
    assert.equal(endsOnBrokenPhrase(out), false, out);
    for (const number of input.match(/\d+(?:\.\d+)?/g) || []) {
      assert.equal(out.includes(number), true, `${number} missing from ${out}`);
    }
  }
});

test('generate automatically tightens over-limit bullets before returning them', async () => {
  const calls = [];
  const grok = async (opts) => {
    calls.push(opts.schemaName);
    if (opts.schemaName === 'resume_bullets') return { bullets: OVER_LIMIT };
    const original = JSON.parse(opts.user).bullets[0];
    const index = OVER_LIMIT.indexOf(original);
    return { bullets: [FITTED[index] || FITTED[0]] };
  };

  const fitted = await produceFittedBullets({
    role: { title: 'Account Executive', roleType: 'sales' },
    history: [],
    grok,
  });
  assert.equal(calls[0], 'resume_bullets');
  assert.equal(calls.filter((name) => name === 'tightened_bullets').length >= 1, true);
  assertFittedSet(fitted.map((item) => item.text));
  assert.equal(fitted.every((item) => item.fits), true);
});

test('revision generate also tightens over-limit bullets and keeps comparative context', async () => {
  const grok = async (opts) => {
    if (opts.schemaName === 'resume_bullets') {
      return {
        bullets: [
          'Earned 50 named 5-star Google reviews of the company total of 300 reviews after personally greeting every guest at the door',
          ...OVER_LIMIT.slice(1),
        ],
      };
    }
    return { bullets: ['Earned 50 named 5-star Google reviews, 50 of 300 total dealership reviews'] };
  };

  const fitted = await produceFittedBullets({
    revising: true,
    role: { title: 'Host', roleType: 'non-sales' },
    history: [],
    bullets: FITTED,
    feedback: 'Keep the 50 of 300 review comparison.',
    grok,
  });
  assertFittedSet(fitted.map((item) => item.text));
  assert.match(fitted[0].text, /50/);
  assert.match(fitted[0].text, /300/);
});

test('a failed model tighten still returns bullets that fit 555px', async () => {
  const fitted = await fitGeneratedBullets(OVER_LIMIT, {
    allowModel: true,
    grok: async () => {
      throw new Error('model unavailable');
    },
  });
  assertFittedSet(fitted.map((item) => item.text));
});

test('generate route uses the fitted bullet pipeline for first drafts and revisions', () => {
  const route = readFileSync(new URL('../../app/api/resume-builder/generate/route.js', import.meta.url), 'utf8');
  assert.match(route, /produceFittedBullets/);
  assert.equal(route.includes('allowModel: false'), false);
});

test('feedback revision updates the bullets as requested', async () => {
  const current = [
    'Closed 12 roof replacements a month across the territory.',
    'Hit 150% of quota as the top rep of 4.',
    'Generated 3-5 daily appointments via door-knocking.',
    'Earned 50+ 5-star Google reviews naming the rep directly.',
  ];
  const grok = async (opts) => {
    const payload = JSON.parse(opts.user);
    if (opts.schemaName === 'resume_bullets' && payload.feedback) {
      assert.equal(payload.feedback, 'Bullet 4 should say the reviews named me directly, and other reps had far fewer.');
      assert.equal(Array.isArray(payload.bullets), true);
      return {
        bullets: [
          'Closed 12 roof replacements a month across the territory.',
          'Hit 150% of quota as the top rep of 4.',
          'Generated 3-5 daily appointments via door-knocking.',
          'Earned 50+ 5-star Google reviews naming me directly, far outpacing every other rep.',
        ],
      };
    }
    return { bullets: payload.bullets || current };
  };

  const fitted = await produceFittedBullets({
    revising: true,
    role: { title: 'Roofing Sales Rep', roleType: 'sales' },
    history: [],
    bullets: current,
    feedback: 'Bullet 4 should say the reviews named me directly, and other reps had far fewer.',
    grok,
  });
  assertFittedSet(fitted.map((item) => item.text));
  assert.match(fitted[3].text, /naming me directly/);
  assert.equal(/the rep/i.test(fitted[3].text), false);
  assert.notEqual(fitted[3].text.replace(/[.]+$/, ''), current[3].replace(/[.]+$/, ''));
});

test('generate and tighten prompts demand Big 3 context and a 555px line', () => {
  for (const prompt of [GENERATE_SYSTEM, REVISE_SYSTEM, TIGHTEN_SYSTEM]) {
    assert.match(prompt, /555px/);
    assert.match(prompt, /72-88|72 to 88/);
    assert.match(prompt, /Big 3/);
    assert.equal(prompt.includes('\u2014'), false);
    assert.equal(prompt.includes('\u00B7'), false);
  }
  assert.match(GENERATE_SYSTEM, /50 of 300 total/);
  assert.match(GENERATE_SYSTEM, /outside the user's industry/);
  assert.match(GENERATE_SYSTEM, /Always push first for quantified, Big 3 contextualized bullets/);
  assert.match(GENERATE_SYSTEM, /genuinely no creative way to quantify/);
  assert.match(TIGHTEN_SYSTEM, /Never drop "of 300 total"/);
});
