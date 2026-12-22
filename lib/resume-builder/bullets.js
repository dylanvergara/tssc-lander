import { RESUME_BUILDER_LIMITS } from './limits.js';
import { bulletFitsOneLine, measureBulletWidthPx, trimBulletToFit } from './measure.js';
import { replaceBrandPunctuation } from './punctuation.js';

const BANNED = [
  [/\bspearheaded\b/gi, 'led'],
  [/\bsynergized\b/gi, 'worked with'],
  [/\bleveraged\b/gi, 'used'],
  [/\borchestrated\b/gi, 'ran'],
  [/\butilized\b/gi, 'used'],
  [/\bdelve(?:d|s)?\b/gi, 'looked'],
];

export function sanitizeBullet(text) {
  let value = replaceBrandPunctuation(String(text || ''))
    .replace(/[\u2013\u2012\u2015]/g, '-')
    .replace(/[•●▪◦]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  value = value.replace(/^[-*]\s+/, '');
  for (const [pattern, replacement] of BANNED) {
    value = value.replace(pattern, replacement);
  }
  if (value.length > RESUME_BUILDER_LIMITS.maxBulletChars) {
    value = value.slice(0, RESUME_BUILDER_LIMITS.maxBulletChars).trim();
  }
  return value;
}

export function describeBullet(text) {
  const clean = sanitizeBullet(text);
  const widthPx = Math.round(measureBulletWidthPx(clean) * 10) / 10;
  return {
    text: clean,
    chars: clean.length,
    widthPx,
    fits: bulletFitsOneLine(clean),
  };
}

export function tightenBulletLocally(text) {
  return describeBullet(trimBulletToFit(sanitizeBullet(text)));
}

export function ensureFourBullets(bullets) {
  const list = Array.isArray(bullets) ? bullets.map((item) => sanitizeBullet(item)).filter(Boolean) : [];
  while (list.length < 4) list.push('');
  return list.slice(0, 4);
}
