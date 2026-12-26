import assert from 'node:assert/strict';
import test from 'node:test';
import {
  expandBannedShorthand,
  expandBannedShorthandIfFits,
  hasBannedShorthand,
  sanitizeBullet,
  shorthandNeedsRewrite,
} from './bullets.js';
import { needsBulletRewrite } from './fit.js';
import { produceFittedBullets } from './generate.js';
import { measureBulletWidthPx } from './measure.js';
import { GENERATE_SYSTEM, REVISE_SYSTEM, TIGHTEN_SYSTEM } from './prompts.js';
import {
  fitRevisedBullets,
  revisedIndexesNeedingFit,
  selectRevisedBulletVariants,
} from './revise.js';

const CURRENT = [
  'Booked 100+ appointment hours daily and beat the 80-hour shop target.',
  'Held 92% retention across the service drive for 18 technicians.',
  'Hit 115% efficiency on billed hours versus the shop target.',
  'Ranked #1 of 4 dealerships in customer satisfaction.',
];

const EDITED_OVER = 'Hit 115% efficiency on billed hours and grew monthly gross profit from $180K to $245K across 18 technicians at 92% retention.';
const EDITED_FULL = 'Hit 115% efficiency and grew gross profit from $180K to $245K across 18 technicians.';
const EDITED_BALANCED = 'Hit 115% efficiency and grew gross profit from $180K to $245K.';
const EDITED_TIGHT = 'Hit 115% efficiency on billed hours.';
const STILL_OVER = 'Hit 115% efficiency on billed hours and grew monthly gross profit from $180K to $245K across 18 technicians at 92% retention and shop ranking.';

const VW_SHORTHAND = 'Created processes to book 100+ appt hrs daily, beating the 80-hr target by 25%.';
const VW_EXPANDED = 'Created processes to book 100+ appointment hours daily, beating the 80-hour target by 25%.';
const VW_FITTED = 'Created processes to book 100+ appointment hours daily, beating the 80-hour target.';
const AVG_SHORTHAND = 'Beat the team avg by 25% on booked appointment hours each day.';
const AVG_EXPANDED = 'Beat the team average by 25% on booked appointment hours each day.';

function width(text) {
  return measureBulletWidthPx(text);
}

test('banned shorthand expands when the full words still fit under 555px', () => {
  assert.equal(width(AVG_SHORTHAND) <= 555, true, String(width(AVG_SHORTHAND)));
  assert.equal(width(AVG_EXPANDED) <= 555, true, String(width(AVG_EXPANDED)));
  assert.equal(hasBannedShorthand(AVG_SHORTHAND), true);
  assert.equal(expandBannedShorthand(AVG_SHORTHAND), AVG_EXPANDED);
  assert.equal(expandBannedShorthandIfFits(AVG_SHORTHAND), AVG_EXPANDED);
  assert.equal(sanitizeBullet(AVG_SHORTHAND), AVG_EXPANDED);
  assert.equal(shorthandNeedsRewrite(AVG_SHORTHAND), false);
  assert.equal(expandBannedShorthand('Led 18 techs and incl. night shift, with 92% cust sat.'), 'Led 18 technicians and including night shift, with 92% customer satisfaction.');
});

test('VW shorthand stays a rewrite case when expansion would exceed 555px', () => {
  assert.equal(width(VW_SHORTHAND) <= 555, true, String(width(VW_SHORTHAND)));
  assert.equal(width(VW_EXPANDED) > 555, true, String(width(VW_EXPANDED)));
  assert.equal(expandBannedShorthand(VW_SHORTHAND), VW_EXPANDED);
  assert.equal(expandBannedShorthandIfFits(VW_SHORTHAND), VW_SHORTHAND);
  assert.equal(shorthandNeedsRewrite(VW_SHORTHAND), true);
  assert.equal(needsBulletRewrite(VW_SHORTHAND), true);
  assert.equal(width(VW_FITTED) <= 555, true, String(width(VW_FITTED)));
  assert.equal(hasBannedShorthand(VW_FITTED), false);
});

test('sanitize never shortens appointment, hours, average, or technicians', () => {
  const full = 'Booked 100+ appointment hours daily and beat the 80-hour target versus the team average with 18 technicians.';
  const out = sanitizeBullet(full);
  assert.match(out, /appointment hours/);
  assert.match(out, /80-hour/);
  assert.match(out, /average/);
  assert.match(out, /technicians/);
  assert.equal(/\bappt\b|\bhrs?\b|\bavg\b|\btechs\b/.test(out), false, out);
});

test('revision selection keeps the longest complete variant at or under 555px', () => {
  assert.equal(width(EDITED_OVER) > 555, true, String(width(EDITED_OVER)));
  assert.equal(width(EDITED_FULL) <= 555, true, String(width(EDITED_FULL)));
  const selected = selectRevisedBulletVariants(
    {
      items: [
          { index: 0, full: CURRENT[0], balanced: CURRENT[0], tight: CURRENT[0] },
          { index: 1, full: CURRENT[1], balanced: CURRENT[1], tight: CURRENT[1] },
          { index: 2, full: EDITED_OVER, balanced: EDITED_FULL, tight: EDITED_TIGHT },
          { index: 3, full: CURRENT[3], balanced: CURRENT[3], tight: CURRENT[3] },
      ],
    },
    CURRENT,
  );
  assert.equal(selected[2], EDITED_FULL);
  assert.equal(width(selected[2]) <= 555, true);
  assert.equal(selected[1], CURRENT[1]);
});

