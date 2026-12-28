import { GROK_MAX_TOKENS, grokJson, readGrokTelemetry } from './grok.js';
import { BULLET_VARIANTS_SCHEMA, GENERATE_SYSTEM, REVISE_SYSTEM } from './prompts.js';
import { buildRevisionUserPayload, factualRoleForModel, fitRevisedBullets, selectBulletVariants } from './revise.js';
import { bulletsOverflow, fitGeneratedBullets } from './fit.js';

export const PRIMARY_CALL_TIMEOUT_MS = 46 * 1000;
export const PRIMARY_ATTEMPT_TIMEOUT_MS = 21 * 1000;
const FAST_TRIM_BUDGET_MS = 10 * 1000;
const QUOTA_RETRY_MIN_BUDGET_MS = 4 * 1000;
const HOSPITALITY_UNIT_NOUNS = ['tables', 'covers', 'guests'];
const HOSPITALITY_COUNT_UNIT =
  /\b(\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?\+?)\s+(tables|covers|guests)\b|\b(tables|covers|guests)\s+(?:of\s+)?(\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?\+?)/i;

const GENERATE_INSTRUCTION =
  'Write 4 implied first-person past-tense bullets. Start each variant with a past-tense verb. Never start with "I ". For each bullet, return full, balanced, and tight complete grammatical variants. Full targets 75 to 86 characters and about 470px to 540px. Balanced targets 66 to 74 characters and about 415px to 470px. Tight is at most 78 characters and at most 520px, using only the 1-2 strongest metrics. Never cram 3 clauses into tight. Every variant must stay strictly <= 555px. NEVER echo casual chat phrasing such as "better sections on busy nights", "received pay for those duties", "due to strong performance", or "proving consistent results". Translate casual descriptions into crisp resume language without inventing facts. Keep distinct facts across the 4 bullets and never repeat the same figure, such as $1.8K, in 3 or more bullets. Do not add unstated qualifiers. If a dollar figure is ambiguous, keep the user wording rather than guessing sales. Use the role title and company type for authentic domain language, grounded only in confirmed or estimated facts. Use compact ranges such as $1.5K-$2.5K, 15-25, and $180K-$245K instead of "$1,500 to $2,500" or "15 to 25". ALWAYS write numbers, dollar amounts, percentages, durations, counts, and rankings as compact digits and standard symbols across both sales and non-sales roles ($1.2M, $245K, 75%, 99.8%, 140%, 60-80, 3, 5, 6, 10, 12-15, 20, 2 years, #1, #2, #3, 100+). NEVER spell out number words or units like "three", "five", "twenty", "two year", "million dollars", "percent", "99.8 percent", "seventy five%", "sixty to eighty", or "ten months". NEVER write rankings as "number one", "number two", "number three", "number 1", "number 2", or "number 3". Write #1, #2, and #3 instead. Use full words such as appointment hours, customer satisfaction, including, and team average. Never use appt, hrs, avg, techs, incl., cust sat, or mgmt. Prefer "and" over "&" when the line still fits under 555px. Keep why-it-is-impressive context from the interview. Preserve exact measurement units. Never refer to the job seeker in third person. End every variant with a period. NEVER claim "from scratch", "from the ground up", "built the function", or "established the department" unless the user literally said they built or started it from scratch. Never substitute the quota/target figure for the actual closed figure. Verify quota math mentally before writing (e.g., closing $1.4M against a $1.03M quota is 136%, never "$1.03M against a $1.03M target"). Preserve exact cadence: never change "per shift" to "daily" or "nightly", and never guess "guests", "tables", or "covers" if the user only gave a bare count like "15-25 per shift". Unit nouns suggested inside assistant or interviewer questions, such as tables, covers, guests, tickets, clients, calls, sales, or revenue, must NEVER be adopted unless the user themselves typed them or they appeared in role.originalBullets or role.context. For a bare count like 15-25 per shift, keep the bare count without inventing a noun, or omit the unconfirmed noun.';

