import assert from 'node:assert/strict';
import test from 'node:test';
import { endsOnBrokenPhrase } from './bullets.js';
import {
  fitGeneratedBullets,
  inspectFitCandidate,
  isCompleteFitCandidate,
  pickLongestFittingCandidate,
} from './fit.js';
import { produceFittedBullets } from './generate.js';
import { measureBulletWidthPx } from './measure.js';
import { fitRevisedBullets } from './revise.js';
import { tightenBullets, tightenFour } from './tighten.js';

const OVER = 'Grew monthly gross profit from $180K to $245K at 92% retention & 115% efficiency across 18 technicians.';
const FULL = 'Grew monthly gross profit from $180K to $245K at 92% retention across 18 technicians.';
const BALANCED = 'Grew monthly gross profit from $180K to $245K with 92% retention.';
const TIGHT = 'Grew monthly gross profit from $180K to $245K.';
const STILL_OVER_FULL = 'Grew monthly gross profit from $180K to $245K at 92% retention and 115% efficiency across 18 technicians.';
const STILL_OVER_BALANCED = 'Grew monthly gross profit from $180K to $245K at 92% retention and 115% efficiency for 18 technicians on the drive.';
const FALLBACK_FULL = 'Held 92% retention across 18 technicians.';
const FALLBACK_BALANCED = 'Led 18 technicians to 92% retention.';
const FALLBACK_TIGHT = 'Hit 115% efficiency on billed hours.';
const FRAGMENTS = ['via door 65% 25% 10% team avg.', '25% on 10% team avg.', 'posting 10%.', '& eliminate.', 'while 3-5.'];

const FILLER = [
  'Closed 12 roof replacements a month across the territory.',
  'Hit 150% of quota as the top sales rep of 4.',
  'Generated 3-5 daily appointments via door-knocking.',
];

function width(text) {
  return measureBulletWidthPx(text);
}

function candidatePayload(payload, variantsFor) {
  return {
    items: (payload.bullets || []).map((entry, offset) => {
      const text = typeof entry === 'string' ? entry : entry.text;
      const index = typeof entry === 'object' && entry?.index != null ? entry.index : offset;
      return { index, ...variantsFor(text, index, payload) };
    }),
  };
}

test('fixture widths match the 555px selection cases', () => {
  assert.equal(width(OVER) > 555, true, String(width(OVER)));
  assert.equal(width(FULL) <= 555, true, String(width(FULL)));
  assert.equal(width(BALANCED) <= 555, true, String(width(BALANCED)));
  assert.equal(width(TIGHT) <= 555, true, String(width(TIGHT)));
  assert.equal(width(FULL) > width(BALANCED), true);
  assert.equal(width(BALANCED) > width(TIGHT), true);
  assert.equal(width(STILL_OVER_FULL) > 555, true, String(width(STILL_OVER_FULL)));
  assert.equal(width(STILL_OVER_BALANCED) > 555, true, String(width(STILL_OVER_BALANCED)));
  assert.equal(width(FALLBACK_FULL) <= 555, true);
  assert.equal(FALLBACK_FULL.length <= 68, true);
  assert.equal(FALLBACK_BALANCED.length <= 58, true);
  assert.equal(FALLBACK_TIGHT.length <= 48, true);
});

test('multi-candidate selection picks the longest complete candidate at or under 555px', () => {
  const picked = pickLongestFittingCandidate(
    [
      { variant: 'full', text: FULL },
      { variant: 'balanced', text: BALANCED },
      { variant: 'tight', text: TIGHT },
    ],
    OVER,
  );
  assert.equal(picked.selected.text, FULL);
  assert.equal(picked.selected.variant, 'full');
  assert.equal(picked.selected.widthPx <= 555, true);
});

test('a valid candidate at or under 555px is never rejected in favor of a longer original', () => {
  const picked = pickLongestFittingCandidate(
    [
      { variant: 'full', text: STILL_OVER_FULL },
      { variant: 'balanced', text: BALANCED },
      { variant: 'tight', text: TIGHT },
    ],
    OVER,
  );
  assert.equal(width(OVER) > 555, true);
  assert.equal(picked.selected.text, BALANCED);
  assert.equal(picked.selected.widthPx <= 555, true);
});

test('broken fragments are rejected even when they measure under 555px', () => {
  for (const fragment of FRAGMENTS) {
    assert.equal(width(fragment) <= 555, true, fragment);
    assert.equal(isCompleteFitCandidate(fragment), false, fragment);
    assert.equal(inspectFitCandidate(fragment, OVER).valid, false, fragment);
  }
  const picked = pickLongestFittingCandidate(
    [
      { variant: 'full', text: 'posting 10%.' },
      { variant: 'balanced', text: BALANCED },
      { variant: 'tight', text: '& eliminate.' },
    ],
    OVER,
  );
  assert.equal(picked.selected.text, BALANCED);
  assert.equal(endsOnBrokenPhrase(picked.selected.text), false);
});

