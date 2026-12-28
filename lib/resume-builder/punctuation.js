const EM_DASH = '\u2014';
const EN_DASH = '\u2013';
const FIGURE_DASH = '\u2012';
const HORIZONTAL_BAR = '\u2015';
const INTERPUNCT = '\u00B7';

export function replaceBrandPunctuation(value) {
  return String(value ?? '')
    .replace(new RegExp(`(\\d)\\s*${EM_DASH}\\s*(\\d)`, 'g'), '$1-$2')
    .replace(new RegExp(`\\s+${EM_DASH}\\s+`, 'g'), ', ')
    .replace(new RegExp(EM_DASH, 'g'), '-')
    .replace(new RegExp(`(\\d)\\s*[${EN_DASH}${FIGURE_DASH}${HORIZONTAL_BAR}]\\s*(\\d)`, 'g'), '$1-$2')
    .replace(new RegExp(`[${EN_DASH}${FIGURE_DASH}${HORIZONTAL_BAR}]`, 'g'), '-')
    .replace(new RegExp(`\\s*${INTERPUNCT}\\s*`, 'g'), ' | ')
    .replace(/[ \t]{2,}/g, ' ');
}

export function sanitizeModelTree(value) {
  if (typeof value === 'string') return replaceBrandPunctuation(value);
  if (Array.isArray(value)) return value.map((item) => sanitizeModelTree(item));
  if (value && typeof value === 'object') {
    const next = {};
    for (const [key, item] of Object.entries(value)) next[key] = sanitizeModelTree(item);
    return next;
  }
  return value;
}
