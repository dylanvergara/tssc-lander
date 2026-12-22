import { GROK_MAX_TOKENS, grokJson } from './grok.js';
import {
  applyBulletAbbreviations,
  describeBullet,
  endsOnBrokenPhrase,
  ensureFourBullets,
  preferCompleteBullet,
  sanitizeBullet,
  withTrailingPeriod,
} from './bullets.js';
import { preservesMeasurementUnits } from './big3.js';
import { bulletFitsOneLine, measureBulletWidthPx } from './measure.js';
import { BULLETS_SCHEMA, TIGHTEN_SYSTEM } from './prompts.js';

const REWRITE_PASSES = 2;
const REWRITE_TARGET_PX = 545;
const HARD_LIMIT_PX = 555;

function tidy(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .replace(/\s+%/g, '%')
    .replace(/\s+([,.;])/g, '$1')
    .trim();
}

export function applyLosslessAbbreviations(text) {
  const clean = sanitizeBullet(text);
  if (!clean) return '';
  return tidy(applyBulletAbbreviations(clean));
}

export function needsBulletRewrite(text) {
  const value = String(text || '').trim();
  if (!value) return false;
  if (endsOnBrokenPhrase(value)) return true;
  if (measureBulletWidthPx(value) > HARD_LIMIT_PX) return true;
  return !bulletFitsOneLine(value);
}

export function fitBulletToOneLine(text) {
  return applyLosslessAbbreviations(text);
}

export function ensureFittedPeriod(text) {
  let value = sanitizeBullet(String(text || '').replace(/[.!?]+$/, ''));
  if (!value) return '';
  if (needsBulletRewrite(value) || needsBulletRewrite(withTrailingPeriod(value))) {
    value = applyLosslessAbbreviations(value);
  }
  return withTrailingPeriod(value);
}

function completeBullet(text) {
  return ensureFittedPeriod(text);
}

function rewriteInstruction(text) {
  const widthPx = Math.round(measureBulletWidthPx(text));
  return [
    `This bullet currently measures ${widthPx}px in 11pt Times New Roman.`,
    `Rewrite it as ONE complete, grammatical, implied first-person past-tense resume sentence ending with a period.`,
    `Hard limit <= ${REWRITE_TARGET_PX}px, roughly <= 80 characters.`,
    'Keep the strongest metrics, measurement units, and comparative context, including rank, share of total, quota attainment, and industry comparison.',
    'Never chop, slice, or drop words into a fragment.',
    'Never invent numbers.',
    'Never change hours of appointments into appointment counts or any other unit.',
    'Never end on a dangling preposition, conjunction, or article such as and, &, or, while, via, on, in, for, with, to, of, by, at, from, a, an, the, posting, or including.',
  ].join(' ');
}

async function rewriteOverLimitBullet(text, grok, budgetMs) {
  const result = await grok({
    system: TIGHTEN_SYSTEM,
    user: JSON.stringify({
      bullets: [text],
      currentWidthPx: Math.round(measureBulletWidthPx(text)),
      hardLimitPx: REWRITE_TARGET_PX,
      instruction: rewriteInstruction(text),
    }),
    schemaName: 'tightened_bullets',
    schema: BULLETS_SCHEMA,
    temperature: 0.1,
    maxTokens: GROK_MAX_TOKENS.tighten,
    budgetMs,
    attemptTimeoutMs: Math.min(12 * 1000, budgetMs),
  });
  const next = Array.isArray(result?.bullets) ? result.bullets[0] : result?.bullet;
  if (next && !preservesMeasurementUnits(text, next)) return text;
  return preferCompleteBullet(text, next);
}

function chooseRewrite(previous, rewritten) {
  const prior = completeBullet(previous);
  const next = completeBullet(preferCompleteBullet(previous, rewritten));
  if (!next || endsOnBrokenPhrase(next)) return prior;
  if (!needsBulletRewrite(next)) return next;
  if (needsBulletRewrite(prior) && measureBulletWidthPx(next) <= measureBulletWidthPx(prior)) {
    return next;
  }
  return prior;
}

function describeFitted(text) {
  const described = describeBullet(completeBullet(text));
  const overflow = described.widthPx > HARD_LIMIT_PX || needsBulletRewrite(described.text);
  return {
    ...described,
    fits: !overflow && described.widthPx <= HARD_LIMIT_PX,
    overflow,
  };
}

export async function rewriteBulletsToFit(bullets, { grok = grokJson, allowModel = true, budgetMs = 16 * 1000 } = {}) {
  let current = (Array.isArray(bullets) ? bullets : [bullets]).map((item) => completeBullet(item));
  const startedAt = Date.now();

  for (let pass = 0; pass < REWRITE_PASSES; pass += 1) {
    const over = current
      .map((text, index) => ({ text, index }))
      .filter(({ text }) => text && needsBulletRewrite(text));
    if (!over.length) break;
    if (!allowModel) break;
    const left = budgetMs - (Date.now() - startedAt);
    if (left < 1500) break;

    const rewritten = await Promise.all(
      over.map(async ({ text }) => {
        try {
          return await rewriteOverLimitBullet(text, grok, Math.max(1500, left));
        } catch {
          return text;
        }
      }),
    );

    over.forEach(({ index }, offset) => {
      current[index] = chooseRewrite(current[index], rewritten[offset]);
    });
  }

  return current.map((text) => describeFitted(text));
}

export async function fitGeneratedBullets(bullets, options = {}) {
  return rewriteBulletsToFit(ensureFourBullets(bullets), options);
}

export function bulletsOverflow(fitted) {
  return (Array.isArray(fitted) ? fitted : []).some((item) => item?.overflow || item?.widthPx > HARD_LIMIT_PX);
}