test('ultra-compact fallback runs when a bullet still exceeds 555px', async () => {
  const calls = [];
  const grok = async (opts) => {
    const payload = JSON.parse(opts.user);
    calls.push({
      schemaName: opts.schemaName,
      fallback: payload.fallback,
      attemptTimeoutMs: opts.attemptTimeoutMs,
      models: opts.models,
    });
    assert.equal(opts.schemaName, 'ultra_compact_fit_candidates');
    assert.equal(payload.fallback, true);
    assert.equal(payload.variants.short.maxChars, 82);
    assert.equal(payload.variants.shorter.maxChars, 74);
    assert.equal(payload.variants.shortest.maxChars, 66);
    assert.equal(payload.bullets.length >= 1, true);
    assert.match(payload.instruction, /must be <= 545px/);
    assert.deepEqual(opts.models, ['grok-4-1-fast-non-reasoning']);
    return candidatePayload(payload, () => ({
      short: FALLBACK_FULL,
      shorter: FALLBACK_BALANCED,
      shortest: FALLBACK_TIGHT,
    }));
  };

  const fitted = await fitGeneratedBullets([OVER, ...FILLER], { grok, allowModel: true, budgetMs: 10 * 1000 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].schemaName, 'ultra_compact_fit_candidates');
  assert.equal(calls[0].attemptTimeoutMs > 0 && calls[0].attemptTimeoutMs <= 10 * 1000, true);
  assert.equal(fitted[0].text, FALLBACK_FULL);
  assert.equal(fitted[0].widthPx <= 555, true);
  assert.equal(fitted[0].overflow, false);
  assert.equal(fitted.every((item) => item.widthPx <= 555), true);
});

test('generate, revise, and tighten all use the same multi-candidate fitter', async () => {
  const grok = async (opts) => {
    if (opts.schemaName === 'resume_bullet_variants' || opts.schemaName === 'resume_bullets') {
      return { bullets: [OVER, ...FILLER] };
    }
    if (opts.schemaName === 'revise_bullet_variants' || opts.schemaName === 'revise_candidates') {
      return {
        bullets: [OVER, ...FILLER].map((text) => ({
          full: text,
          balanced: text,
          tight: text,
        })),
      };
    }
    const payload = JSON.parse(opts.user);
    assert.equal(Array.isArray(payload.bullets), true);
    assert.equal(payload.hardLimitPx, 555);
    assert.equal(opts.schemaName, 'ultra_compact_fit_candidates');
    assert.match(payload.instruction, /progressively shorter complete-sentence/);
    return candidatePayload(payload, () => ({
      short: FULL,
      shorter: BALANCED,
      shortest: TIGHT,
    }));
  };

  const generated = await produceFittedBullets({
    role: { title: 'Service Manager', roleType: 'non-sales' },
    history: [],
    grok,
  });
  const revised = await produceFittedBullets({
    revising: true,
    role: { title: 'Service Manager', roleType: 'non-sales' },
    history: [],
    bullets: [FULL, ...FILLER],
    feedback: 'Keep 18 technicians and the $180K to $245K gross profit growth.',
    feedbackHistory: ['Change 16 technicians to 18 technicians.'],
    grok,
  });
  const tightened = await tightenFour([OVER, ...FILLER], { grok, allowModel: true });
  const revisedFit = await fitRevisedBullets([OVER, ...FILLER], { grok, allowModel: true });
  const tightenedDirect = await tightenBullets([OVER, ...FILLER], { grok, allowModel: true });

  for (const result of [generated.bullets, revised.bullets, tightened, revisedFit, tightenedDirect]) {
    assert.equal(result[0].text, FULL);
    assert.equal(result[0].widthPx <= 555, true, result[0].text);
    assert.equal(result[0].overflow, false, result[0].text);
    assert.equal(result.every((item) => item.widthPx <= 555), true);
  }
  assert.equal(generated.overflow, false);
  assert.equal(revised.overflow, false);
});

const SPELLED_1063 =
  'I established a referral program that generated seventy five percent of monthly pipeline from sixty to eighty daily door knocks and booked twelve to fifteen inspections weekly.';
const SPELLED_849 =
  'Closed one point two million dollars in new annual revenue while ranking first of twelve sales representatives for three consecutive quarters.';
