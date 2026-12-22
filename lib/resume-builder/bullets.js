import { RESUME_BUILDER_LIMITS } from './limits.js';
import { bulletFitsOneLine, measureBulletWidthPx } from './measure.js';
import { replaceBrandPunctuation } from './punctuation.js';

const BANNED = [
  [/\bspearheaded\b/gi, 'led'],
  [/\bsynergized\b/gi, 'worked with'],
  [/\bleveraged\b/gi, 'used'],
  [/\borchestrated\b/gi, 'ran'],
  [/\butilized\b/gi, 'used'],
  [/\bdelve(?:d|s)?\b/gi, 'looked'],
];

// Longer phrases first so "account executives" becomes AEs before any shorter cut.
const ABBREVIATIONS = [
  [/\bBusiness Development Representatives\b/gi, 'BDRs'],
  [/\bBusiness Development Representative\b/gi, 'BDR'],
  [/\bSales Development Representatives\b/gi, 'SDRs'],
  [/\bSales Development Representative\b/gi, 'SDR'],
  [/\baccount executives\b/gi, 'AEs'],
  [/\baccount executive\b/gi, 'AE'],
  [/\bkey performance indicators\b/gi, 'KPIs'],
  [/\bkey performance indicator\b/gi, 'KPI'],
  [/\bcustomer relationship management\b/gi, 'CRM'],
  [/\bper week\b/gi, '/wk'],
  [/\bper month\b/gi, '/mo'],
  [/\bper day\b/gi, '/day'],
  [/\bper year\b/gi, '/yr'],
  [/\bapproximately\s*/gi, '~'],
  [/\baverage\b/gi, 'avg'],
  [/\bversus\b/gi, 'vs.'],
  [/(?<!^)\band\b/gi, '&'],
];

const DANGLING = new Set([
  'a', 'an', 'the',
  'for', 'with', 'to', 'of', 'in', 'on', 'at', 'by', 'from', 'as', 'into',
  'over', 'under', 'about', 'via', 'per', 'and', 'or', 'but', 'nor',
  'while', 'during', 'including', 'across', 'after', 'before', 'without',
  'within', 'through', 'than', 'that', 'which', 'who', 'their', 'its',
]);

function tidy(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;])/g, '$1')
    .trim();
}

function coreWord(token) {
  return String(token || '')
    .toLowerCase()
    .replace(/^[("'`]+|[)"'`,.;:]+$/g, '');
}

export function endsOnBrokenPhrase(text) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return false;
  const last = coreWord(words[words.length - 1]);
  const prev = words.length > 1 ? coreWord(words[words.length - 2]) : '';
  if (!last) return false;
  if (prev === 'for' && last === 'account') return true;
  return DANGLING.has(last);
}

function stripDanglingTail(value) {
  let words = tidy(value).split(/\s+/).filter(Boolean);
  while (words.length > 1 && endsOnBrokenPhrase(words.join(' '))) {
    const last = coreWord(words[words.length - 1]);
    const prev = coreWord(words[words.length - 2] || '');
    if (prev === 'for' && last === 'account') words = words.slice(0, -2);
    else words.pop();
  }
  if (words.length <= 1 && endsOnBrokenPhrase(words.join(' '))) return '';
  return tidy(words.join(' ')).replace(/[.,;:]+$/, '').trim();
}

function capCompletePhrase(value, max) {
  if (value.length <= max) return value;
  const window = value.slice(0, max);
  let boundary = -1;
  for (const mark of ['. ', '; ', ', ']) {
    boundary = Math.max(boundary, window.lastIndexOf(mark));
  }
  let cut;
  if (boundary >= 40) cut = value.slice(0, boundary);
  else {
    const space = window.lastIndexOf(' ');
    cut = space > 24 ? value.slice(0, space) : window.replace(/\S+$/, '');
  }
  const finished = stripDanglingTail(cut);
  if (finished.length <= max) return finished;
  const space = finished.lastIndexOf(' ', max);
  return stripDanglingTail(finished.slice(0, space > 24 ? space : max));
}

function applyBulletAbbreviations(text) {
  let value = String(text || '');
  for (const [pattern, replacement] of ABBREVIATIONS) {
    value = value.replace(pattern, replacement);
  }
  return tidy(value);
}

export function withTrailingPeriod(text) {
  const value = String(text || '')
    .trim()
    .replace(/[.!?]+$/, '');
  if (!value) return '';
  return `${value}.`;
}

const CANDIDATE_NOUN = '(?:rep|candidate|employee|salesperson|sales person)';

export function rewriteImpliedFirstPerson(text) {
  let value = String(text || '');
  value = value.replace(new RegExp(`\\bnaming the ${CANDIDATE_NOUN} directly\\b`, 'gi'), 'naming me directly');
  value = value.replace(/\bnaming the manager directly\b/gi, 'naming me directly');
  value = value.replace(new RegExp(`\\bthe ${CANDIDATE_NOUN}'s\\b`, 'gi'), 'my');
  value = value.replace(new RegExp(`\\bthe ${CANDIDATE_NOUN}\\b`, 'gi'), 'me');
  value = value.replace(/\bwith direct name mentions of me\b/gi, 'with direct name mentions');
  return tidy(value);
}

export function hasThirdPersonCandidate(text) {
  return new RegExp(`\\bthe ${CANDIDATE_NOUN}\\b`, 'i').test(String(text || ''));
}

export function sanitizeBullet(text) {
  let value = replaceBrandPunctuation(String(text || ''))
    .replace(/\u0000/g, '')
    .replace(/[\u2013\u2012\u2015]/g, '-')
    .replace(/[•●▪◦]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[-*]\s+/, '');
  for (const [pattern, replacement] of BANNED) {
    value = value.replace(pattern, replacement);
  }
  value = rewriteImpliedFirstPerson(value);
  if (value && !bulletFitsOneLine(value)) {
    value = applyBulletAbbreviations(value);
  }
  if (value.length > RESUME_BUILDER_LIMITS.maxBulletChars) {
    value = capCompletePhrase(value, RESUME_BUILDER_LIMITS.maxBulletChars);
  }
  return value;
}

export function compressBulletToFit(text) {
  return sanitizeBullet(text);
}

export function preferCompleteBullet(previous, rewritten) {
  const next = sanitizeBullet(rewritten || '');
  if (next && !endsOnBrokenPhrase(next)) return next;
  const prior = sanitizeBullet(previous || '');
  if (prior && !endsOnBrokenPhrase(prior)) return prior;
  return next || prior || '';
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
  return describeBullet(text);
}

export function ensureFourBullets(bullets) {
  const list = Array.isArray(bullets) ? bullets.map((item) => sanitizeBullet(item)).filter(Boolean) : [];
  while (list.length < 4) list.push('');
  return list.slice(0, 4);
}
