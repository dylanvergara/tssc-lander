import {
  GROK_FAST_TRIM_MODEL,
  GROK_MAX_TOKENS,
  grokJson,
  logResumeBuilderEvent,
  readGrokTelemetry,
} from './grok.js';
import {
  applyBulletAbbreviations,
  describeBullet,
  endsOnBrokenPhrase,
  ensureFourBullets,
  expandBannedShorthandIfFits,
  hasBannedShorthand,
  preferAndOverAmpersand,
  rewriteImpliedFirstPerson,
  sanitizeBullet,
  shorthandNeedsRewrite,
  stripLeadingFirstPersonI,
  withTrailingPeriod,
} from './bullets.js';
import { preservesMeasurementUnits } from './big3.js';
import { bulletFitsOneLine, measureBulletWidthPx } from './measure.js';
import { replaceBrandPunctuation } from './punctuation.js';
import { FAST_TRIM_SCHEMA, ULTRA_COMPACT_SYSTEM } from './prompts.js';

const HARD_LIMIT_PX = 555;
const CHAR_BUDGET = 95;
const DEFAULT_FIT_BUDGET_MS = 20 * 1000;
const FAST_TRIM_TIMEOUT_MS = 10 * 1000;
const FAST_TRIM_ATTEMPTS = 2;
const MIN_CALL_MS = 1500;
const VARIANT_KEYS = ['full', 'balanced', 'tight'];
const TRIM_VARIANT_KEYS = ['short', 'shorter', 'shortest'];
const TRIM_TARGET_PX = 545;
const TRIM_TARGET_CHARS = 82;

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
  const cleaned = stripLeadingFirstPersonI(
    rewriteImpliedFirstPerson(
      replaceBrandPunctuation(tidy(String(text || '').replace(/^[-*]\s+/, ''))),
    ),
  );
  if (!cleaned) return '';
  return withTrailingPeriod(
    preferAndOverAmpersand(expandBannedShorthandIfFits(cleaned)).replace(/[.!?]+$/, ''),
  );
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
  const shorthandFree = Boolean(prepared) && !hasBannedShorthand(prepared);
  let reason = '';
  if (!prepared) reason = 'empty';
  else if (!complete) reason = 'broken_fragment';
  else if (!unitsOk) reason = 'unit_change';
  else if (!shorthandFree) reason = 'banned_shorthand';
  else if (!fits) reason = 'over_limit';
  return {
    text: prepared,
    widthPx: Number(formatPx(widthPx)),
    chars: prepared.length,
    complete,
    unitsOk,
    fits,
    shorthandFree,
    valid: complete && unitsOk && fits && shorthandFree,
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
    return result.bullets.map((bullet, index) => {
      if (bullet && typeof bullet === 'object') {
        return {
          index: bullet.index ?? index,
          full: bullet.full || bullet.short || bullet.text || '',
          balanced: bullet.balanced || bullet.shorter || '',
          tight: bullet.tight || bullet.shortest || '',
          short: bullet.short || bullet.full || bullet.text || '',
          shorter: bullet.shorter || bullet.balanced || '',
          shortest: bullet.shortest || bullet.tight || '',
        };
      }
      return { index, full: bullet, balanced: '', tight: '' };
    });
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
  return keys.map((variant, index) => ({
    variant,
    text:
      item[variant] ||
      item[VARIANT_KEYS[index]] ||
      item[TRIM_VARIANT_KEYS[index]] ||
      '',
  }));
}

function matchItem(items, entry, offset) {
  const byIndex = items.find((item) => Number(item?.index) === entry.index);
  if (byIndex) return byIndex;
  return items[offset] || null;
}

function trimTargetLine(entry) {
  const widthPx = formatPx(entry.widthPx);
  const chars = String(entry.text || '').length;
  return `${widthPx}px, ${chars} chars -> must be <= ${TRIM_TARGET_PX}px / <= ${TRIM_TARGET_CHARS} chars`;
}

