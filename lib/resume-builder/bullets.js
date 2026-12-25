import { bulletFitsOneLine, measureBulletWidthPx } from './measure.js';
import { replaceBrandPunctuation } from './punctuation.js';

const HARD_LIMIT_PX = 555;

const BANNED = [
  [/\bspearheaded\b/gi, 'led'],
  [/\bsynergized\b/gi, 'worked with'],
  [/\bleveraged\b/gi, 'used'],
  [/\borchestrated\b/gi, 'ran'],
  [/\butilized\b/gi, 'used'],
  [/\bdelve(?:d|s)?\b/gi, 'looked'],
];

// Longer phrases first so "account executives" becomes AEs before any shorter swap.
// These replacements keep the sentence grammatical. Never delete words to save space.
// Never abbreviate appointment, hours, average, technicians, including, or customer satisfaction.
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
  [/\byear over year\b/gi, 'YoY'],
  [/\b(\d+(?:\.\d+)?)\s*percent\b/gi, '$1%'],
  [/\borganization\b/gi, 'org'],
  [/\bper week\b/gi, '/wk'],
  [/\bper month\b/gi, '/mo'],
  [/\bper day\b/gi, '/day'],
  [/\bper year\b/gi, '/yr'],
  [/\bapproximately\s*/gi, '~'],
  [/\bversus\b/gi, 'vs.'],
  [/(?<!^)\band\b/gi, '&'],
];

const BANNED_SHORTHAND = [
  [/\bcust\s+sat\b/gi, 'customer satisfaction'],
  [/\bcustomer\s+sat\b/gi, 'customer satisfaction'],
  [/\bcust\s+satisfaction\b/gi, 'customer satisfaction'],
  [/\bappt\s+hrs\b/gi, 'appointment hours'],
  [/\bappt\s+hr\b/gi, 'appointment hour'],
  [/\bappts\b/gi, 'appointments'],
  [/\bappt\b/gi, 'appointment'],
  [/\bhrs\b/g, 'hours'],
  [/\bhr\b/g, 'hour'],
  [/\bavg\b/gi, 'average'],
  [/\btechs\b/gi, 'technicians'],
  [/\bincl\./gi, 'including'],
  [/\bincl\b/gi, 'including'],
  [/\bmgmt\b/gi, 'management'],
  [/\brev\b/gi, 'revenue'],
  [/\bdept\b/gi, 'department'],
  [/\bperf\b/gi, 'performance'],
];

const BANNED_SHORTHAND_DETECT =
  /\bcust\s+sat\b|\bcustomer\s+sat\b|\bcust\s+satisfaction\b|\bappt(?:s)?\b|\bavg\b|\btechs\b|\bincl\.?\b|\bmgmt\b|\brev\b|\bdept\b|\bperf\b/i;

const DURATION_HR_DETECT = /(?:\d+(?:\.\d+)?[\s-]?hrs?\b|\bhrs\b|\bhr\b)/;
const DURATION_HR_EXPAND = /(\d+(?:\.\d+)?)(-|\s*)(hrs?)\b/g;
const DURATION_MODIFIER_NOUN =
  /^\s+(?:shifts?|workshops?|onboardings?|sessions?|meetings?|trainings?|blocks?|days?|weeks?|calls?|courses?|windows?|periods?|classes?|rotations?|tours?|sprints?|programs?|seminars?|webinars?|labs?)\b/i;

const DANGLING = new Set([
  'a', 'an', 'the',
  'for', 'with', 'to', 'of', 'in', 'on', 'at', 'by', 'from', 'as', 'into',
  'over', 'under', 'about', 'via', 'per', 'and', '&', 'or', 'but', 'nor',
  'while', 'during', 'including', 'across', 'after', 'before', 'without',
  'within', 'through', 'than', 'that', 'which', 'who', 'their', 'its',
  'posting',
]);