const QUOTA_PCT = /(\d{2,3})\s*%\s*(?:of\s*)?(?:quota|target|goal)/i;
const SAME_DOLLAR_AGAINST =
  /(?:closing|closed|generated)\s+(\$\s*[\d.,]+\s*[KMB]?)\s+(?:against|vs\.?|of)\s+(?:a|an|the)\s+(\$\s*[\d.,]+\s*[KMB]?)/i;

function normalizeDollarFigure(value) {
  return String(value || '')
    .replace(/\s+/g, '')
    .toUpperCase();
}

export function hasContradictoryQuotaMath(bullets) {
  const list = Array.isArray(bullets) ? bullets : [bullets];
  return list.some((bullet) => {
    const text = String(bullet || '');
    const pctMatch = text.match(QUOTA_PCT);
    if (!pctMatch) return false;
    const pct = Number(pctMatch[1]);
    if (!(pct >= 108 || pct <= 92)) return false;
    const dollarMatch = text.match(SAME_DOLLAR_AGAINST);
    if (!dollarMatch) return false;
    return normalizeDollarFigure(dollarMatch[1]) === normalizeDollarFigure(dollarMatch[2]);
  });
}

function contradictoryQuotaBullet(bullets) {
  return (Array.isArray(bullets) ? bullets : []).find((bullet) => hasContradictoryQuotaMath([bullet])) || '';
}

function hospitalitySourceText(role, history) {
  const bullets = Array.isArray(role?.originalBullets) ? role.originalBullets.join('\n') : '';
  const context = String(role?.context || '');
  const userText = (Array.isArray(history) ? history : [])
    .filter((turn) => turn && turn.role === 'user')
    .map((turn) => String(turn.content || ''))
    .join('\n');
  return `${bullets}\n${context}\n${userText}`;
}

function sourceMentionsHospitalityNoun(source, noun) {
  const stem = String(noun || '').replace(/s$/i, '');
  if (!stem) return false;
  return new RegExp(`\\b${stem}s?\\b`, 'i').test(String(source || ''));
}

function hospitalityNounInBullet(text) {
  const match = String(text || '').match(HOSPITALITY_COUNT_UNIT);
  if (!match) return '';
  return String(match[2] || match[3] || '').toLowerCase();
}

export function inventedHospitalityUnitBullet(selected, role, history) {
  const source = hospitalitySourceText(role, history);
  for (const bullet of Array.isArray(selected) ? selected : []) {
    const text = String(bullet || '');
    const noun = hospitalityNounInBullet(text);
    if (!noun || !HOSPITALITY_UNIT_NOUNS.includes(noun)) continue;
    if (!sourceMentionsHospitalityNoun(source, noun)) return text;
  }
  return '';
}

function stripInventedHospitalityUnits(selected, role, history) {
  const source = hospitalitySourceText(role, history);
  return (Array.isArray(selected) ? selected : []).map((bullet) => {
    let text = String(bullet || '');
    for (const noun of HOSPITALITY_UNIT_NOUNS) {
      if (sourceMentionsHospitalityNoun(source, noun)) continue;
      text = text.replace(new RegExp(`(\\b\\d+(?:\\.\\d+)?(?:\\s*-\\s*\\d+(?:\\.\\d+)?)?\\+?)\\s+${noun}\\b`, 'gi'), '$1');
      text = text.replace(new RegExp(`\\b${noun}\\s+(?:of\\s+)?(\\d+(?:\\.\\d+)?(?:\\s*-\\s*\\d+(?:\\.\\d+)?)?\\+?)`, 'gi'), '$1');
    }
    return text.replace(/\s+/g, ' ').replace(/\s+([,.;])/g, '$1').trim();
  });
}