const COMPACT_1063 = 'Established 75% pipeline from 60-80 daily door knocks.';
const COMPACT_849 = 'Closed $1.2M and ranked #1 of 12 reps for 3 quarters.';
const STILL_SPELLED_1063 =
  'Established a referral program that generated seventy five percent of monthly pipeline from sixty to eighty daily door knocks.';
const STILL_SPELLED_849 =
  'Closed one point two million dollars in new revenue while ranking first of twelve sales representatives.';

test('fast trim shrinks 1063px and 849px spelled-out bullets under 555px', async () => {
  assert.equal(width(SPELLED_1063) > 1060, true, String(width(SPELLED_1063)));
  assert.equal(width(SPELLED_849) > 848, true, String(width(SPELLED_849)));
  assert.equal(width(COMPACT_1063) <= 555, true, String(width(COMPACT_1063)));
  assert.equal(width(COMPACT_849) <= 555, true, String(width(COMPACT_849)));
  assert.equal(COMPACT_1063.length <= 68, true);
  assert.equal(COMPACT_849.length <= 68, true);

  const grok = async (opts) => {
    const payload = JSON.parse(opts.user);
    assert.equal(opts.schemaName, 'ultra_compact_fit_candidates');
    assert.deepEqual(opts.models, ['grok-4-1-fast-non-reasoning']);
    assert.match(payload.instruction, /compact digits/);
    assert.match(payload.instruction, /\$1\.2M/);
    return {
      bullets: payload.bullets.map((entry) => ({
        full: entry.text.includes('referral') ? COMPACT_1063 : COMPACT_849,
        balanced: entry.text.includes('referral') ? COMPACT_1063 : COMPACT_849,
        tight: entry.text.includes('referral') ? 'Established a 75% pipeline referral program.' : 'Closed $1.2M as the #1 of 12 reps.',
      })),
    };
  };

  const fitted = await fitGeneratedBullets(
    [SPELLED_1063, SPELLED_849, ...FILLER.slice(0, 2)],
    { grok, allowModel: true, budgetMs: 20 * 1000 },
  );
  assert.equal(fitted[0].widthPx <= 555, true, `${fitted[0].widthPx}px ${fitted[0].text}`);
  assert.equal(fitted[1].widthPx <= 555, true, `${fitted[1].widthPx}px ${fitted[1].text}`);
  assert.equal(fitted[0].text.startsWith('I '), false, fitted[0].text);
  assert.match(fitted[0].text, /75%/);
  assert.match(fitted[1].text, /\$1\.2M/);
  assert.equal(fitted.every((item) => item.widthPx <= 555), true);
});

test('a second fast trim attempt runs when the first variants still exceed 555px', async () => {
  const calls = [];
  const grok = async (opts) => {
    const payload = JSON.parse(opts.user);
    calls.push(payload.bullets.map((entry) => entry.index));
    assert.deepEqual(opts.models, ['grok-4-1-fast-non-reasoning']);
    if (calls.length === 1) {
      return candidatePayload(payload, (text) => ({
        full: text.includes('referral') ? STILL_SPELLED_1063 : STILL_SPELLED_849,
        balanced: text.includes('referral') ? STILL_SPELLED_1063 : STILL_SPELLED_849,
        tight: text.includes('referral') ? STILL_SPELLED_1063 : STILL_SPELLED_849,
      }));
    }
    return candidatePayload(payload, (text) => ({
      full: text.includes('referral') ? COMPACT_1063 : COMPACT_849,
      balanced: text.includes('referral') ? COMPACT_1063 : COMPACT_849,
      tight: text.includes('referral') ? 'Established a 75% pipeline referral program.' : 'Closed $1.2M as the #1 of 12 reps.',
    }));
  };

  const fitted = await fitGeneratedBullets(
    [SPELLED_1063, SPELLED_849, ...FILLER.slice(0, 2)],
    { grok, allowModel: true, budgetMs: 20 * 1000 },
  );
  assert.equal(calls.length, 2);
  assert.equal(fitted[0].widthPx <= 555, true, `${fitted[0].widthPx}px ${fitted[0].text}`);
  assert.equal(fitted[1].widthPx <= 555, true, `${fitted[1].widthPx}px ${fitted[1].text}`);
});

test('fast trim logs the exact model error when a trim call fails', async () => {
  const logs = [];
  const originalInfo = console.info;
  console.info = (value) => {
    logs.push(String(value));
  };
  try {
    const fitted = await fitGeneratedBullets([SPELLED_1063, ...FILLER], {
      allowModel: true,
      budgetMs: 20 * 1000,
      grok: async () => {
        const error = new Error('Model grok-4-1-fast-non-reasoning does not support parameter reasoning_effort.');
        error.status = 400;
        throw error;
      },
    });
    assert.equal(fitted[0].widthPx > 555, true, fitted[0].text);
    assert.equal(
      logs.some((line) => line.includes('does not support parameter reasoning_effort')),
      true,
    );
  } finally {
    console.info = originalInfo;
  }
});