test('feedback revisions fit only changed overflow bullets and skip stubby expansion', async () => {
  const calls = [];
  const grok = async (opts) => {
    const payload = JSON.parse(opts.user);
    calls.push({
      schemaName: opts.schemaName,
      budgetMs: opts.budgetMs,
      indexes: (payload.bullets || []).map((entry) => (typeof entry === 'object' ? entry.index : null)),
      instruction: payload.instruction || '',
    });
    if (opts.schemaName === 'revise_bullet_variants' || opts.schemaName === 'revise_candidates') {
      assert.match(payload.instruction, /feedbackHistory|prior feedback|full ordered feedbackHistory/);
      assert.deepEqual(payload.feedbackHistory, ['Change 16 technicians to 18 technicians.']);
      assert.equal(opts.attemptTimeoutMs, 21 * 1000);
      return {
        items: [
          { index: 0, full: CURRENT[0], balanced: CURRENT[0], tight: CURRENT[0] },
          { index: 1, full: CURRENT[1], balanced: CURRENT[1], tight: CURRENT[1] },
          { index: 2, full: EDITED_OVER, balanced: EDITED_FULL, tight: EDITED_TIGHT },
          { index: 3, full: CURRENT[3], balanced: CURRENT[3], tight: CURRENT[3] },
        ],
      };
    }
    throw new Error(`unexpected grok call ${opts.schemaName}`);
  };

  const started = Date.now();
  const produced = await produceFittedBullets({
    revising: true,
    role: { title: 'Service Manager', roleType: 'non-sales' },
    history: [],
    bullets: CURRENT,
    feedback: 'Change bullet 3 to keep 18 technicians and the $180K to $245K gross profit growth.',
    feedbackHistory: ['Change 16 technicians to 18 technicians.'],
    grok,
  });
  assert.equal(Date.now() - started < 2000, true);
  assert.equal(calls.filter((call) => call.schemaName === 'revise_bullet_variants').length, 1);
  assert.equal(calls.some((call) => call.schemaName === 'fit_candidates'), false);
  assert.equal(calls.some((call) => call.schemaName === 'ultra_compact_fit_candidates'), false);
  assert.equal(calls.some((call) => /unused facts|Rewrite a short bullet/.test(call.instruction)), false);
  assert.equal(produced.bullets[2].text, EDITED_FULL);
  assert.equal(produced.bullets.every((item) => item.widthPx <= 555), true);
  assert.equal(produced.overflow, false);
  assert.equal(produced.bullets[1].text.includes('18 technicians'), true);
});

test('a changed fitting revision does not call the multi-candidate fitter', async () => {
  const calls = [];
  const grok = async (opts) => {
    calls.push(opts.schemaName);
    assert.equal(opts.schemaName, 'revise_bullet_variants');
    assert.equal(opts.attemptTimeoutMs, 21 * 1000);
    return {
      items: [
        { index: 0, full: VW_FITTED, balanced: VW_FITTED, tight: VW_FITTED },
        { index: 1, full: CURRENT[1], balanced: CURRENT[1], tight: CURRENT[1] },
        { index: 2, full: CURRENT[2], balanced: CURRENT[2], tight: CURRENT[2] },
        { index: 3, full: CURRENT[3], balanced: CURRENT[3], tight: CURRENT[3] },
      ],
    };
  };
  const produced = await produceFittedBullets({
    revising: true,
    role: { title: 'Service Manager', roleType: 'non-sales' },
    history: [],
    bullets: CURRENT,
    feedback: 'Say we created processes to book 100+ appointment hours daily.',
    grok,
  });
  assert.deepEqual(calls, ['revise_bullet_variants']);
  assert.equal(produced.bullets[0].text, VW_FITTED);
  assert.equal(produced.overflow, false);
});

test('generate rewrites leftover shorthand that cannot expand under 555px', async () => {
  const grok = async (opts) => {
    if (opts.schemaName === 'resume_bullet_variants' || opts.schemaName === 'resume_bullets') {
      return {
        bullets: [
          VW_SHORTHAND,
          CURRENT[1],
          CURRENT[2],
          CURRENT[3],
        ],
      };
    }
    const payload = JSON.parse(opts.user);
    assert.equal(opts.schemaName, 'ultra_compact_fit_candidates');
    assert.equal(payload.bullets.some((entry) => String(entry.text).includes('appt')), true);
    return {
      items: payload.bullets.map((entry) => ({
        index: entry.index,
        full: VW_FITTED,
        balanced: 'Booked 100+ appointment hours daily and beat the 80-hour target.',
        tight: 'Booked 100+ appointment hours daily.',
      })),
    };
  };
  const produced = await produceFittedBullets({
    role: { title: 'Service Manager', roleType: 'non-sales' },
    history: [],
    grok,
  });
  assert.equal(produced.bullets[0].text.includes('appointment hours'), true, produced.bullets[0].text);
  assert.equal(hasBannedShorthand(produced.bullets[0].text), false, produced.bullets[0].text);
  assert.equal(produced.bullets[0].widthPx <= 555, true, produced.bullets[0].text);
});

