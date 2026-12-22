import { GROK_MAX_TOKENS, grokJson, readGrokTelemetry } from './grok.js';
import { BULLETS_SCHEMA, GENERATE_SYSTEM, REVISE_SYSTEM } from './prompts.js';
import {
  bulletsAreUnchanged,
  buildRevisionUserPayload,
  droppedPriorRevisionFacts,
  fitRevisedBullets,
} from './revise.js';
import { bulletsOverflow, fitGeneratedBullets } from './fit.js';
import { measureBulletWidthPx } from './measure.js';

const MIN_FULL_WIDTH_PX = 430;
const GENERATE_BUDGET_MS = 18 * 1000;
const FIT_BUDGET_MS = 40 * 1000;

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

async function requestBullets({ revising, role, history, bullets, feedback, feedbackHistory, grok, retry = false }) {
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
    schemaName: 'resume_bullets',
    schema: BULLETS_SCHEMA,
    temperature: revising ? 0.2 : 0.3,
    maxTokens: GROK_MAX_TOKENS.generate,
    budgetMs: GENERATE_BUDGET_MS,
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

export async function produceFittedBullets({
  revising = false,
  role,
  history,
  bullets = [],
  feedback = '',
  feedbackHistory = [],
  grok = grokJson,
} = {}) {
  let result = await requestBullets({ revising, role, history, bullets, feedback, feedbackHistory, grok });
  if (revising && bulletsAreUnchanged(bullets, result.bullets)) {
    result = await requestBullets({
      revising,
      role,
      history,
      bullets,
      feedback,
      feedbackHistory,
      grok,
      retry: true,
    });
  }
  if (revising && droppedPriorRevisionFacts(bullets, result.bullets, feedback).length) {
    result = await requestBullets({
      revising,
      role,
      history,
      bullets,
      feedback,
      feedbackHistory,
      grok,
      retry: true,
    });
  }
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
