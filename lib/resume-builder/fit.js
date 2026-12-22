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

const REWRITE_TARGET_PX = [540, 520, 500];
const HARD_LIMIT_PX = 555;
const DEFAULT_FIT_BUDGET_MS = 24 * 1000;
const REWRITE_ATTEMPT_TIMEOUT_MS = 8 * 1000;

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

function formatPx(value) {
  return (Math.round(Number(value) * 10) / 10).toFixed(1);
}

export function rewriteInstruction(text, targetPx = REWRITE_TARGET_PX[0]) {
  const widthPx = measureBulletWidthPx(text);
  const cutPx = Math.max(1, Math.ceil(widthPx - Math.min(targetPx, HARD_LIMIT_PX)));
  const cutChars = Math.max(6, Math.round(cutPx / 5.5));
  return [
    `Currently ${formatPx(widthPx)}px, max is ${HARD_LIMIT_PX}px, cut at least ${cutPx}px (~${cutChars}-${cutChars + 4} characters) by tightening wording without dropping the key metric.`,
    `This bullet currently measures ${formatPx(widthPx)}px in 11pt Times New Roman.`,
    `Rewrite it as ONE complete, grammatical, implied first-person past-tense resume sentence ending with a period.`,
    `Hard limit <= ${HARD_LIMIT_PX}px. Target <= ${targetPx}px on this rewrite.`,
    'Keep the strongest metrics, measurement units, and comparative context, including rank, share of total, quota attainment, and industry comparison.',
    'Never chop, slice, or drop words into a fragment.',
    'Never invent numbers.',
    'Never change hours of appointments into appointment counts or any other unit.',
    'Never end on a dangling preposition, conjunction, or article such as and, &, or, while, via, on, in, for, with, to, of, by, at, from, a, an, the, posting, or including.',
  ].join(' ');
}

async function rewriteOverLimitBullet(text, grok, budgetMs, targetPx) {
  const result = await grok({
    system: TIGHTEN_SYSTEM,
    user: JSON.stringify({
      bullets: [text],
      currentWidthPx: Number(formatPx(measureBulletWidthPx(text))),
      hardLimitPx: HARD_LIMIT_PX,
      targetPx,
      cutPx: Math.max(1, Math.ceil(measureBulletWidthPx(text) - Math.min(targetPx, HARD_LIMIT_PX))),
      instruction: rewriteInstruction(text, targetPx),
    }),
    schemaName: 'tightened_bullets',
    schema: BULLETS_SCHEMA,
    temperature: 0.1,
    maxTokens: GROK_MAX_TOKENS.tighten,
    budgetMs,
    attemptTimeoutMs: Math.min(REWRITE_ATTEMPT_TIMEOUT_MS, budgetMs),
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

export async function rewriteBulletsToFit(bullets, { grok = grokJson, allowModel = true, budgetMs = DEFAULT_FIT_BUDGET_MS } = {}) {
  let current = (Array.isArray(bullets) ? bullets : [bullets]).map((item) => completeBullet(item));
  const startedAt = Date.now();

  for (let pass = 0; pass < REWRITE_TARGET_PX.length; pass += 1) {
    const over = current
      .map((text, index) => ({ text, index }))
      .filter(({ text }) => text && needsBulletRewrite(text));
    if (!over.length) break;
    if (!allowModel) break;
    const left = budgetMs - (Date.now() - startedAt);
    if (left < 1500) break;
    const targetPx = REWRITE_TARGET_PX[pass];

    const rewritten = await Promise.all(
      over.map(async ({ text }) => {
        try {
          return await rewriteOverLimitBullet(text, grok, Math.max(1500, left), targetPx);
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
