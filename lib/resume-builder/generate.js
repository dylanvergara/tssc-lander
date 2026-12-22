import { GROK_MAX_TOKENS, grokJson, readGrokTelemetry } from './grok.js';
import { BULLETS_SCHEMA, FIT_CANDIDATES_SCHEMA, GENERATE_SYSTEM, REVISE_SYSTEM } from './prompts.js';
import {
  bulletsAreUnchanged,
  buildRevisionUserPayload,
  droppedPriorRevisionFacts,
  fitRevisedBullets,
  selectRevisedBulletVariants,
} from './revise.js';
import { bulletsOverflow, fitGeneratedBullets } from './fit.js';
import { measureBulletWidthPx } from './measure.js';

const MIN_FULL_WIDTH_PX = 430;
const GENERATE_BUDGET_MS = 18 * 1000;
const FIT_BUDGET_MS = 40 * 1000;
const REVISE_TOTAL_BUDGET_MS = 18 * 1000;
const REVISE_CALL_BUDGET_MS = 14 * 1000;
const REVISE_FIT_BUDGET_MS = 8 * 1000;
const MIN_REVISE_CALL_MS = 1500;

function bulletTexts(fitted) {
  return (Array.isArray(fitted) ? fitted : []).map((item) => String(item?.text || item || ''));
}

function hasStubbyBullet(fitted) {
  return bulletTexts(fitted).some((text) => text && measureBulletWidthPx(text) < MIN_FULL_WIDTH_PX);
}

function sourceFactText(role, history) {
  return [
    ...(Array.isArray(role?.originalBullets) ? role.originalBullets : []),
    role?.context,
    ...(Array.isArray(history) ? history.filter((turn) => turn?.role === 'user').map((turn) => turn.content) : []),
  ]
    .filter(Boolean)
    .join('\n');
}

export function unusedFactsExist(role, history, bullets) {
  const source = sourceFactText(role, history);
  const used = bulletTexts(bullets).join(' ');
  const numbers = source.match(/\d+(?:\.\d+)?/g) || [];
  return numbers.some((number) => !used.includes(number));
}

async function requestBullets({
  revising,
  role,
  history,
  bullets,
  feedback,
  feedbackHistory,
  grok,
  retry = false,
  budgetMs = GENERATE_BUDGET_MS,
}) {
  const result = await grok({
    system: revising ? REVISE_SYSTEM : GENERATE_SYSTEM,
    user: JSON.stringify(
      revising
        ? buildRevisionUserPayload({ role, history, bullets, feedback, feedbackHistory, retry })
        : {
            role,
            history,
            instruction:
              'Write 4 implied first-person past-tense bullets. Target 72 to 85 characters each, about 450px to 530px, still strictly <= 555px. Use full words such as appointment hours, customer satisfaction, including, and team average. Keep why-it-is-impressive context from the interview. Preserve exact measurement units. Never refer to the job seeker in third person. End every bullet with a period.',
          },
    ),
    schemaName: revising ? 'revise_candidates' : 'resume_bullets',
    schema: revising ? FIT_CANDIDATES_SCHEMA : BULLETS_SCHEMA,
    temperature: revising ? 0.2 : 0.3,
    maxTokens: revising ? GROK_MAX_TOKENS.tighten : GROK_MAX_TOKENS.generate,
    budgetMs,
    attemptTimeoutMs: revising ? Math.min(REVISE_CALL_BUDGET_MS, budgetMs) : undefined,
  });
  return result;
}

async function fitBullets({ revising, bullets, grok }) {
  const fit = revising ? fitRevisedBullets : fitGeneratedBullets;
  return fit(bullets, { grok, allowModel: true, budgetMs: FIT_BUDGET_MS });
}

