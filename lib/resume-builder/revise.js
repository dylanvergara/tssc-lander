import { clip } from './http.js';
import { RESUME_BUILDER_LIMITS } from './limits.js';
import { expandBannedShorthandIfFits, sanitizeBullet } from './bullets.js';
import {
  fitGeneratedBullets,
  needsBulletRewrite,
  pickLongestFittingCandidate,
  prepareFitCandidate,
} from './fit.js';
import { measureBulletWidthPx } from './measure.js';

const REVISE_FIT_BUDGET_MS = 20 * 1000;
const REVISE_FIT_ATTEMPT_MS = 10 * 1000;
const VARIANT_KEYS = ['full', 'balanced', 'tight'];

export function bulletText(item) {
  if (typeof item === 'string') return item;
  if (item && typeof item === 'object') return String(item.text || item.bullet || '');
  return String(item || '');
}

export function readRevisionFeedback(value) {
  if (typeof value === 'string') return clip(value, RESUME_BUILDER_LIMITS.maxContextChars);
  if (value == null) return '';
  return clip(String(value), RESUME_BUILDER_LIMITS.maxContextChars);
}

export function readFeedbackHistory(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => readRevisionFeedback(item))
    .filter(Boolean)
    .slice(-8);
}

export function readCurrentBullets(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => sanitizeBullet(clip(bulletText(item), RESUME_BUILDER_LIMITS.maxBulletChars)))
    .filter(Boolean)
    .slice(0, 4);
}

export function bulletsAreUnchanged(previous, next) {
  const left = readCurrentBullets(previous).map((item) => item.replace(/[.]+$/, '').toLowerCase());
  const right = readCurrentBullets(next).map((item) => item.replace(/[.]+$/, '').toLowerCase());
  return left.length === 4 && right.length === 4 && left.every((item, index) => item === right[index]);
}

function establishedNumbers(text) {
  return [...new Set(String(text || '').match(/\d+(?:\.\d+)?/g) || [])];
}

export function droppedPriorRevisionFacts(previous, next, feedback = '') {
  const nextNumbers = new Set(establishedNumbers(readCurrentBullets(next).join(' ')));
  const feedbackNumbers = new Set(establishedNumbers(feedback));
  return establishedNumbers(readCurrentBullets(previous).join(' ')).filter(
    (number) => !nextNumbers.has(number) && !feedbackNumbers.has(number),
  );
}

export function revisionPreserveConstraints({ bullets, feedbackHistory = [] } = {}) {
  return {
    currentBullets: readCurrentBullets(bullets),
    feedbackHistory: readFeedbackHistory(feedbackHistory),
    preserve:
      'Current bullets and the full ordered feedbackHistory are non-negotiable constraints. Apply the newest feedback while strictly preserving every fact and edit established in earlier feedback rounds. If adding a new fact would exceed 555px, place it on the most relevant other bullet or tighten phrasing without deleting an earlier user correction.',
  };
}

export function factualRoleForModel(role) {
  const next = {
    company: String(role?.company || ''),
    title: String(role?.title || ''),
    dates: String(role?.dates || ''),
    roleType: String(role?.roleType || ''),
    originalBullets: Array.isArray(role?.originalBullets) ? role.originalBullets : [],
  };
  const context = String(role?.context || '').trim();
  if (context) next.context = context;
  return next;
}

export function buildRevisionUserPayload({
  role,
  history,
  bullets,
  feedback,
  feedbackHistory = [],
  retry = false,
}) {
  const constraints = revisionPreserveConstraints({ bullets, feedbackHistory });
  return {
    role: factualRoleForModel(role),
    history,
    bullets: constraints.currentBullets,
    currentBullets: constraints.currentBullets,
    feedback,
    feedbackHistory: constraints.feedbackHistory,
    preserveConstraints: constraints,
    instruction: retry
      ? 'The previous draft ignored the user feedback or dropped an earlier correction. Apply the newest feedback now. Change every bullet the feedback affects. Strictly preserve every fact and edit established in earlier feedback rounds, in feedbackHistory, and in the current bullets. If a new fact would push a bullet over 555px, put that fact on the most relevant other bullet or tighten wording without deleting an earlier user correction. NEVER echo casual chat phrasing. Use compact ranges such as $1.5K-$2.5K and 15-25. For each of the 4 bullets, return a full, balanced, and tight complete variant object. Edited bullets must never exceed 555px. Full targets 75 to 86 characters, balanced 66 to 74 characters, and tight is at most 78 characters and at most 520px using only the 1-2 strongest metrics. Use full words such as appointment hours, customer satisfaction, including, technicians, and average.'
      : 'Apply the newest user feedback accurately. Change every bullet the feedback affects. Keep every bullet the user did not ask to change. Honor prior feedback in feedbackHistory. Current bullets and the full ordered feedbackHistory are non-negotiable constraints to preserve. Strictly preserve every fact and edit established in earlier feedback rounds. If adding a new fact to a full bullet would exceed 555px, place the new fact into the most relevant OTHER bullet or tighten phrasing WITHOUT deleting an earlier user correction. Never return the same 4 bullets unchanged. NEVER echo casual chat phrasing. Translate casual descriptions into crisp resume language without inventing facts. Keep distinct facts across the 4 bullets and never repeat the same figure in 3 or more bullets. Do not add unstated qualifiers. If a dollar figure is ambiguous, keep the user wording rather than guessing sales. Use compact ranges such as $1.5K-$2.5K, 15-25, and $180K-$245K. For each of the 4 bullets, return a full, balanced, and tight complete variant object. Edited bullets must never exceed 555px. Full targets 75 to 86 characters and about 470px to 540px, balanced targets 66 to 74 characters and about 415px to 470px, and tight is at most 78 characters and at most 520px using only the 1-2 strongest metrics. Use full words such as appointment hours, customer satisfaction, including, technicians, and average.',
  };
}