async function requestBulletVariants({
  revising,
  role,
  history,
  bullets,
  feedback,
  feedbackHistory,
  grok,
  instructionSuffix = '',
  budgetMs = PRIMARY_CALL_TIMEOUT_MS,
  attemptTimeoutMs = PRIMARY_ATTEMPT_TIMEOUT_MS,
}) {
  const modelRole = factualRoleForModel(role);
  const revisionPayload = revising
    ? buildRevisionUserPayload({ role: modelRole, history, bullets, feedback, feedbackHistory })
    : null;
  const result = await grok({
    system: revising ? REVISE_SYSTEM : GENERATE_SYSTEM,
    user: JSON.stringify(
      revising
        ? {
            ...revisionPayload,
            instruction: instructionSuffix
              ? `${revisionPayload.instruction} ${instructionSuffix}`
              : revisionPayload.instruction,
          }
        : {
            role: modelRole,
            history,
            instruction: instructionSuffix ? `${GENERATE_INSTRUCTION} ${instructionSuffix}` : GENERATE_INSTRUCTION,
          },
    ),
    schemaName: revising ? 'revise_bullet_variants' : 'resume_bullet_variants',
    schema: BULLET_VARIANTS_SCHEMA,
    temperature: revising ? 0.2 : 0.3,
    maxTokens: GROK_MAX_TOKENS.generate,
    budgetMs,
    attemptTimeoutMs,
  });
  return result;
}

export async function produceFittedBullets({
  revising = false,
  role,
  history,
  bullets = [],
  feedback = '',
  feedbackHistory = [],
  grok = grokJson,
} = {}) {
  const startedAt = Date.now();
  let result = await requestBulletVariants({
    revising,
    role,
    history,
    bullets,
    feedback,
    feedbackHistory,
    grok,
  });
  let selected = selectBulletVariants(result, revising ? bullets : []);
  const badQuotaBullet = contradictoryQuotaBullet(selected);
  const badUnitBullet = badQuotaBullet ? '' : inventedHospitalityUnitBullet(selected, role, history);
  const badBullet = badQuotaBullet || badUnitBullet;
  if (badBullet) {
    const remainingMs = PRIMARY_CALL_TIMEOUT_MS - (Date.now() - startedAt);
    if (remainingMs >= QUOTA_RETRY_MIN_BUDGET_MS) {
      try {
        const retry = await requestBulletVariants({
          revising,
          role,
          history,
          bullets,
          feedback,
          feedbackHistory,
          grok,
          instructionSuffix: badQuotaBullet
            ? `The previous draft had contradictory quota math in this bullet: "${badQuotaBullet}". Never substitute the quota/target figure for the actual closed figure. Rewrite that bullet with the user's actual closed amount and the correct quota percentage.`
            : `The previous draft invented an unconfirmed unit noun in this bullet: "${badUnitBullet}". Unit nouns suggested inside assistant or interviewer questions, such as tables, covers, guests, tickets, clients, calls, sales, or revenue, must NEVER be adopted unless the user themselves typed them or they appeared in original bullets or role context. Keep a bare count such as 15-25 per shift without inventing a noun.`,
          budgetMs: remainingMs,
          attemptTimeoutMs: Math.min(PRIMARY_ATTEMPT_TIMEOUT_MS, remainingMs),
        });
        const retried = selectBulletVariants(retry, revising ? bullets : []);
        if (retried.some(Boolean)) {
          result = retry;
          selected = retried;
        }
      } catch {
        // Keep the first draft if the targeted retry fails or runs out of budget.
      }
    }
  }
  selected = stripInventedHospitalityUnits(selected, role, history);
  const fit = revising ? fitRevisedBullets : fitGeneratedBullets;
  const fitted = await fit(selected, {
    grok,
    allowModel: true,
    budgetMs: FAST_TRIM_BUDGET_MS,
    previousBullets: revising ? bullets : [],
  });
  return {
    bullets: fitted,
    overflow: bulletsOverflow(fitted),
    telemetry: readGrokTelemetry(result),
  };
}
