import { GROK_MAX_TOKENS, grokJson } from './grok.js';
import {
  describeBullet,
  endsOnBrokenPhrase,
  ensureFourBullets,
  preferCompleteBullet,
  sanitizeBullet,
  withTrailingPeriod,
} from './bullets.js';
import { bulletFitsOneLine, measureBulletWidthPx } from './measure.js';
import { preservesComparativeContext } from './big3.js';
import { BULLETS_SCHEMA, TIGHTEN_SYSTEM } from './prompts.js';

const FILLER = [
  [/\bsuccessfully\b/gi, ''],
  [/\beffectively\b/gi, ''],
  [/\befficiently\b/gi, ''],
  [/\bin order to\b/gi, 'to'],
  [/\bresponsible for\b/gi, ''],
  [/\bworked to\b/gi, ''],
  [/\bhelped to\b/gi, 'helped'],
  [/\bwas able to\b/gi, ''],
  [/\bvarious\b/gi, ''],
  [/\bmultiple\b/gi, ''],
];

const EXTRA_ABBREVIATIONS = [
  [/\byear over year\b/gi, 'YoY'],
  [/\bpercent\b/gi, '%'],
  [/\borganization\b/gi, 'org'],
  [/\bqualified\b/gi, ''],
  [/\benterprise\b/gi, ''],
  [/\bconsecutive\b/gi, ''],
  [/\bmid-market\b/gi, ''],
  [/\bclosed-won\b/gi, ''],
  [/\btotaling\b/gi, 'for'],
  [/\bin new\b/gi, 'in'],
];

const UNIT_AFTER_NUMBER =
  /^(?:%|percent|YoY|ARR|AEs|SDRs|BDRs|deals|deal|demos|demo|meetings|meeting|quarters|quarter|months|month|weeks|week|days|day|people|person|reps|rep|org|team|pipeline|\/day|\/wk|\/mo|\/yr|avg|K|M)$/i;
const KEEP_WORDS = /^(?:avg|vs\.|vs|AEs|SDRs|BDRs|KPIs|CRM|pipeline|quota|sales|org|team|rank|ranked|ranking|industry|total|named|reviews|review)$/i;

function tidy(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .replace(/\s+%/g, '%')
    .replace(/\s+([,.;])/g, '$1')
    .replace(/^[,.;:\s]+|[,.;:\s]+$/g, '')
    .trim();
}

function isCompleteFit(text) {
  const value = String(text || '').trim();
  return Boolean(value) && bulletFitsOneLine(value) && !endsOnBrokenPhrase(value);
}

function dropFiller(text) {
  let value = String(text || '');
  for (const [pattern, replacement] of FILLER) {
    value = value.replace(pattern, replacement);
  }
  return tidy(value);
}

function applyExtraAbbreviations(text) {
  let value = String(text || '');
  for (const [pattern, replacement] of EXTRA_ABBREVIATIONS) {
    value = value.replace(pattern, replacement);
  }
  return tidy(value);
}

function dropTrailingCommaClause(text) {
  const parts = String(text || '')
    .split(/,\s+/)
    .map((part) => tidy(part))
    .filter(Boolean);
  if (parts.length < 2) return '';
  const unnumbered = [...parts.keys()].reverse().find((index) => index > 0 && !/\d/.test(parts[index]));
  if (unnumbered != null) {
    return tidy(parts.filter((_, index) => index !== unnumbered).join(', '));
  }
  return '';
}

const DROPPABLE = new Set(['a', 'an', 'the', 'that', 'those']);

function dropLastPlainWord(text) {
  const words = String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length <= 4) return '';

  for (let index = words.length - 1; index >= 1; index -= 1) {
    const cleanWord = words[index].replace(/[.,;:]+$/, '').toLowerCase();
    if (DROPPABLE.has(cleanWord)) {
      words.splice(index, 1);
      return tidy(words.join(' '));
    }
  }

  for (let index = words.length - 1; index >= 1; index -= 1) {
    const word = words[index];
    const prev = words[index - 1] || '';
    const cleanWord = word.replace(/[.,;:]+$/, '');
    if (
      /\d/.test(word) ||
      KEEP_WORDS.test(cleanWord) ||
      UNIT_AFTER_NUMBER.test(cleanWord) ||
      (/\d/.test(prev) && UNIT_AFTER_NUMBER.test(cleanWord))
    ) {
      continue;
    }
    words.splice(index, 1);
    return tidy(words.join(' '));
  }
  return '';
}

