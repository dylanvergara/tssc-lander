import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { endsOnBrokenPhrase } from './bullets.js';
import { fitBulletToOneLine, fitGeneratedBullets, needsBulletRewrite } from './fit.js';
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
  'Generated pipeline for AEs: ~30 emails/day & 4 meetings/wk vs team avg of 2/mo.',
  'Closed 18 deals for $1.2M ARR, ranking top 10% of 40-person sales org for 3 qtrs.',
  'Built a 12-person SDR team, booked 180 meetings/mo & grew pipeline 42% YoY.',
  'Earned 50 named 5-star Google reviews, 17% of the dealership 300 total.',
];

const MANGLED_FRAGMENTS = [
  'via door 65% 25% 10% team avg.',
  '25% on 10% team avg.',
  'posting 10%.',
  '& eliminate.',
  'while 3-5.',
];

function rewriteFor(original) {
  const text = String(original || '');
  if (/50/.test(text) && /300/.test(text)) return FITTED[3];
  if (/180/.test(text) || /42/.test(text)) return FITTED[2];
  if (/1\.2M/.test(text) || /18/.test(text)) return FITTED[1];
  if (/30/.test(text) && /4/.test(text)) return FITTED[0];
  return FITTED[0];
}

function assertFittedSet(bullets) {
  assert.equal(bullets.length, 4);
  for (const bullet of bullets) {
    assert.equal(bulletFitsOneLine(bullet), true, `${Math.round(measureBulletWidthPx(bullet))}px ${bullet}`);
    assert.equal(endsOnBrokenPhrase(bullet), false, bullet);
    assert.equal(bullet.endsWith('.'), true, bullet);
    assert.equal(measureBulletWidthPx(bullet) <= 555, true, bullet);
    assert.equal(bullet.includes('\u2014'), false);
    assert.equal(bullet.includes('\u00B7'), false);
    for (const fragment of MANGLED_FRAGMENTS) {
      assert.notEqual(bullet, fragment);
    }
  }
}

test('local fit only applies lossless abbreviations and never chops words', () => {
  for (const input of OVER_LIMIT) {
    assert.equal(bulletFitsOneLine(input), false, input);
    const out = fitBulletToOneLine(input);
    assert.equal(endsOnBrokenPhrase(out), false, out);
    for (const number of input.match(/\d+(?:\.\d+)?/g) || []) {
      assert.equal(out.includes(number), true, `${number} missing from ${out}`);
    }
    for (const fragment of MANGLED_FRAGMENTS) {
      assert.equal(out.includes(fragment.replace(/\.$/, '')), false, fragment);
    }
    assert.match(out, /[A-Za-z]/);
    assert.equal(out.includes(input.split(/\s+/)[0]), true, out);
  }
});

test('generate automatically tightens over-limit bullets before returning them', async () => {
  const calls = [];
  const grok = async (opts) => {
    calls.push(opts.schemaName);
    if (opts.schemaName === 'resume_bullets') return { bullets: OVER_LIMIT };
    const payload = JSON.parse(opts.user);
    assert.match(payload.instruction, /\d+(?:\.\d+)?px/);
    assert.match(payload.instruction, /555px/);
    assert.match(payload.instruction, /cut at least \d+px/);
    assert.match(payload.instruction, /ONE complete, grammatical/);
    return { bullets: [rewriteFor(payload.bullets[0])] };
  };

  const produced = await produceFittedBullets({
    role: { title: 'Account Executive', roleType: 'sales' },
    history: [],
    grok,
  });
  const fitted = produced.bullets;
  assert.equal(calls[0], 'resume_bullets');
  assert.equal(calls.filter((name) => name === 'tightened_bullets').length >= 1, true);
  assert.equal(calls.filter((name) => name === 'tightened_bullets').length <= 12, true);
  assertFittedSet(fitted.map((item) => item.text));
  assert.equal(fitted.every((item) => item.fits), true);
  assert.equal(produced.overflow, false);
});