async function requestUltraCompactBullets({ grok, bullets, budgetMs, attemptTimeoutMs = FAST_TRIM_TIMEOUT_MS }) {
  const startedAt = Date.now();
  const payloadBullets = bullets.map((entry) => ({
    index: entry.index,
    text: entry.text,
    widthPx: Number(formatPx(entry.widthPx)),
    chars: String(entry.text || '').length,
    mustFit: trimTargetLine(entry),
  }));
  const measurements = payloadBullets.map((entry) => `Bullet ${entry.index + 1}: ${entry.mustFit}`).join(' ');
  const instruction =
    `${measurements}. Every listed bullet still measures above 555px or still contains banned shorthand. Return 3 progressively shorter complete-sentence candidates for each bullet: short, shorter, and shortest. Keep the 1-2 strongest metrics, measurement units, and Big 3 context. Never drop exact units such as "100+ appointment hours". ALWAYS write numbers, dollar amounts, percentages, and rankings as compact digits and standard symbols ($1.2M, $245K, $1.5K-$2.5K, 75%, 140%, 60-80, 10, 12-15, #1, #2, 100+). NEVER spell out numbers or units. Use full words without banned shorthand such as appt, hrs, avg, techs, incl., cust sat, mgmt, rev, dept, or perf. Prefer "and" over "&" when the line still fits under 555px. Start with the past-tense verb. Never start with "I ". Never chop into a fragment.`;

  const result = await grok({
    system: ULTRA_COMPACT_SYSTEM,
    user: JSON.stringify({
      bullets: payloadBullets,
      hardLimitPx: HARD_LIMIT_PX,
      targetPx: TRIM_TARGET_PX,
      targetChars: TRIM_TARGET_CHARS,
      fallback: true,
      variants: {
        short: { maxChars: TRIM_TARGET_CHARS, maxPx: TRIM_TARGET_PX },
        shorter: { maxChars: 74, maxPx: 500 },
        shortest: { maxChars: 66, maxPx: 450 },
      },
      instruction,
    }),
    schemaName: 'ultra_compact_fit_candidates',
    schema: FAST_TRIM_SCHEMA,
    temperature: 0.1,
    maxTokens: GROK_MAX_TOKENS.tighten,
    budgetMs,
    attemptTimeoutMs: Math.min(attemptTimeoutMs, FAST_TRIM_TIMEOUT_MS, budgetMs),
    models: [GROK_FAST_TRIM_MODEL],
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

function bulletStillNeedsTrim(text) {
  return Boolean(text) && (measureBulletWidthPx(text) > HARD_LIMIT_PX || hasBannedShorthand(text) || needsBulletRewrite(text));
}

export async function rewriteBulletsToFit(
  bullets,
  {
    grok = grokJson,
    allowModel = true,
    budgetMs = DEFAULT_FIT_BUDGET_MS,
    onlyIndexes = null,
    attemptTimeoutMs = FAST_TRIM_TIMEOUT_MS,
  } = {},
) {
  let current = (Array.isArray(bullets) ? bullets : [bullets]).map((item) => completeBullet(item));
  const startedAt = Date.now();
  const remaining = () => budgetMs - (Date.now() - startedAt);

  let over = overLimitEntries(current, onlyIndexes);
  if (!over.length || !allowModel) {
    return current.map((text) => describeFitted(text));
  }

  const runTrimAttempt = async (attempt) => {
    over = attempt === 1
      ? overLimitEntries(current, onlyIndexes)
      : current
          .map((text, index) => ({ text, index, widthPx: measureBulletWidthPx(text) }))
          .filter(({ text, index, widthPx }) => {
            if (Array.isArray(onlyIndexes) && !onlyIndexes.includes(index)) return false;
            return Boolean(text) && widthPx > HARD_LIMIT_PX;
          });
    if (!over.length) return;

    const left = remaining();
    if (left < MIN_CALL_MS) {
      logFitEvent({
        event: 'fit_rewrite_skipped',
        reason: 'budget_exhausted',
        remainingMs: left,
        fallback: true,
        attempt,
        overflowWidthsPx: over.map((entry) => Number(formatPx(entry.widthPx))),
        model: GROK_FAST_TRIM_MODEL,
      });
      return;
    }

    const trimBudget = Math.max(
      MIN_CALL_MS,
      Math.min(FAST_TRIM_TIMEOUT_MS, left, attemptTimeoutMs || FAST_TRIM_TIMEOUT_MS),
    );
    try {
      const payload = await requestUltraCompactBullets({
        grok,
        bullets: over,
        budgetMs: trimBudget,
        attemptTimeoutMs: trimBudget,
      });
      applyCandidateSelection(current, over, readCandidateItems(payload.result), TRIM_VARIANT_KEYS, {
        model: payload.telemetry?.model || GROK_FAST_TRIM_MODEL,
        latencyMs: payload.telemetry?.latencyMs || payload.latencyMs,
        fallback: true,
      });
    } catch (error) {
      logFitEvent({
        event: 'fit_rewrite_failed',
        fallback: true,
        attempt,
        error: error?.message || String(error),
        status: error?.status || null,
        latencyMs: Date.now() - startedAt,
        remainingMs: remaining(),
        overflowWidthsPx: over.map((entry) => Number(formatPx(entry.widthPx))),
        model: GROK_FAST_TRIM_MODEL,
      });
    }
  };

  for (let attempt = 1; attempt <= FAST_TRIM_ATTEMPTS; attempt += 1) {
    await runTrimAttempt(attempt);
    const stillOver = current.some((text, index) => {
      if (Array.isArray(onlyIndexes) && !onlyIndexes.includes(index)) return false;
      return Boolean(text) && measureBulletWidthPx(text) > HARD_LIMIT_PX;
    });
    if (!stillOver) break;
  }

  over = overLimitEntries(current, onlyIndexes).filter((entry) => bulletStillNeedsTrim(entry.text));
  if (over.length) {
    logFitEvent({
      event: 'fit_rewrite_remaining',
      fallback: true,
      remainingMs: remaining(),
      overflowWidthsPx: over.map((entry) => Number(formatPx(entry.widthPx))),
      model: GROK_FAST_TRIM_MODEL,
    });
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
