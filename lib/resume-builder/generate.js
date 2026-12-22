import { GROK_MAX_TOKENS, grokJson, readGrokTelemetry } from './grok.js';
import { BULLET_VARIANTS_SCHEMA, GENERATE_SYSTEM, REVISE_SYSTEM } from './prompts.js';
import { buildRevisionUserPayload, fitRevisedBullets, selectBulletVariants } from './revise.js';
import { bulletsOverflow, fitGeneratedBullets } from './fit.js';

export const PRIMARY_CALL_TIMEOUT_MS = 35 * 1000;
const FAST_TRIM_BUDGET_MS = 10 * 1000;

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
              'Write 4 implied first-person past-tense bullets. For each bullet, return full, balanced, and tight complete grammatical variants. Full targets 75 to 86 characters and about 470px to 540px. Balanced targets 66 to 74 characters and about 415px to 470px. Tight targets 52 to 65 characters and about 330px to 415px. Every variant must stay strictly <= 555px. Use full words such as appointment hours, customer satisfaction, including, and team average. Keep why-it-is-impressive context from the interview. Preserve exact measurement units. Never refer to the job seeker in third person. End every variant with a period.',
          },
    ),
    schemaName: revising ? 'revise_bullet_variants' : 'resume_bullet_variants',
    schema: BULLET_VARIANTS_SCHEMA,
    temperature: revising ? 0.2 : 0.3,
    maxTokens: GROK_MAX_TOKENS.generate,
    budgetMs: PRIMARY_CALL_TIMEOUT_MS,
    attemptTimeoutMs: PRIMARY_CALL_TIMEOUT_MS,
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
