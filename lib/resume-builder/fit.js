import { GROK_MAX_TOKENS, grokJson, logResumeBuilderEvent, readGrokTelemetry } from './grok.js';
import {
  applyBulletAbbreviations,
  describeBullet,
  endsOnBrokenPhrase,
  ensureFourBullets,
  expandBannedShorthandIfFits,
  hasBannedShorthand,
  rewriteImpliedFirstPerson,
  sanitizeBullet,
  shorthandNeedsRewrite,
  withTrailingPeriod,
} from './bullets.js';
import { preservesMeasurementUnits } from './big3.js';
import { bulletFitsOneLine, measureBulletWidthPx } from './measure.js';
import { replaceBrandPunctuation } from './punctuation.js';
import { FIT_CANDIDATES_SCHEMA, TIGHTEN_SYSTEM, ULTRA_COMPACT_SYSTEM } from './prompts.js';

const HARD_LIMIT_PX = 555;
const CHAR_BUDGET = 95;
const DEFAULT_FIT_BUDGET_MS = 40 * 1000;
const FIT_ATTEMPT_TIMEOUT_MS = 20 * 1000;
const MIN_CALL_MS = 1500;
const VARIANT_KEYS = ['full', 'balanced', 'tight'];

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
  return expandBannedShorthandIfFits(tidy(applyBulletAbbreviations(clean)));
}

export function needsBulletRewrite(text) {
  const value = String(text || '').trim();
  if (!value) return false;
  if (endsOnBrokenPhrase(value)) return true;
  if (measureBulletWidthPx(value) > HARD_LIMIT_PX) return true;
  if (shorthandNeedsRewrite(value)) return true;
  if (value.length > CHAR_BUDGET) return true;
  return !bulletFitsOneLine(value);
}

export function fitBulletToOneLine(text) {
  return applyLosslessAbbreviations(text);
}

export function ensureFittedPeriod(text) {
  let value = sanitizeBullet(String(text || '').replace(/[.!?]+$/, ''));
  if (!value) return '';
  value = expandBannedShorthandIfFits(value);
  if (needsBulletRewrite(value) || needsBulletRewrite(withTrailingPeriod(value))) {
    value = applyLosslessAbbreviations(value);
    value = expandBannedShorthandIfFits(value);
  }
  return withTrailingPeriod(value);
}

function completeBullet(text) {
  return ensureFittedPeriod(text);
}

function formatPx(value) {
  return (Math.round(Number(value) * 10) / 10).toFixed(1);
}

function logFitEvent(event) {
  try {
    logResumeBuilderEvent(event);
  } catch (error) {
    console.error('[resume-builder] fit log failed', error);
  }
}