function tidy(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .replace(/\s+%/g, '%')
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

export function applyBulletAbbreviations(text) {
  let value = String(text || '');
  for (const [pattern, replacement] of ABBREVIATIONS) {
    value = value.replace(pattern, replacement);
  }
  return tidy(value);
}

function matchReplacementCase(sample, replacement) {
  const source = String(sample || '');
  if (!source) return replacement;
  if (source === source.toUpperCase()) return replacement.toUpperCase();
  if (source[0] === source[0].toUpperCase()) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

export function hasBannedShorthand(text) {
  const value = String(text || '');
  return BANNED_SHORTHAND_DETECT.test(value) || DURATION_HR_DETECT.test(value);
}

function expandDurationHours(text) {
  return String(text || '').replace(DURATION_HR_EXPAND, (match, amount, separator, _unit, offset, whole) => {
    if (separator === '-') return `${amount}-hour`;
    const after = String(whole || '').slice(offset + match.length);
    if (DURATION_MODIFIER_NOUN.test(after)) return `${amount}-hour`;
    const unit = Number(amount) === 1 ? 'hour' : 'hours';
    return `${amount} ${unit}`;
  });
}

export function expandBannedShorthand(text) {
  let value = String(text || '');
  if (!value) return '';
  value = expandDurationHours(value);
  for (const [pattern, replacement] of BANNED_SHORTHAND) {
    value = value.replace(pattern, (match) => matchReplacementCase(match, replacement));
  }
  return tidy(value);
}

export function expandBannedShorthandIfFits(text, limitPx = HARD_LIMIT_PX) {
  const clean = tidy(String(text || ''));
  if (!clean || !hasBannedShorthand(clean)) return clean;
  const expanded = expandBannedShorthand(clean);
  if (measureBulletWidthPx(expanded) <= limitPx) return expanded;
  return clean;
}

export function shorthandNeedsRewrite(text, limitPx = HARD_LIMIT_PX) {
  const clean = tidy(String(text || ''));
  if (!clean || !hasBannedShorthand(clean)) return false;
  return measureBulletWidthPx(expandBannedShorthand(clean)) > limitPx;
}

export function withTrailingPeriod(text) {
  const value = String(text || '')
    .trim()
    .replace(/[.!?]+$/, '');
  if (!value) return '';
  return `${value}.`;
}

export function stripLeadingFirstPersonI(text) {
  return String(text || '').replace(/^I\s+([a-z])/i, (_, verb) => verb.toUpperCase());
}

export function preferAndOverAmpersand(text, limitPx = HARD_LIMIT_PX) {
  const value = String(text || '');
  if (!/\s&\s/.test(value)) return value;
  const withAnd = value.replace(/\s&\s/g, ' and ');
  if (measureBulletWidthPx(withAnd) <= limitPx) return withAnd;
  return value;
}

const CANDIDATE_NOUN =
  '(?:rep|candidate|employee|salesperson|sales person|manager|server|associate|lead|bartender|supervisor|technician)';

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

const SPELLED_NUMBER_WORDS = [
  ['ninety', '90'],
  ['eighty', '80'],
  ['seventy', '70'],
  ['sixty', '60'],
  ['fifty', '50'],
  ['forty', '40'],
  ['thirty', '30'],
  ['twenty', '20'],
  ['nineteen', '19'],
  ['eighteen', '18'],
  ['seventeen', '17'],
  ['sixteen', '16'],
  ['fifteen', '15'],
  ['fourteen', '14'],
  ['thirteen', '13'],
  ['twelve', '12'],
  ['eleven', '11'],
  ['ten', '10'],
  ['nine', '9'],
  ['eight', '8'],
  ['seven', '7'],
  ['six', '6'],
  ['five', '5'],
  ['four', '4'],
  ['three', '3'],
  ['two', '2'],
];

const RANK_NUMBER_WORDS = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
};

const RANK_NUMBER_TOKEN = '(?:one|two|three|four|five|six|seven|eight|nine|ten|\\d+)';
const RANK_PREFIX = '(ranked|finished|placed|named|voted|consistently|held)';
const RANK_SUFFIX = '(out of|among|amongst|in|on|overall|seller|rep|manager|server|associate|performer)';

function rankDigit(token) {
  const key = String(token || '').toLowerCase();
  if (/^\d+$/.test(key)) return key;
  return RANK_NUMBER_WORDS[key] || key;
}

function compactRankPhrases(text) {
  let value = String(text || '');
  value = value.replace(
    new RegExp(`\\b${RANK_PREFIX}\\s+number\\s+(${RANK_NUMBER_TOKEN})\\b`, 'gi'),
    (_, verb, rank) => `${verb} #${rankDigit(rank)}`,
  );
  value = value.replace(
    new RegExp(`\\bnumber\\s+(${RANK_NUMBER_TOKEN})\\s+${RANK_SUFFIX}\\b`, 'gi'),
    (_, rank, suffix) => `#${rankDigit(rank)} ${suffix}`,
  );
  return value;
}

function compactNumericPercents(text) {
  return String(text || '')
    .replace(/\b(\d+(?:\.\d+)?)\s*(?:-|to)\s*(\d+(?:\.\d+)?)\s*percent\b/gi, '$1-$2%')
    .replace(/\b(\d+(?:\.\d+)?)\s*percent\b/gi, '$1%');
}

export function compactBulletNumbers(text) {
  let value = String(text || '');
  value = value.replace(
    /\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[\s-]+(one|two|three|four|five|six|seven|eight|nine)\b/gi,
    (_, tens, ones) => {
      const tensMap = {
        twenty: 20,
        thirty: 30,
        forty: 40,
        fifty: 50,
        sixty: 60,
        seventy: 70,
        eighty: 80,
        ninety: 90,
      };
      const onesMap = {
        one: 1,
        two: 2,
        three: 3,
        four: 4,
        five: 5,
        six: 6,
        seven: 7,
        eight: 8,
        nine: 9,
      };
      return String((tensMap[tens.toLowerCase()] || 0) + (onesMap[ones.toLowerCase()] || 0));
    },
  );
  for (const [word, digit] of SPELLED_NUMBER_WORDS) {
    value = value.replace(new RegExp(`\\b${word}\\b`, 'gi'), (match, offset, whole) => {
      const source = String(whole || '');
      const after = source.slice(offset + match.length).match(/^\s+([A-Za-z0-9][A-Za-z0-9'-]*)/);
      const before = source.slice(0, offset).match(/([A-Za-z][A-Za-z'-]*)\s+$/);
      const nextWord = after ? after[1] : '';
      const prevWord = before ? before[1] : '';
      const capitalized = match[0] === match[0].toUpperCase() && match !== match.toUpperCase();
      const nextCapitalized = Boolean(nextWord) && nextWord[0] === nextWord[0].toUpperCase();
      const prevCapitalized = Boolean(prevWord) && prevWord[0] === prevWord[0].toUpperCase();
      if (capitalized && (nextCapitalized || prevCapitalized)) return match;
      return digit;
    });
  }
  value = compactRankPhrases(value);
  value = compactNumericPercents(value);
  return tidy(value);
}

export function sanitizeBullet(text) {
  let value = replaceBrandPunctuation(String(text || ''))
    .replace(/\u0000/g, '')
    .replace(/[\u2013\u2012\u2015]/g, '-')
    .replace(/[•●▪◦]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[-*]\s+/, '');
  value = compactBulletNumbers(value);
  value = stripLeadingFirstPersonI(value);
  for (const [pattern, replacement] of BANNED) {
    value = value.replace(pattern, replacement);
  }
  value = rewriteImpliedFirstPerson(value);
  value = stripLeadingFirstPersonI(value);
  value = expandBannedShorthandIfFits(value);
  if (value && (!bulletFitsOneLine(value) || endsOnBrokenPhrase(value))) {
    value = applyBulletAbbreviations(value);
    value = expandBannedShorthandIfFits(value);
  }
  return preferAndOverAmpersand(value);
}

export function compressBulletToFit(text) {
  return sanitizeBullet(text);
}

const METRIC_FIGURE =
  /\$\s*\d[\d,]*(?:\.\d+)?\s*[KMB]?|\b\d[\d,]*(?:\.\d+)?\s*%|\b\d[\d,]*(?:\.\d+)?\s*[KMB]\b/gi;

export function metricFiguresInBullet(text) {
  return [...String(text || '').matchAll(METRIC_FIGURE)].map((match) =>
    match[0].replace(/\s+/g, '').toUpperCase(),
  );
}

export function repeatedMetricAcrossBullets(bullets, minCount = 3) {
  const counts = new Map();
  for (const bullet of Array.isArray(bullets) ? bullets : []) {
    const unique = new Set(metricFiguresInBullet(bullet));
    for (const figure of unique) {
      counts.set(figure, (counts.get(figure) || 0) + 1);
    }
  }
  return [...counts.entries()].filter(([, count]) => count >= minCount).map(([figure]) => figure);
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
  const overflow = widthPx > 555;
  return {
    text: clean,
    chars: clean.length,
    widthPx,
    fits: !overflow && bulletFitsOneLine(clean),
    overflow,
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
