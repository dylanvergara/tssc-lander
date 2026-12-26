import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { endsOnBrokenPhrase } from './bullets.js';
import { fitBulletToOneLine, fitGeneratedBullets, needsBulletRewrite } from './fit.js';
import {
  PRIMARY_ATTEMPT_TIMEOUT_MS,
  PRIMARY_CALL_TIMEOUT_MS,
  hasContradictoryQuotaMath,
  inventedHospitalityUnitBullet,
  produceFittedBullets,
} from './generate.js';
import { bulletFitsOneLine, measureBulletWidthPx } from './measure.js';
import { GENERATE_SYSTEM, REVISE_SYSTEM, TIGHTEN_SYSTEM } from './prompts.js';

const OVER_LIMIT = [
  'Generated pipeline for account executives by sending approximately 30 emails per day and booking 4 meetings per week versus a team average of 2 per month',
  'Closed 18 enterprise deals totaling $1.2M in new ARR while ranking in the top 10 percent of the 40-person sales organization for 3 consecutive quarters',
  'Built and managed a 12-person SDR team that booked 180 qualified meetings per month and grew pipeline by 42 percent year over year',
  'Earned 50 named 5-star Google reviews of the dealership total of 300 reviews while ranking first among 12 sales reps for the quarter',
];

const FITTED = [
  'Generated pipeline for account executives with 30 daily emails and 4 weekly meetings.',
  'Closed 18 deals for $1.2M ARR, ranking in the top 10% of 40 salespeople for 3 quarters.',
  'Built a 12-person SDR team that booked 180 meetings monthly and grew pipeline 42%.',
  'Earned 50 named 5-star Google reviews, 50 of 300 total, ranking first of 12 reps.',
];

function sourceText(entry) {
  return typeof entry === 'string' ? entry : String(entry?.text || '');
}

function fitCandidatesFor(payload, rewrite) {
  return {
    items: (payload.bullets || []).map((entry, offset) => {
      const text = sourceText(entry);
      const index = typeof entry === 'object' && entry?.index != null ? entry.index : offset;
      const fitted = rewrite(text);
      return { index, full: fitted, balanced: fitted, tight: fitted };
    }),
  };
}

function variantBullets(texts) {
  return {
    bullets: texts.map((text) => ({ full: text, balanced: text, tight: text })),
  };
}

function isPrimaryVariantCall(schemaName) {
  return schemaName === 'resume_bullet_variants' || schemaName === 'revise_bullet_variants';
}

function isTrimCall(schemaName) {
  return schemaName === 'ultra_compact_fit_candidates' || schemaName === 'fit_candidates';
}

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
    calls.push({ schemaName: opts.schemaName, attemptTimeoutMs: opts.attemptTimeoutMs, models: opts.models });
    if (isPrimaryVariantCall(opts.schemaName)) return { bullets: OVER_LIMIT };
    const payload = JSON.parse(opts.user);
    assert.equal(opts.schemaName, 'ultra_compact_fit_candidates');
    assert.equal(payload.hardLimitPx, 555);
    assert.match(payload.instruction, /progressively shorter complete-sentence/);
    assert.deepEqual(opts.models, ['grok-4-1-fast-non-reasoning']);
    assert.equal(opts.attemptTimeoutMs > 0 && opts.attemptTimeoutMs <= 10 * 1000, true);
    return fitCandidatesFor(payload, rewriteFor);
  };

  const produced = await produceFittedBullets({
    role: { title: 'Account Executive', roleType: 'sales' },
    history: [],
    grok,
  });
  const fitted = produced.bullets;
  assert.equal(calls[0].schemaName, 'resume_bullet_variants');
  assert.equal(calls[0].attemptTimeoutMs, PRIMARY_ATTEMPT_TIMEOUT_MS);
  assert.equal(calls.filter((call) => call.schemaName === 'ultra_compact_fit_candidates').length >= 1, true);
  assert.equal(calls.some((call) => call.schemaName === 'fit_candidates'), false);
  assertFittedSet(fitted.map((item) => item.text));
  assert.equal(fitted.every((item) => item.fits), true);
  assert.equal(produced.overflow, false);
});