const VW_OVERFLOW_882 =
  'Established processes that booked 100+ appointment hours daily, exceeding the 80-hour target by 25% & earning #1 ranking out of 4 dealerships.';
const VW_OVERFLOW_921 =
  'Established processes that booked 100+ appointment hours daily, exceeding the 80-hour target by 25% for #1 customer satisfaction out of 4 dealerships.';
const VW_SHORT = 'Booked 100+ appointment hours daily and ranked #1 of 4 dealerships.';
const VW_SHORTER = 'Booked 100+ appointment hours daily, 25% above the 80-hour target.';
const VW_SHORTEST = 'Booked 100+ appointment hours daily above the 80-hour target.';

test('fast trim brings the live 882px and 921px VW bullets under 555px without shorthand or clipping', async () => {
  assert.equal(Math.round(width(VW_OVERFLOW_882) * 10) / 10, 882.5);
  assert.equal(Math.round(width(VW_OVERFLOW_921) * 10) / 10, 921.1);
  assert.equal(VW_OVERFLOW_882.length, 142);
  assert.equal(VW_OVERFLOW_921.length, 150);
  assert.equal(width(VW_SHORT) <= 555, true, String(width(VW_SHORT)));
  assert.equal(width(VW_SHORTER) <= 555, true, String(width(VW_SHORTER)));
  assert.equal(width(VW_SHORTEST) <= 555, true, String(width(VW_SHORTEST)));

  const calls = [];
  const grok = async (opts) => {
    const payload = JSON.parse(opts.user);
    calls.push(payload);
    assert.equal(opts.schemaName, 'ultra_compact_fit_candidates');
    assert.deepEqual(opts.models, ['grok-4-1-fast-non-reasoning']);
    assert.equal(payload.bullets.length, 1);
    assert.match(payload.instruction, /must be <= 545px \/ <= 82 chars/);
    assert.match(payload.bullets[0].mustFit, /must be <= 545px \/ <= 82 chars/);
    assert.equal(payload.bullets[0].chars === 142 || payload.bullets[0].chars === 150, true);
    return {
      items: payload.bullets.map((entry) => ({
        index: entry.index,
        short: VW_SHORT,
        shorter: VW_SHORTER,
        shortest: VW_SHORTEST,
      })),
    };
  };

  for (const overflow of [VW_OVERFLOW_882, VW_OVERFLOW_921]) {
    const fitted = await fitGeneratedBullets([overflow, ...FILLER], { grok, allowModel: true, budgetMs: 20 * 1000 });
    assert.equal(fitted[0].widthPx <= 555, true, `${fitted[0].widthPx}px ${fitted[0].text}`);
    assert.equal(fitted[0].overflow, false, fitted[0].text);
    assert.equal(fitted[0].text, VW_SHORT);
    assert.match(fitted[0].text, /100\+ appointment hours/);
    assert.equal(/\bappt\b|\bhrs?\b|\bavg\b|\bcust\b|\bsat\b|\bmgmt\b|\brev\b|\bdept\b|\bperf\b/.test(fitted[0].text), false);
    assert.equal(endsOnBrokenPhrase(fitted[0].text), false);
    assert.equal(fitted[0].text.startsWith('I '), false);
  }
  assert.equal(calls.length, 2);
  assert.match(calls[0].instruction, /882\.5px, 142 chars/);
  assert.match(calls[1].instruction, /921\.1px, 150 chars/);
});

test('fit logs rejected candidates and keeps overflow true when no candidate fits', async () => {
  const logs = [];
  const originalInfo = console.info;
  console.info = (value) => {
    logs.push(String(value));
  };
  try {
    const fitted = await fitGeneratedBullets([OVER, ...FILLER], {
      allowModel: true,
      grok: async (opts) => {
        const payload = JSON.parse(opts.user);
        return candidatePayload(payload, () => ({
          full: STILL_OVER_FULL,
          balanced: STILL_OVER_BALANCED,
          tight: 'posting 10%.',
        }));
      },
    });
    assert.equal(fitted[0].widthPx > 555, true, fitted[0].text);
    assert.equal(fitted[0].overflow, true);
    assert.equal(logs.some((line) => line.includes('fit_candidate_rejected')), true);
    assert.equal(logs.some((line) => line.includes('fit_candidate_none_valid')), true);
  } finally {
    console.info = originalInfo;
  }
});