test('over-limit bullets are shortened by a full-sentence LLM rewrite, never word-chopped', async () => {
  const source =
    'Generated 3-5 daily appointments via door-knocking while posting a 65% close rate versus a 25% team average and 10% company average';
  const grok = async (opts) => {
    if (opts.schemaName === 'resume_bullets') {
      return {
        bullets: [
          source,
          OVER_LIMIT[1],
          OVER_LIMIT[2],
          OVER_LIMIT[3],
        ],
      };
    }
    const payload = JSON.parse(opts.user);
    assert.equal(typeof payload.currentWidthPx, 'number');
    assert.equal(payload.currentWidthPx > 555, true);
    assert.match(payload.instruction, new RegExp(`${payload.currentWidthPx.toFixed(1)}px`));
    assert.match(payload.instruction, /cut at least \d+px/);
    if (payload.bullets[0].includes('65%')) {
      return { bullets: ['Generated 3-5 daily appts via door-knocking, 65% close vs 25% team avg.'] };
    }
    return { bullets: [rewriteFor(payload.bullets[0])] };
  };

  const produced = await produceFittedBullets({
    role: { title: 'Roofing Sales Rep', roleType: 'sales' },
    history: [],
    grok,
  });
  const fitted = produced.bullets;
  assertFittedSet(fitted.map((item) => item.text));
  assert.match(fitted[0].text, /65%/);
  assert.match(fitted[0].text, /25%/);
  assert.match(fitted[0].text, /door-knocking|door knocking/);
  for (const fragment of MANGLED_FRAGMENTS) {
    assert.equal(fitted.some((item) => item.text === fragment), false, fragment);
  }
});

test('a dangling bullet is rewritten by the LLM pass', async () => {
  const grok = async (opts) => {
    if (opts.schemaName !== 'tightened_bullets') {
      return {
        bullets: [
          'Closed 12 roof replacements a month across the territory and',
          FITTED[1],
          FITTED[2],
          FITTED[3],
        ],
      };
    }
    return { bullets: ['Closed 12 roof replacements a month across the territory.'] };
  };
  const fitted = await fitGeneratedBullets(
    [
      'Closed 12 roof replacements a month across the territory and',
      FITTED[1],
      FITTED[2],
      FITTED[3],
    ],
    { grok, allowModel: true },
  );
  assert.equal(fitted[0].text, 'Closed 12 roof replacements a month across the territory.');
  assert.equal(endsOnBrokenPhrase(fitted[0].text), false);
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
    const payload = JSON.parse(opts.user);
    if (/50/.test(payload.bullets[0]) && /300/.test(payload.bullets[0])) {
      return { bullets: ['Earned 50 named 5-star Google reviews, 50 of 300 total dealership reviews.'] };
    }
    return { bullets: [rewriteFor(payload.bullets[0])] };
  };

  const produced = await produceFittedBullets({
    revising: true,
    role: { title: 'Host', roleType: 'non-sales' },
    history: [],
    bullets: FITTED,
    feedback: 'Keep the 50 of 300 review comparison.',
    grok,
  });
  const fitted = produced.bullets;
  assertFittedSet(fitted.map((item) => item.text));
  assert.match(fitted[0].text, /50/);
  assert.match(fitted[0].text, /300/);
});

test('a failed model tighten keeps complete bullets, never chops, and never pretends overflow fits', async () => {
  const fitted = await fitGeneratedBullets(OVER_LIMIT, {
    allowModel: true,
    grok: async () => {
      throw new Error('model unavailable');
    },
  });
  assert.equal(fitted.length, 4);
  for (const [index, bullet] of fitted.entries()) {
    assert.equal(endsOnBrokenPhrase(bullet.text), false, bullet.text);
    assert.equal(bullet.text.endsWith('.'), true, bullet.text);
    for (const number of OVER_LIMIT[index].match(/\d+(?:\.\d+)?/g) || []) {
      assert.equal(bullet.text.includes(number), true, `${number} missing from ${bullet.text}`);
    }
    for (const fragment of MANGLED_FRAGMENTS) {
      assert.notEqual(bullet.text, fragment);
    }
    assert.equal(needsBulletRewrite(OVER_LIMIT[index]), true);
    if (measureBulletWidthPx(bullet.text) > 555) {
      assert.equal(bullet.fits, false, bullet.text);
      assert.equal(bullet.overflow, true, bullet.text);
    }
  }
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

  const produced = await produceFittedBullets({
    revising: true,
    role: { title: 'Roofing Sales Rep', roleType: 'sales' },
    history: [],
    bullets: current,
    feedback: 'Bullet 4 should say the reviews named me directly, and other reps had far fewer.',
    grok,
  });
  const fitted = produced.bullets;
  assertFittedSet(fitted.map((item) => item.text));
  assert.match(fitted[3].text, /naming me directly/);
  assert.equal(/the rep/i.test(fitted[3].text), false);
  assert.notEqual(fitted[3].text.replace(/[.]+$/, ''), current[3].replace(/[.]+$/, ''));
});

