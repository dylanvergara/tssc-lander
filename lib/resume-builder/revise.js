import { clip } from './http.js';
import { RESUME_BUILDER_LIMITS } from './limits.js';
import { sanitizeBullet } from './bullets.js';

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

export function buildRevisionUserPayload({
  role,
  history,
  bullets,
  feedback,
  feedbackHistory = [],
  retry = false,
}) {
  return {
    role,
    history,
    bullets,
    feedback,
    feedbackHistory: readFeedbackHistory(feedbackHistory),
    instruction: retry
      ? 'The previous draft ignored the user feedback and returned the same 4 bullets. Apply the feedback now. Change every bullet the feedback affects. Return exactly 4 complete one-line bullets that are different from the current draft wherever the feedback applies.'
      : 'Apply the user feedback accurately. Change every bullet the feedback affects. Keep every bullet the user did not ask to change. Honor prior feedback in feedbackHistory. Never return the same 4 bullets unchanged. Return exactly 4 complete one-line bullets.',
  };
}