async function expandStubbyBullets(fitted, { revising, role, history, bullets, feedback, feedbackHistory, grok }) {
  if (!hasStubbyBullet(fitted)) return fitted;
  if (!unusedFactsExist(role, history, fitted)) return fitted;
  const result = await grok({
    system: revising ? REVISE_SYSTEM : GENERATE_SYSTEM,
    user: JSON.stringify({
      role,
      history,
      bullets: bulletTexts(fitted),
      currentBullets: bullets,
      feedback,
      feedbackHistory,
      instruction:
        'Rewrite a short bullet only if unused facts from the source material belong on that bullet. Never pad with vague filler. Keep every fact, unit, comparison, why-it-is-impressive context, and every earlier feedback correction. Stay strictly <= 555px and target 72 to 85 characters, about 450px to 530px. Use full words. Use implied first-person past tense. End every bullet with a period. Never invent facts.',
    }),
    schemaName: 'resume_bullets',
    schema: BULLETS_SCHEMA,
    temperature: 0.2,
    maxTokens: GROK_MAX_TOKENS.generate,
    budgetMs: 10 * 1000,
  });
  const expanded = await fitBullets({ revising, bullets: result.bullets, grok });
  if (expanded.some((item) => item.widthPx > 555)) return fitted;
  if (hasStubbyBullet(expanded) && !hasStubbyBullet(fitted)) return fitted;
  return expanded;
}

async function produceRevisedBullets({
  role,
  history,
  bullets,
  feedback,
  feedbackHistory,
  grok,
}) {
  const startedAt = Date.now();
  const remaining = () => REVISE_TOTAL_BUDGET_MS - (Date.now() - startedAt);
  const callBudget = () => Math.max(MIN_REVISE_CALL_MS, Math.min(REVISE_CALL_BUDGET_MS, remaining()));

  let result = await requestBullets({
    revising: true,
    role,
    history,
    bullets,
    feedback,
    feedbackHistory,
    grok,
    budgetMs: callBudget(),
  });
  let selected = selectRevisedBulletVariants(result, bullets);
  if (bulletsAreUnchanged(bullets, selected) && remaining() >= MIN_REVISE_CALL_MS) {
    result = await requestBullets({
      revising: true,
      role,
      history,
      bullets,
      feedback,
      feedbackHistory,
      grok,
      retry: true,
      budgetMs: callBudget(),
    });
    selected = selectRevisedBulletVariants(result, bullets);
  }
  if (droppedPriorRevisionFacts(bullets, selected, feedback).length && remaining() >= MIN_REVISE_CALL_MS) {
    result = await requestBullets({
      revising: true,
      role,
      history,
      bullets,
      feedback,
      feedbackHistory,
      grok,
      retry: true,
      budgetMs: callBudget(),
    });
    selected = selectRevisedBulletVariants(result, bullets);
  }
  const fitBudget = Math.min(REVISE_FIT_BUDGET_MS, Math.max(0, remaining()));
  const fitted = await fitRevisedBullets(selected, {
    grok,
    allowModel: fitBudget >= MIN_REVISE_CALL_MS,
    budgetMs: fitBudget,
    previousBullets: bullets,
  });
  return {
    bullets: fitted,
    overflow: bulletsOverflow(fitted),
    telemetry: readGrokTelemetry(result),
  };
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
  if (revising) {
    return produceRevisedBullets({
      role,
      history,
      bullets,
      feedback,
      feedbackHistory,
      grok,
    });
  }
  const result = await requestBullets({ revising, role, history, bullets, feedback, feedbackHistory, grok });
  const fitted = await fitBullets({ revising, bullets: result.bullets, grok });
  let expanded = fitted;
  try {
    expanded = await expandStubbyBullets(fitted, {
      revising,
      role,
      history,
      bullets,
      feedback,
      feedbackHistory,
      grok,
    });
  } catch (error) {
    console.error('[resume-builder] expand stubby bullets failed', error);
    expanded = fitted;
  }
  return {
    bullets: expanded,
    overflow: bulletsOverflow(expanded),
    telemetry: readGrokTelemetry(result),
  };
}
