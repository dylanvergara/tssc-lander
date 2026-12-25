import { GROK_MAX_TOKENS, grokJson, readGrokTelemetry } from './grok.js';
import { BULLET_VARIANTS_SCHEMA, GENERATE_SYSTEM, REVISE_SYSTEM } from './prompts.js';
import { buildRevisionUserPayload, fitRevisedBullets, selectBulletVariants } from './revise.js';
import { bulletsOverflow, fitGeneratedBullets } from './fit.js';

export const PRIMARY_CALL_TIMEOUT_MS = 35 * 1000;
export const PRIMARY_ATTEMPT_TIMEOUT_MS = 22 * 1000;
const FAST_TRIM_BUDGET_MS = 20 * 1000;

async function requestBulletVariants({
  revising,
  role,
  history,
  bullets,
  feedback,
  feedbackHistory,
  grok,
}) {
  const result = await grok({
    system: revising ? REVISE_SYSTEM : GENERATE_SYSTEM,
    user: JSON.stringify(
      revising
        ? buildRevisionUserPayload({ role, history, bullets, feedback, feedbackHistory })
        : {
            role,
            history,
            instruction:
              'Write 4 implied first-person past-tense bullets. Start each variant with a past-tense verb. Never start with "I ". For each bullet, return full, balanced, and tight complete grammatical variants. Full targets 75 to 86 characters and about 470px to 540px. Balanced targets 66 to 74 characters and about 415px to 470px. Tight is at most 78 characters and at most 520px, using only the 1-2 strongest metrics. Never cram 3 clauses into tight. Every variant must stay strictly <= 555px. NEVER echo casual chat phrasing such as "better sections on busy nights", "received pay for those duties", "due to strong performance", or "proving consistent results". Translate casual descriptions into crisp resume language without inventing facts. Keep distinct facts across the 4 bullets and never repeat the same figure, such as $1.8K, in 3 or more bullets. Do not add unstated qualifiers. If a dollar figure is ambiguous, keep the user wording rather than guessing sales. Use the role title and company type for authentic domain language, grounded only in confirmed or estimated facts. Use compact ranges such as $1.5K-$2.5K, 15-25, and $180K-$245K instead of "$1,500 to $2,500" or "15 to 25". ALWAYS write numbers, dollar amounts, percentages, durations, counts, and rankings as compact digits and standard symbols across both sales and non-sales roles ($1.2M, $245K, 75%, 99.8%, 140%, 60-80, 3, 5, 6, 10, 12-15, 20, 2 years, #1, #2, #3, 100+). NEVER spell out number words or units like "three", "five", "twenty", "two year", "million dollars", "percent", "99.8 percent", "seventy five%", "sixty to eighty", or "ten months". NEVER write rankings as "number one", "number two", "number three", "number 1", "number 2", or "number 3". Write #1, #2, and #3 instead. Use full words such as appointment hours, customer satisfaction, including, and team average. Never use appt, hrs, avg, techs, incl., cust sat, or mgmt. Prefer "and" over "&" when the line still fits under 555px. Keep why-it-is-impressive context from the interview. Preserve exact measurement units. Never refer to the job seeker in third person. End every variant with a period.',
          },
    ),
    schemaName: revising ? 'revise_bullet_variants' : 'resume_bullet_variants',
    schema: BULLET_VARIANTS_SCHEMA,
    temperature: revising ? 0.2 : 0.3,
    maxTokens: GROK_MAX_TOKENS.generate,
    budgetMs: PRIMARY_CALL_TIMEOUT_MS,
    attemptTimeoutMs: PRIMARY_ATTEMPT_TIMEOUT_MS,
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
  const result = await requestBulletVariants({
    revising,
    role,
    history,
    bullets,
    feedback,
    feedbackHistory,
    grok,
  });
  const selected = selectBulletVariants(result, revising ? bullets : []);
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