test('fitRevisedBullets only sends the overflowing changed index to the model', async () => {
  const next = [CURRENT[0], CURRENT[1], EDITED_OVER, CURRENT[3]];
  assert.deepEqual(revisedIndexesNeedingFit(CURRENT, next), [2]);
  const grok = async (opts) => {
    const payload = JSON.parse(opts.user);
    assert.equal(payload.bullets.length, 1);
    assert.equal(payload.bullets[0].index, 2);
    assert.equal(opts.schemaName, 'ultra_compact_fit_candidates');
    assert.equal(opts.budgetMs <= 10000, true);
    assert.deepEqual(opts.models, ['grok-4-1-fast-non-reasoning']);
    return {
      items: [{ index: 2, full: EDITED_FULL, balanced: EDITED_BALANCED, tight: EDITED_TIGHT }],
    };
  };
  const fitted = await fitRevisedBullets(next, {
    grok,
    allowModel: true,
    previousBullets: CURRENT,
    budgetMs: 10000,
  });
  assert.equal(fitted[2].text, EDITED_FULL);
  assert.equal(fitted.every((item) => item.widthPx <= 555), true);
});

test('feedback still fits a changed bullet when every revision variant is over 555px', async () => {
  const calls = [];
  const grok = async (opts) => {
    const payload = JSON.parse(opts.user);
    calls.push(opts.schemaName);
    if (opts.schemaName === 'revise_bullet_variants' || opts.schemaName === 'revise_candidates') {
      return {
        items: [
          { index: 0, full: CURRENT[0], balanced: CURRENT[0], tight: CURRENT[0] },
          { index: 1, full: CURRENT[1], balanced: CURRENT[1], tight: CURRENT[1] },
          { index: 2, full: STILL_OVER, balanced: STILL_OVER, tight: STILL_OVER },
          { index: 3, full: CURRENT[3], balanced: CURRENT[3], tight: CURRENT[3] },
        ],
      };
    }
    assert.equal(opts.schemaName, 'ultra_compact_fit_candidates');
    assert.equal(payload.bullets.length, 1);
    assert.equal(payload.bullets[0].index, 2);
    assert.deepEqual(opts.models, ['grok-4-1-fast-non-reasoning']);
    return {
      items: [{ index: 2, full: EDITED_FULL, balanced: EDITED_BALANCED, tight: EDITED_TIGHT }],
    };
  };
  const produced = await produceFittedBullets({
    revising: true,
    role: { title: 'Service Manager', roleType: 'non-sales' },
    history: [],
    bullets: CURRENT,
    feedback: 'Keep 115% efficiency and add the $180K to $245K gross profit growth.',
    feedbackHistory: ['Change 16 technicians to 18 technicians.'],
    grok,
  });
  assert.equal(calls.includes('ultra_compact_fit_candidates'), true);
  assert.equal(produced.bullets[2].widthPx <= 555, true, produced.bullets[2].text);
  assert.equal(produced.overflow, false);
});

test('revision uses a 46-second primary timeout and preserves feedbackHistory', async () => {
  const grok = async (opts) => {
    const payload = JSON.parse(opts.user);
    assert.equal(opts.schemaName, 'revise_bullet_variants');
    assert.equal(opts.attemptTimeoutMs, 21 * 1000);
    assert.equal(opts.budgetMs, 46 * 1000);
    assert.deepEqual(payload.feedbackHistory, ['Change 16 technicians to 18 technicians.']);
    assert.match(payload.instruction, /feedbackHistory/);
    return {
      bullets: CURRENT.map((text) => ({ full: text, balanced: text, tight: text })),
    };
  };
  const produced = await produceFittedBullets({
    revising: true,
    role: { title: 'Service Manager', roleType: 'non-sales' },
    history: [],
    bullets: CURRENT,
    feedback: 'Keep 18 technicians.',
    feedbackHistory: ['Change 16 technicians to 18 technicians.'],
    grok,
  });
  assert.equal(produced.overflow, false);
  assert.equal(produced.bullets[1].text.includes('18 technicians'), true);
});

test('prompts ban awkward shorthand and keep revision history constraints', () => {
  for (const prompt of [GENERATE_SYSTEM, REVISE_SYSTEM, TIGHTEN_SYSTEM]) {
    assert.match(prompt, /NEVER abbreviate appointment to appt/);
    assert.match(prompt, /hours to hrs/);
    assert.match(prompt, /average to avg/);
    assert.equal(prompt.includes('\u2014'), false);
    assert.equal(prompt.includes('\u00B7'), false);
  }
  assert.match(REVISE_SYSTEM, /feedbackHistory/);
  assert.match(REVISE_SYSTEM, /Never leave an edited bullet over 555px/);
  assert.match(REVISE_SYSTEM, /75 to 86/);
});
