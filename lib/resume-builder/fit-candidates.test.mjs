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
  assert.equal(FALLBACK_FULL.length <= 64, true);
  assert.equal(FALLBACK_BALANCED.length <= 56, true);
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

test('ultra-compact fallback runs when all 3 initial candidates exceed 555px', async () => {
  const calls = [];
  const grok = async (opts) => {
    const payload = JSON.parse(opts.user);
    calls.push({ schemaName: opts.schemaName, fallback: payload.fallback, attemptTimeoutMs: opts.attemptTimeoutMs });
    if (opts.schemaName === 'fit_candidates') {
      return candidatePayload(payload, () => ({
        full: STILL_OVER_FULL,
        balanced: STILL_OVER_BALANCED,
        tight: STILL_OVER_FULL,
      }));
    }
    assert.equal(opts.schemaName, 'ultra_compact_fit_candidates');
    assert.equal(payload.fallback, true);
    assert.equal(payload.variants.full.maxChars, 64);
    assert.equal(payload.variants.balanced.maxChars, 56);
    assert.equal(payload.variants.tight.maxChars, 48);
    return candidatePayload(payload, () => ({
      full: FALLBACK_FULL,
      balanced: FALLBACK_BALANCED,
      tight: FALLBACK_TIGHT,
    }));
  };

  const fitted = await fitGeneratedBullets([OVER, ...FILLER], { grok, allowModel: true, budgetMs: 40 * 1000 });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].schemaName, 'fit_candidates');
  assert.equal(calls[0].attemptTimeoutMs, 20 * 1000);
  assert.equal(calls[1].schemaName, 'ultra_compact_fit_candidates');
  assert.equal(fitted[0].text, FALLBACK_FULL);
  assert.equal(fitted[0].widthPx <= 555, true);
  assert.equal(fitted[0].overflow, false);
  assert.equal(fitted.every((item) => item.widthPx <= 555), true);
});

test('generate, revise, and tighten all use the same multi-candidate fitter', async () => {
  const grok = async (opts) => {
    if (opts.schemaName === 'resume_bullets') {
      return { bullets: [OVER, ...FILLER] };
    }
    if (opts.schemaName === 'revise_candidates') {
      return {
        items: [OVER, ...FILLER].map((text, index) => ({
          index,
          full: text,
          balanced: text,
          tight: text,
        })),
      };
    }
    const payload = JSON.parse(opts.user);
    assert.equal(Array.isArray(payload.bullets), true);
    assert.equal(payload.hardLimitPx, 555);
    assert.match(payload.instruction, /3 complete grammatical/);
    return candidatePayload(payload, () => ({
      full: FULL,
      balanced: BALANCED,
      tight: TIGHT,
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