export function readBulletVariantItems(result) {
  if (Array.isArray(result?.bullets) && result.bullets.length) {
    return result.bullets.map((bullet, index) => {
      if (typeof bullet === 'string') {
        return { index, full: bullet, balanced: bullet, tight: bullet };
      }
      if (bullet && typeof bullet === 'object') {
        const full = String(bullet.full || bullet.text || bullet.bullet || '');
        return {
          index: bullet.index ?? index,
          full,
          balanced: String(bullet.balanced || full),
          tight: String(bullet.tight || bullet.balanced || full),
        };
      }
      const text = bulletText(bullet);
      return { index, full: text, balanced: text, tight: text };
    });
  }
  if (Array.isArray(result?.items) && result.items.length) return result.items;
  return [];
}

export function readRevisionCandidateItems(result) {
  return readBulletVariantItems(result);
}

function variantsFromRevisionItem(item) {
  if (!item || typeof item !== 'object') {
    const text = bulletText(item);
    return VARIANT_KEYS.map((variant) => ({ variant, text }));
  }
  return VARIANT_KEYS.map((variant) => ({
    variant,
    text: item[variant] || item.full || item.text || '',
  }));
}

export function selectBulletVariants(result, previousBullets = []) {
  const previous = readCurrentBullets(previousBullets);
  const items = readBulletVariantItems(result);
  return [0, 1, 2, 3].map((index) => {
    const item = items.find((entry) => Number(entry?.index) === index) || items[index] || null;
    const prior = previous[index] || '';
    const variants = variantsFromRevisionItem(item);
    const { selected } = pickLongestFittingCandidate(variants, item?.full || variants[0]?.text || prior);
    if (selected?.text) return expandBannedShorthandIfFits(selected.text);
    const fallback = prepareFitCandidate(item?.full || prior) || prior;
    return expandBannedShorthandIfFits(fallback);
  });
}

export function selectRevisedBulletVariants(result, previousBullets = []) {
  return selectBulletVariants(result, previousBullets);
}

export function revisedIndexesNeedingFit(previousBullets, nextBullets) {
  const previous = readCurrentBullets(previousBullets);
  const next = (Array.isArray(nextBullets) ? nextBullets : []).map((item) =>
    expandBannedShorthandIfFits(sanitizeBullet(bulletText(item))),
  );
  return next
    .map((text, index) => {
      if (!text) return null;
      if (measureBulletWidthPx(text) > 555 || needsBulletRewrite(text)) return index;
      return null;
    })
    .filter((index) => index != null);
}

export async function fitRevisedBullets(bullets, options = {}) {
  const previousBullets = options.previousBullets || [];
  const onlyIndexes = Array.isArray(options.onlyIndexes)
    ? options.onlyIndexes
    : previousBullets.length
      ? revisedIndexesNeedingFit(previousBullets, bullets)
      : null;
  if (Array.isArray(onlyIndexes) && onlyIndexes.length === 0) {
    return fitGeneratedBullets(bullets, { ...options, allowModel: false });
  }
  return fitGeneratedBullets(bullets, {
    grok: options.grok,
    allowModel: options.allowModel !== false,
    budgetMs: options.budgetMs ?? REVISE_FIT_BUDGET_MS,
    attemptTimeoutMs: options.attemptTimeoutMs ?? REVISE_FIT_ATTEMPT_MS,
    onlyIndexes,
  });
}