function wordCount(text) {
  return String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

export function prepareFitCandidate(text) {
  const cleaned = rewriteImpliedFirstPerson(
    replaceBrandPunctuation(tidy(String(text || '').replace(/^[-*]\s+/, ''))),
  );
  if (!cleaned) return '';
  return withTrailingPeriod(expandBannedShorthandIfFits(cleaned).replace(/[.!?]+$/, ''));
}

export function isCompleteFitCandidate(text) {
  const value = prepareFitCandidate(text);
  if (!value) return false;
  if (!/^[A-Z]/.test(value)) return false;
  if (wordCount(value) < 5) return false;
  if (endsOnBrokenPhrase(value)) return false;
  if (!/\b(?:[A-Za-z]+ed|built|held|hit|led|won|ran|grew|made|took|drove|wrote|kept|sold|set|cut|met|beat|sent|spent|brought|taught)\b/i.test(value)) {
    return false;
  }
  return true;
}

export function inspectFitCandidate(text, original = '') {
  const prepared = prepareFitCandidate(text);
  const widthPx = prepared ? measureBulletWidthPx(prepared) : 0;
  const complete = isCompleteFitCandidate(prepared);
  const unitsOk = !original || preservesMeasurementUnits(original, prepared);
  const fits = Boolean(prepared) && widthPx <= HARD_LIMIT_PX;
  let reason = '';
  if (!prepared) reason = 'empty';
  else if (!complete) reason = 'broken_fragment';
  else if (!unitsOk) reason = 'unit_change';
  else if (!fits) reason = 'over_limit';
  return {
    text: prepared,
    widthPx: Number(formatPx(widthPx)),
    chars: prepared.length,
    complete,
    unitsOk,
    fits,
    valid: complete && unitsOk && fits,
    reason,
  };
}

export function pickLongestFittingCandidate(candidates, original = '') {
  const inspected = (Array.isArray(candidates) ? candidates : [])
    .map((item, index) => {
      const raw = typeof item === 'string' ? item : item?.text;
      const variant = typeof item === 'string' ? VARIANT_KEYS[index] || `candidate_${index}` : item?.variant;
      return { variant, ...inspectFitCandidate(raw, original) };
    })
    .filter((item) => item.text);

  const valid = inspected.filter((item) => item.valid);
  valid.sort((left, right) => {
    if (right.widthPx !== left.widthPx) return right.widthPx - left.widthPx;
    return right.chars - left.chars;
  });
  return {
    selected: valid[0] || null,
    inspected,
    rejected: inspected.filter((item) => !item.valid),
  };
}

function finishSelectedCandidate(text) {
  const prepared = prepareFitCandidate(text);
  if (!prepared) return '';
  if (measureBulletWidthPx(prepared) <= HARD_LIMIT_PX && !endsOnBrokenPhrase(prepared)) {
    return prepared;
  }
  return completeBullet(prepared);
}

function describeFitted(text) {
  const finished = finishSelectedCandidate(text) || completeBullet(text);
  const described = describeBullet(finished);
  const widthPx = Number(formatPx(measureBulletWidthPx(finished)));
  const overflow = widthPx > HARD_LIMIT_PX;
  return {
    ...described,
    text: finished,
    chars: finished.length,
    widthPx,
    fits: !overflow && widthPx <= HARD_LIMIT_PX && !endsOnBrokenPhrase(finished),
    overflow,
  };
}

function overLimitEntries(bullets, onlyIndexes = null) {
  const allowed = Array.isArray(onlyIndexes) ? new Set(onlyIndexes) : null;
  return bullets
    .map((text, index) => ({ text, index, widthPx: measureBulletWidthPx(text) }))
    .filter(({ text, index }) => {
      if (allowed && !allowed.has(index)) return false;
      return Boolean(text) && needsBulletRewrite(text);
    });
}

function readCandidateItems(result) {
  if (Array.isArray(result?.items)) return result.items;
  if (Array.isArray(result?.rewrites)) return result.rewrites;
  if (Array.isArray(result?.bullets)) {
    return result.bullets.map((bullet, index) => ({ index, full: bullet, balanced: '', tight: '' }));
  }
  return [];
}

function variantsFromItem(item, keys) {
  if (!item || typeof item !== 'object') {
    return keys.map((variant) => ({ variant, text: '' }));
  }
  if (Array.isArray(item.candidates)) {
    return item.candidates.map((text, index) => ({
      variant: keys[index] || `candidate_${index}`,
      text,
    }));
  }
  return keys.map((variant) => ({ variant, text: item[variant] || item[variant.replace('short', '')] || '' }));
}

function matchItem(items, entry, offset) {
  const byIndex = items.find((item) => Number(item?.index) === entry.index);
  if (byIndex) return byIndex;
  return items[offset] || null;
}

async function requestFitCandidates({ grok, bullets, budgetMs, fallback = false, attemptTimeoutMs = FIT_ATTEMPT_TIMEOUT_MS }) {
  const startedAt = Date.now();
  const payloadBullets = bullets.map((entry) => ({
    index: entry.index,
    text: entry.text,
    widthPx: Number(formatPx(entry.widthPx)),
    chars: String(entry.text || '').length,
  }));
  const instruction = fallback
    ? 'Every previous candidate still measured above 555px. Return 3 ultra-compact complete grammatical variants for each bullet: full at most 64 characters, balanced at most 56 characters, and tight at most 48 characters. Keep the key metric, measurement units, and Big 3 context. Use full words. Never chop into a fragment.'
    : 'For every over-limit bullet, return 3 complete grammatical natural-English variants: full targeting 78 to 86 characters and about 490px to 540px, balanced targeting 68 to 76 characters and about 430px to 485px, and tight targeting 55 to 66 characters and about 350px to 425px. Keep the key metric, measurement units, and Big 3 context. Use full words. Never chop into a fragment.';

  const result = await grok({
    system: fallback ? ULTRA_COMPACT_SYSTEM : TIGHTEN_SYSTEM,
    user: JSON.stringify({
      bullets: payloadBullets,
      hardLimitPx: HARD_LIMIT_PX,
      fallback,
      variants: fallback
        ? {
            full: { maxChars: 64 },
            balanced: { maxChars: 56 },
            tight: { maxChars: 48 },
          }
        : {
            full: { chars: '78 to 86', px: '490 to 540' },
            balanced: { chars: '68 to 76', px: '430 to 485' },
            tight: { chars: '55 to 66', px: '350 to 425' },
          },
      instruction,
    }),
    schemaName: fallback ? 'ultra_compact_fit_candidates' : 'fit_candidates',
    schema: FIT_CANDIDATES_SCHEMA,
    temperature: 0.1,
    maxTokens: GROK_MAX_TOKENS.tighten,
    budgetMs,
    attemptTimeoutMs: Math.min(attemptTimeoutMs, FIT_ATTEMPT_TIMEOUT_MS, budgetMs),
  });

  return {
    result,
    telemetry: readGrokTelemetry(result),
    latencyMs: Date.now() - startedAt,
  };
}

function applyCandidateSelection(current, over, items, keys, meta) {
  over.forEach((entry, offset) => {
    const item = matchItem(items, entry, offset);
    const variants = variantsFromItem(item, keys);
    const { selected, rejected } = pickLongestFittingCandidate(variants, entry.text);
    for (const candidate of rejected) {
      logFitEvent({
        event: 'fit_candidate_rejected',
        index: entry.index,
        variant: candidate.variant,
        reason: candidate.reason,
        widthPx: candidate.widthPx,
        chars: candidate.chars,
        originalWidthPx: Number(formatPx(entry.widthPx)),
        model: meta.model || null,
        latencyMs: meta.latencyMs,
        fallback: Boolean(meta.fallback),
      });
    }
    if (selected) {
      current[entry.index] = finishSelectedCandidate(selected.text);
      logFitEvent({
        event: 'fit_candidate_selected',
        index: entry.index,
        variant: selected.variant,
        widthPx: selected.widthPx,
        chars: selected.chars,
        originalWidthPx: Number(formatPx(entry.widthPx)),
        model: meta.model || null,
        latencyMs: meta.latencyMs,
        fallback: Boolean(meta.fallback),
      });
      return;
    }
    logFitEvent({
      event: 'fit_candidate_none_valid',
      index: entry.index,
      originalWidthPx: Number(formatPx(entry.widthPx)),
      originalChars: String(entry.text || '').length,
      model: meta.model || null,
      latencyMs: meta.latencyMs,
      fallback: Boolean(meta.fallback),
      rejected: rejected.map((candidate) => ({
        variant: candidate.variant,
        reason: candidate.reason,
        widthPx: candidate.widthPx,
      })),
    });
  });
}

export async function rewriteBulletsToFit(
  bullets,
  {
    grok = grokJson,
    allowModel = true,
    budgetMs = DEFAULT_FIT_BUDGET_MS,
    onlyIndexes = null,
    attemptTimeoutMs = FIT_ATTEMPT_TIMEOUT_MS,
  } = {},
) {
  let current = (Array.isArray(bullets) ? bullets : [bullets]).map((item) => completeBullet(item));
  const startedAt = Date.now();
  const remaining = () => budgetMs - (Date.now() - startedAt);

  let over = overLimitEntries(current, onlyIndexes);
  if (!over.length || !allowModel) {
    return current.map((text) => describeFitted(text));
  }

  const runPass = async (fallback) => {
    over = overLimitEntries(current, onlyIndexes);
    if (!over.length) return;
    const left = remaining();
    if (left < MIN_CALL_MS) {
      logFitEvent({
        event: 'fit_rewrite_skipped',
        reason: 'budget_exhausted',
        remainingMs: left,
        fallback,
        overflowWidthsPx: over.map((entry) => Number(formatPx(entry.widthPx))),
      });
      return;
    }
    try {
      const { result, telemetry, latencyMs } = await requestFitCandidates({
        grok,
        bullets: over,
        budgetMs: Math.max(MIN_CALL_MS, left),
        fallback,
        attemptTimeoutMs,
      });
      applyCandidateSelection(current, over, readCandidateItems(result), VARIANT_KEYS, {
        model: telemetry?.model || null,
        latencyMs: telemetry?.latencyMs || latencyMs,
        fallback,
      });
    } catch (error) {
      logFitEvent({
        event: 'fit_rewrite_failed',
        fallback,
        error: error?.message || String(error),
        status: error?.status || null,
        latencyMs: Date.now() - startedAt,
        remainingMs: remaining(),
        overflowWidthsPx: over.map((entry) => Number(formatPx(entry.widthPx))),
      });
    }
  };

  await runPass(false);
  if (overLimitEntries(current, onlyIndexes).some((entry) => measureBulletWidthPx(entry.text) > HARD_LIMIT_PX || hasBannedShorthand(entry.text))) {
    await runPass(true);
  }

  return current.map((text) => describeFitted(text));
}

export async function fitGeneratedBullets(bullets, options = {}) {
  return rewriteBulletsToFit(ensureFourBullets(bullets), options);
}

export function bulletsOverflow(fitted) {
  return (Array.isArray(fitted) ? fitted : []).some((item) => {
    const text = typeof item === 'string' ? item : item?.text;
    const widthPx = typeof item === 'object' && item && Number.isFinite(item.widthPx)
      ? item.widthPx
      : measureBulletWidthPx(text);
    return widthPx > HARD_LIMIT_PX;
  });
}

export function rewriteInstruction(text, targetPx = 530) {
  const widthPx = measureBulletWidthPx(text);
  return [
    `Currently ${formatPx(widthPx)}px, max is ${HARD_LIMIT_PX}px.`,
    `Rewrite as 3 complete grammatical variants targeting full 78 to 86 characters, balanced 68 to 76 characters, and tight 55 to 66 characters.`,
    `Hard limit <= ${HARD_LIMIT_PX}px. Prefer the longest complete variant that measures <= ${HARD_LIMIT_PX}px.`,
    `Target around ${targetPx}px.`,
  ].join(' ');
}