test('over-limit bullets are shortened by a full-sentence LLM rewrite, never word-chopped', async () => {
  const source =
    'Generated 3-5 daily appointments via door-knocking while posting a 65% close rate versus a 25% team average and 10% company average';
  const grok = async (opts) => {
    if (isPrimaryVariantCall(opts.schemaName)) {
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
    assert.equal(opts.schemaName, 'ultra_compact_fit_candidates');
    assert.equal(payload.bullets.some((entry) => Number(entry.widthPx) > 555), true);
    return fitCandidatesFor(payload, (text) => {
      if (text.includes('65%')) {
        return 'Generated 3-5 daily appointments via door-knocking, 65% close versus 25% team average.';
      }
      return rewriteFor(text);
    });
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
    if (opts.schemaName !== 'ultra_compact_fit_candidates') {
      return {
        bullets: [
          'Closed 12 roof replacements a month across the territory and',
          FITTED[1],
          FITTED[2],
          FITTED[3],
        ],
      };
    }
    const payload = JSON.parse(opts.user);
    return fitCandidatesFor(payload, () => 'Closed 12 roof replacements a month across the territory.');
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
    if (isPrimaryVariantCall(opts.schemaName) || opts.schemaName === 'resume_bullets' || opts.schemaName === 'revise_candidates') {
      return {
        bullets: [
          'Earned 50 named 5-star Google reviews of the company total of 300 reviews after personally greeting every guest at the door',
          ...OVER_LIMIT.slice(1),
        ],
      };
    }
    const payload = JSON.parse(opts.user);
    return fitCandidatesFor(payload, (text) => {
      if (/50/.test(text) && /300/.test(text)) {
        return 'Earned 50 named 5-star Google reviews, 50 of 300 total dealership reviews.';
      }
      return rewriteFor(text);
    });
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
    if ((isPrimaryVariantCall(opts.schemaName) || opts.schemaName === 'resume_bullets' || opts.schemaName === 'revise_candidates') && payload.feedback) {
      assert.equal(payload.feedback, 'Bullet 4 should say the reviews named me directly, and other reps had far fewer.');
      assert.equal(Array.isArray(payload.bullets), true);
      assert.equal(opts.attemptTimeoutMs, PRIMARY_ATTEMPT_TIMEOUT_MS);
      return variantBullets([
        'Closed 12 roof replacements a month across the territory.',
        'Hit 150% of quota as the top rep of 4.',
        'Generated 3-5 daily appointments via door-knocking.',
        'Earned 50+ 5-star Google reviews naming me directly, far outpacing every other rep.',
      ]);
    }
    if (isTrimCall(opts.schemaName)) {
      return fitCandidatesFor(payload, (text) => text);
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
  'Knocked 60-80 doors daily, generated 75% of pipeline, booked 12-15 inspections weekly.',
  'Generated 14 referrals worth $260K by following up during and after installation.',
  'Grew monthly gross profit from $180K to $245K at 92% retention across 18 technicians.',
  'Grew monthly gross profit from $180K to $245K with #1 customer satisfaction.',
];

function liveRewrite(text) {
  const mapped = LIVE_OVERFLOW.findIndex((item) => text.includes(item.slice(0, 24)) || item.includes(text.slice(0, 24)));
  return LIVE_FITTED[mapped] || LIVE_FITTED[0];
}

test('live overflow bullets are rewritten under 555px with multi-candidate selection', async () => {
  for (const bullet of LIVE_OVERFLOW) {
    assert.equal(measureBulletWidthPx(bullet) > 555, true, `${measureBulletWidthPx(bullet)} ${bullet}`);
  }
  const grok = async (opts) => {
    const payload = JSON.parse(opts.user);
    assert.equal(opts.schemaName, 'ultra_compact_fit_candidates');
    assert.equal(payload.hardLimitPx, 555);
    assert.match(payload.instruction, /progressively shorter complete-sentence/);
    assert.equal(payload.bullets.length >= 1, true);
    assert.deepEqual(opts.models, ['grok-4-1-fast-non-reasoning']);
    return fitCandidatesFor(payload, liveRewrite);
  };
  const fitted = await fitGeneratedBullets(LIVE_OVERFLOW, { grok, allowModel: true, budgetMs: 40 * 1000 });
  assert.equal(fitted.length, 4);
  for (const bullet of fitted) {
    assert.equal(bullet.widthPx <= 555, true, `${bullet.widthPx}px ${bullet.text}`);
    assert.equal(bullet.overflow, false, bullet.text);
    assert.equal(bullet.fits, true, bullet.text);
  }
});

test('revision overflow uses the same fitGeneratedBullets loop under 555px', async () => {
  const grok = async (opts) => {
    if (isPrimaryVariantCall(opts.schemaName) || opts.schemaName === 'resume_bullets' || opts.schemaName === 'revise_candidates') {
      return { bullets: LIVE_OVERFLOW };
    }
    const payload = JSON.parse(opts.user);
    return fitCandidatesFor(payload, liveRewrite);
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

test('generate picks the longest fitting first-call variant without a chained grok-4.3 rewrite', async () => {
  const calls = [];
  const grok = async (opts) => {
    calls.push(opts);
    assert.equal(opts.schemaName, 'resume_bullet_variants');
    assert.equal(opts.attemptTimeoutMs, 21 * 1000);
    assert.equal(opts.budgetMs, 46 * 1000);
    assert.equal(opts.attemptTimeoutMs < opts.budgetMs, true);
    return {
      bullets: FITTED.map((full, index) => ({
        full,
        balanced: FITTED[index],
        tight: FITTED[index],
      })),
    };
  };
  const produced = await produceFittedBullets({
    role: { title: 'Account Executive', roleType: 'sales' },
    history: [],
    grok,
  });
  assert.equal(calls.length, 1);
  assert.equal(produced.overflow, false);
  assertFittedSet(produced.bullets.map((item) => item.text));
});

test('generate payload excludes startedFromScratch and other UI-only role fields', async () => {
  const grok = async (opts) => {
    const payload = JSON.parse(opts.user);
    assert.equal(payload.role.startedFromScratch, undefined);
    assert.equal(payload.role.interviewSlots, undefined);
    assert.equal(payload.role.interviewReady, undefined);
    assert.equal(payload.role.feedbackHistory, undefined);
    assert.equal(payload.role.bullets, undefined);
    assert.equal(payload.role.rawBullets, undefined);
    assert.equal(payload.role.title, 'Customer Success Manager');
    assert.equal(payload.role.company, 'Northwind');
    assert.equal(payload.role.dates, '2021-2024');
    assert.equal(payload.role.roleType, 'non-sales');
    assert.deepEqual(payload.role.originalBullets, []);
    assert.match(payload.instruction, /from scratch/);
    assert.match(payload.instruction, /from the ground up/);
    return {
      bullets: FITTED.map((full) => ({ full, balanced: full, tight: full })),
    };
  };
  await produceFittedBullets({
    role: {
      title: 'Customer Success Manager',
      company: 'Northwind',
      dates: '2021-2024',
      roleType: 'non-sales',
      originalBullets: [],
      startedFromScratch: true,
      interviewSlots: [{ covered: true }],
      interviewReady: true,
      feedbackHistory: ['old'],
      bullets: FITTED,
      rawBullets: FITTED,
    },
    history: [],
    grok,
  });
});

test('revision payload also strips startedFromScratch from the model role', async () => {
  const grok = async (opts) => {
    const payload = JSON.parse(opts.user);
    if (opts.schemaName === 'revise_bullet_variants') {
      assert.equal(payload.role.startedFromScratch, undefined);
      assert.equal(payload.role.title, 'Site Manager');
      return {
        bullets: FITTED.map((full) => ({ full, balanced: full, tight: full })),
      };
    }
    return { items: [] };
  };
  await produceFittedBullets({
    revising: true,
    role: {
      title: 'Site Manager',
      company: 'ABC Construction',
      dates: '2022-2024',
      roleType: 'non-sales',
      originalBullets: [],
      startedFromScratch: true,
    },
    history: [],
    bullets: FITTED,
    feedback: 'Keep the ranking.',
    grok,
  });
});

test('contradictory quota math is detected and retried once', async () => {
  const bad = 'Achieved 136% of quota in FY2024 by closing $1.03M against a $1.03M target.';
  const good = 'Achieved 136% of quota in FY2024 by closing $1.4M against a $1.03M target.';
  assert.equal(hasContradictoryQuotaMath([bad]), true);
  assert.equal(hasContradictoryQuotaMath([good]), false);
  assert.equal(hasContradictoryQuotaMath(['Hit 100% of quota by closing $1.03M against a $1.03M target.']), false);
  assert.equal(hasContradictoryQuotaMath(['Closed $1.4M against a $1.03M quota and ranked #1 of 6.']), false);

  const calls = [];
  const grok = async (opts) => {
    calls.push(opts.schemaName);
    if (opts.schemaName !== 'resume_bullet_variants') {
      const payload = JSON.parse(opts.user);
      return fitCandidatesFor(payload, (text) => text);
    }
    const payload = JSON.parse(opts.user);
    if (calls.filter((name) => name === 'resume_bullet_variants').length === 1) {
      return {
        bullets: [bad, FITTED[1], FITTED[2], FITTED[3]].map((full) => ({
          full,
          balanced: full,
          tight: full,
        })),
      };
    }
    assert.match(payload.instruction, /contradictory quota math/);
    assert.match(payload.instruction, /\$1\.03M against a \$1\.03M target/);
    return {
      bullets: [good, FITTED[1], FITTED[2], FITTED[3]].map((full) => ({
        full,
        balanced: full,
        tight: full,
      })),
    };
  };

  const produced = await produceFittedBullets({
    role: { title: 'Account Executive', roleType: 'sales', originalBullets: ['Closed deals'] },
    history: [{ role: 'user', content: '$1.4M was in FY2024 (annual quota was $1.03M)' }],
    grok,
  });
  assert.equal(calls.filter((name) => name === 'resume_bullet_variants').length, 2);
  assert.match(produced.bullets[0].text, /\$1\.4M/);
  assert.equal(produced.bullets[0].text.includes('$1.03M against a $1.03M target'), false);
});

test('quota retry failure keeps the first draft and does not crash', async () => {
  const bad = 'Achieved 136% of quota in FY2024 by closing $1.03M against a $1.03M target.';
  let calls = 0;
  const grok = async (opts) => {
    if (opts.schemaName !== 'resume_bullet_variants') {
      const payload = JSON.parse(opts.user);
      return fitCandidatesFor(payload, (text) => text);
    }
    calls += 1;
    if (calls === 1) {
      return {
        bullets: [bad, FITTED[1], FITTED[2], FITTED[3]].map((full) => ({
          full,
          balanced: full,
          tight: full,
        })),
      };
    }
    throw new Error('retry unavailable');
  };
  const produced = await produceFittedBullets({
    role: { title: 'Account Executive', roleType: 'sales' },
    history: [],
    grok,
  });
  assert.equal(calls, 2);
  assert.match(produced.bullets[0].text, /136%/);
});

test('generate and tighten prompts demand Big 3 context and a 555px line', () => {
  for (const prompt of [GENERATE_SYSTEM, REVISE_SYSTEM, TIGHTEN_SYSTEM]) {
    assert.match(prompt, /555px/);
    assert.match(prompt, /Big 3/);
    assert.equal(prompt.includes('\u2014'), false);
    assert.equal(prompt.includes('\u00B7'), false);
  }
  assert.match(GENERATE_SYSTEM, /75 to 86/);
  assert.match(GENERATE_SYSTEM, /470px to 540px/);
  assert.match(REVISE_SYSTEM, /75 to 86/);
  assert.match(REVISE_SYSTEM, /470px to 540px/);
  assert.match(TIGHTEN_SYSTEM, /78 to 86/);
  assert.match(TIGHTEN_SYSTEM, /68 to 76/);
  assert.match(TIGHTEN_SYSTEM, /55 to 66/);
  assert.match(GENERATE_SYSTEM, /50 of 300 total/);
  assert.match(GENERATE_SYSTEM, /outside the user's industry/);
  assert.match(GENERATE_SYSTEM, /Always push first for quantified Big 3 bullets/);
  assert.match(GENERATE_SYSTEM, /genuinely no creative way to quantify/);
  assert.match(GENERATE_SYSTEM, /appointment hours/);
  assert.match(GENERATE_SYSTEM, /customer satisfaction/);
  assert.match(TIGHTEN_SYSTEM, /Never drop "of 300 total"/);
  assert.match(TIGHTEN_SYSTEM, /Never above 555px|never above 555px/);
  assert.match(TIGHTEN_SYSTEM, /NEVER abbreviate appointment to appt/);
  assert.match(REVISE_SYSTEM, /NEVER abbreviate appointment to appt/);
  assert.match(GENERATE_SYSTEM, /NEVER abbreviate appointment to appt/);
  assert.match(GENERATE_SYSTEM, /ALWAYS write numbers, dollar amounts, percentages, and rankings as compact digits/);
  assert.match(GENERATE_SYSTEM, /NEVER spell out numbers or units/);
  assert.match(GENERATE_SYSTEM, /\$1\.2M/);
  assert.match(GENERATE_SYSTEM, /seventy five%/);
  assert.match(GENERATE_SYSTEM, /Never start a bullet with "I "/);
  assert.match(REVISE_SYSTEM, /ALWAYS write numbers, dollar amounts, percentages, and rankings as compact digits/);
  assert.match(REVISE_SYSTEM, /full, balanced, and tight|full targeting 75 to 86/);
  assert.match(REVISE_SYSTEM, /feedbackHistory/);
  assert.match(GENERATE_SYSTEM, /full targeting 75 to 86/);
  assert.match(GENERATE_SYSTEM, /tight at most 78 characters and at most 520px/);
  assert.match(GENERATE_SYSTEM, /NEVER echo casual conversational phrasing/);
  assert.match(GENERATE_SYSTEM, /\$1\.5K-\$2\.5K/);
  assert.match(REVISE_SYSTEM, /tight at most 78 characters and at most 520px/);
  assert.match(REVISE_SYSTEM, /company-record \$900 single-shift tip/);
  assert.match(GENERATE_SYSTEM, /from the ground up/);
  assert.match(REVISE_SYSTEM, /from the ground up/);
  assert.match(GENERATE_SYSTEM, /Never substitute the quota\/target figure/);
  assert.match(REVISE_SYSTEM, /Never substitute the quota\/target figure/);
  assert.match(GENERATE_SYSTEM, /never change "per shift" to "daily"/);
  assert.match(REVISE_SYSTEM, /never change "per shift" to "daily"/);
  assert.match(GENERATE_SYSTEM, /must NEVER be adopted unless the user themselves typed them/);
  assert.match(REVISE_SYSTEM, /must NEVER be adopted unless the user themselves typed them/);
  assert.match(GENERATE_SYSTEM, /keep the bare count without inventing a noun/);
  assert.match(REVISE_SYSTEM, /keep the bare count without inventing a noun/);
});

test('generate primary budget leaves room for the non-reasoning fallback and trim', () => {
  assert.equal(PRIMARY_CALL_TIMEOUT_MS, 46 * 1000);
  assert.equal(PRIMARY_ATTEMPT_TIMEOUT_MS, 21 * 1000);
  assert.equal(PRIMARY_CALL_TIMEOUT_MS + 10 * 1000 <= 56 * 1000, true);
});

test('invented hospitality units are detected only when the user never typed the noun', () => {
  const invented = 'Handled 15-25 tables per shift during peak dinner service.';
  const history = [
    { role: 'assistant', content: 'How many covers or tables did you usually handle per shift?' },
    { role: 'user', content: 'Sales volume, customer satisfaction. Per shift, 15-25 depending on the day' },
  ];
  const role = { title: 'Server', originalBullets: [], context: '' };
  assert.equal(inventedHospitalityUnitBullet([invented, FITTED[1], FITTED[2], FITTED[3]], role, history), invented);
  assert.equal(
    inventedHospitalityUnitBullet(
      [invented, FITTED[1], FITTED[2], FITTED[3]],
      role,
      [...history, { role: 'user', content: 'I handled 15-25 tables on busy nights.' }],
    ),
    '',
  );
  assert.equal(
    inventedHospitalityUnitBullet(
      ['Grew sales volume 15-25 per shift.', FITTED[1], FITTED[2], FITTED[3]],
      role,
      history,
    ),
    '',
  );
  assert.equal(
    inventedHospitalityUnitBullet(
      [invented, FITTED[1], FITTED[2], FITTED[3]],
      { ...role, originalBullets: ['Covered 15-25 tables per shift.'] },
      history,
    ),
    '',
  );
});

test('invented tables from an interviewer question are retried and stripped if needed', async () => {
  const invented = 'Handled 15-25 tables per shift as one of the better servers.';
  const cleaned = 'Handled 15-25 per shift as one of the better servers.';
  const history = [
    { role: 'assistant', content: 'How many covers or tables did you usually handle per shift?' },
    { role: 'user', content: 'Sales volume, customer satisfaction. Per shift, 15-25 depending on the day' },
  ];
  const calls = [];
  const grok = async (opts) => {
    if (opts.schemaName !== 'resume_bullet_variants') {
      const payload = JSON.parse(opts.user);
      return fitCandidatesFor(payload, (text) => text);
    }
    calls.push(JSON.parse(opts.user).instruction);
    if (calls.length === 1) {
      return {
        bullets: [invented, FITTED[1], FITTED[2], FITTED[3]].map((full) => ({
          full,
          balanced: full,
          tight: full,
        })),
      };
    }
    assert.match(calls[1], /invented an unconfirmed unit noun/);
    return {
      bullets: [invented, FITTED[1], FITTED[2], FITTED[3]].map((full) => ({
        full,
        balanced: full,
        tight: full,
      })),
    };
  };

  const produced = await produceFittedBullets({
    role: { title: 'Server', roleType: 'non-sales', originalBullets: [] },
    history,
    grok,
  });
  assert.equal(calls.length, 2);
  assert.match(produced.bullets[0].text, /15-25/);
  assert.equal(/\btables\b/i.test(produced.bullets[0].text), false);
  assert.match(produced.bullets[0].text, /per shift/);
  assert.equal(produced.bullets[0].text.includes(cleaned.replace(/\.$/, '')) || /15-25 per shift/.test(produced.bullets[0].text), true);
});

test('legitimate tables stay when the user typed that noun', async () => {
  const kept = 'Handled 15-25 tables per shift as one of the better servers.';
  const grok = async (opts) => {
    if (opts.schemaName !== 'resume_bullet_variants') {
      const payload = JSON.parse(opts.user);
      return fitCandidatesFor(payload, (text) => text);
    }
    return {
      bullets: [kept, FITTED[1], FITTED[2], FITTED[3]].map((full) => ({
        full,
        balanced: full,
        tight: full,
      })),
    };
  };
  const produced = await produceFittedBullets({
    role: { title: 'Server', roleType: 'non-sales', originalBullets: [] },
    history: [{ role: 'user', content: 'Per shift I handled 15-25 tables.' }],
    grok,
  });
  assert.match(produced.bullets[0].text, /15-25 tables/);
});
