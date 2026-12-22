import { clip } from './http.js';
import { RESUME_BUILDER_LIMITS } from './limits.js';
import { sanitizeBullet } from './bullets.js';

export function readRevisionFeedback(value) {
  return clip(value, RESUME_BUILDER_LIMITS.maxContextChars);
}

export function readCurrentBullets(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => sanitizeBullet(clip(String(item || ''), RESUME_BUILDER_LIMITS.maxBulletChars)))
    .filter(Boolean)
    .slice(0, 4);
}

export function buildRevisionUserPayload({ role, history, bullets, feedback }) {
  return {
    role,
    history,
    bullets,
    feedback,
    instruction:
      'Apply the user feedback accurately. Keep every bullet the user did not ask to change. Return exactly 4 complete one-line bullets.',
  };
}
