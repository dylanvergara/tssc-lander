import { clip } from './http.js';
import { RESUME_BUILDER_LIMITS } from './limits.js';
import { sanitizeBullet } from './bullets.js';
import { fitGeneratedBullets } from './fit.js';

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
    role,
    history,
    bullets: constraints.currentBullets,
    currentBullets: constraints.currentBullets,
    feedback,
    feedbackHistory: constraints.feedbackHistory,
    preserveConstraints: constraints,
    instruction: retry
      ? 'The previous draft ignored the user feedback or dropped an earlier correction. Apply the newest feedback now. Change every bullet the feedback affects. Strictly preserve every fact and edit established in earlier feedback rounds and in the current bullets. If a new fact would push a bullet over 555px, put that fact on the most relevant other bullet or tighten wording without deleting an earlier user correction. Return exactly 4 complete one-line bullets targeting 72 to 85 characters, about 450px to 530px, and never above 555px.'
      : 'Apply the newest user feedback accurately. Change every bullet the feedback affects. Keep every bullet the user did not ask to change. Honor prior feedback in feedbackHistory. Current bullets and the full ordered feedbackHistory are non-negotiable constraints to preserve. Strictly preserve every fact and edit established in earlier feedback rounds. If adding a new fact to a full bullet would exceed 555px, place the new fact into the most relevant OTHER bullet or tighten phrasing WITHOUT deleting an earlier user correction. Never return the same 4 bullets unchanged. Return exactly 4 complete one-line bullets targeting 72 to 85 characters, about 450px to 530px, and never above 555px.',
  };
}

export async function fitRevisedBullets(bullets, options = {}) {
  return fitGeneratedBullets(bullets, options);
}