const LIVE_OVERFLOW = [
  'Knocked 60-80 doors daily to self-generate 75% of pipeline & book 12-15 inspections weekly.',
  'Generated 14 referrals worth $260K by following up with customers during & after installation.',
  'Grew monthly gross profit from $180K to $245K at 92% retention & 115% efficiency across 18 technicians.',
  'Grew monthly gross profit from $180K to $245K at #1 customer satisfaction out of 4 dealerships.',
];

const LIVE_FITTED = [
  'Knocked 60-80 doors daily, self-generated 75% of pipeline, booked 12-15 inspections/wk.',
  'Generated 14 referrals worth $260K by following up during & after installation.',
  'Grew monthly gross profit from $180K to $245K at 92% retention across 18 technicians.',
  'Grew monthly GP from $180K to $245K with #1 customer satisfaction of 4 dealerships.',
];

test('live overflow bullets are rewritten under 555px with exact cut guidance', async () => {
  for (const bullet of LIVE_OVERFLOW) {
    assert.equal(measureBulletWidthPx(bullet) > 555, true, `${measureBulletWidthPx(bullet)} ${bullet}`);
  }
  const seenTargets = [];
  const grok = async (opts) => {
    const payload = JSON.parse(opts.user);
    assert.match(payload.instruction, /Currently \d+\.\dpx, max is 555px, cut at least \d+px/);
    assert.equal([540, 520, 500].includes(payload.targetPx), true, String(payload.targetPx));
    seenTargets.push(payload.targetPx);
    const source = payload.bullets[0];
    const mapped = LIVE_OVERFLOW.findIndex((item) => source.includes(item.slice(0, 24)) || item.includes(source.slice(0, 24)));
    return { bullets: [LIVE_FITTED[mapped] || LIVE_FITTED[0]] };
  };
  const fitted = await fitGeneratedBullets(LIVE_OVERFLOW, { grok, allowModel: true, budgetMs: 24 * 1000 });
  assert.equal(fitted.length, 4);
  for (const bullet of fitted) {
    assert.equal(bullet.widthPx <= 555, true, `${bullet.widthPx}px ${bullet.text}`);
    assert.equal(bullet.overflow, false, bullet.text);
    assert.equal(bullet.fits, true, bullet.text);
  }
  assert.equal(seenTargets.includes(540), true);
});

test('revision overflow uses the same fitGeneratedBullets loop under 555px', async () => {
  const grok = async (opts) => {
    if (opts.schemaName === 'resume_bullets') {
      return { bullets: LIVE_OVERFLOW };
    }
    const payload = JSON.parse(opts.user);
    const source = payload.bullets[0];
    const mapped = LIVE_OVERFLOW.findIndex((item) => source.includes(item.slice(0, 18)));
    return { bullets: [LIVE_FITTED[mapped] || LIVE_FITTED[0]] };
  };
  const produced = await produceFittedBullets({
    revising: true,
    role: { title: 'Service Manager', roleType: 'non-sales' },
    history: [],
    bullets: LIVE_FITTED,
    feedback: 'Change 16 technicians to 18 technicians.',
    grok,
  });
  for (const bullet of produced.bullets) {
    assert.equal(bullet.widthPx <= 555, true, `${bullet.widthPx}px ${bullet.text}`);
    assert.equal(bullet.overflow, false, bullet.text);
  }
  assert.equal(produced.overflow, false);
});

test('generate and tighten prompts demand Big 3 context and a 555px line', () => {
  for (const prompt of [GENERATE_SYSTEM, REVISE_SYSTEM, TIGHTEN_SYSTEM]) {
    assert.match(prompt, /555px/);
    assert.match(prompt, /Big 3/);
    assert.equal(prompt.includes('\u2014'), false);
    assert.equal(prompt.includes('\u00B7'), false);
  }
  assert.match(GENERATE_SYSTEM, /75 to 88/);
  assert.match(GENERATE_SYSTEM, /460px to 535px/);
  assert.match(REVISE_SYSTEM, /75 to 88/);
  assert.match(REVISE_SYSTEM, /460px to 535px/);
  assert.match(TIGHTEN_SYSTEM, /540px/);
  assert.match(TIGHTEN_SYSTEM, /exact measured px width/);
  assert.match(GENERATE_SYSTEM, /50 of 300 total/);
  assert.match(GENERATE_SYSTEM, /outside the user's industry/);
  assert.match(GENERATE_SYSTEM, /Always push first for quantified Big 3 bullets/);
  assert.match(GENERATE_SYSTEM, /genuinely no creative way to quantify/);
  assert.match(TIGHTEN_SYSTEM, /Never drop "of 300 total"/);
  assert.match(TIGHTEN_SYSTEM, /never above 555px/);
});