export function fitBulletToOneLine(text) {
  let value = sanitizeBullet(text);
  if (!value) return '';
  if (isCompleteFit(value)) return value;

  value = sanitizeBullet(applyExtraAbbreviations(dropFiller(value)));
  if (isCompleteFit(value)) return value;

  let guard = 0;
  while (value && !isCompleteFit(value) && guard < 20) {
    guard += 1;
    const shorterClause = dropTrailingCommaClause(value);
    if (shorterClause && measureBulletWidthPx(shorterClause) < measureBulletWidthPx(value)) {
      value = sanitizeBullet(shorterClause);
      continue;
    }
    const shorter = dropLastPlainWord(value);
    if (!shorter) break;
    value = sanitizeBullet(shorter);
  }

  if (isCompleteFit(value)) return value;
  const fallback = sanitizeBullet(applyExtraAbbreviations(text));
  return isCompleteFit(fallback) ? fallback : value || fallback;
}

export function ensureFittedPeriod(text) {
  let value = sanitizeBullet(String(text || '').replace(/[.!?]+$/, ''));
  if (!value) return '';
  if (!isCompleteFit(value)) value = fitBulletToOneLine(value);
  let candidate = withTrailingPeriod(value);
  let guard = 0;
  while (candidate && (!bulletFitsOneLine(candidate) || endsOnBrokenPhrase(candidate)) && guard < 16) {
    guard += 1;
    const shorter = dropLastPlainWord(value) || dropTrailingCommaClause(value);
    if (!shorter) break;
    value = sanitizeBullet(shorter);
    if (!value) break;
    if (!isCompleteFit(value)) value = fitBulletToOneLine(value);
    candidate = withTrailingPeriod(value);
  }
  if (candidate && bulletFitsOneLine(candidate) && !endsOnBrokenPhrase(candidate)) return candidate;
  return withTrailingPeriod(value);
}

async function rewriteOverLimitBullet(text, grok) {
  const result = await grok({
    system: TIGHTEN_SYSTEM,
    user: JSON.stringify({
      bullets: [text],
      instruction:
        'Rewrite this one bullet as a complete, punchy implied first-person past-tense sentence that fits one Google Docs line of 555px in 11pt Times New Roman. Aim for 430px to 545px, roughly 72-88 characters. Keep every number, metric, time period, and comparative Big 3 context such as rank, share of total, quota attainment, or industry comparison. Never drop "of 300 total" or similar benchmarks. Never refer to the job seeker as the rep or the candidate. Never cut off mid-phrase. Never invent numbers. End with a period.',
    }),
    schemaName: 'tightened_bullets',
    schema: BULLETS_SCHEMA,
    temperature: 0.1,
    maxTokens: GROK_MAX_TOKENS.tighten,
    budgetMs: 12 * 1000,
    attemptTimeoutMs: 8 * 1000,
  });
  const next = Array.isArray(result?.bullets) ? result.bullets[0] : result?.bullet;
  return preferCompleteBullet(text, next);
}

export async function fitGeneratedBullets(bullets, { grok = grokJson, allowModel = true } = {}) {
  let current = ensureFourBullets(bullets).map((item) => sanitizeBullet(item));

  for (let pass = 0; pass < 2; pass += 1) {
    const over = current
      .map((text, index) => ({ text, index }))
      .filter(({ text }) => text && !bulletFitsOneLine(text));
    if (!over.length) break;
    if (!allowModel) break;

    const rewritten = await Promise.all(
      over.map(async ({ text }) => {
        try {
          return await rewriteOverLimitBullet(text, grok);
        } catch {
          return text;
        }
      }),
    );

    over.forEach(({ index }, offset) => {
      const next = rewritten[offset];
      const chosen = preferCompleteBullet(current[index], next);
      if (
        chosen &&
        preservesComparativeContext(current[index], chosen) &&
        (!current[index] ||
          bulletFitsOneLine(chosen) ||
          measureBulletWidthPx(chosen) <= measureBulletWidthPx(current[index]))
      ) {
        current[index] = chosen;
      }
    });
  }

  current = current.map((text) => ensureFittedPeriod(bulletFitsOneLine(text) ? text : fitBulletToOneLine(text)));
  return current.map((text) => describeBullet(text));
}
