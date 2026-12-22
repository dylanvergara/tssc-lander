import { GROK_MAX_TOKENS, grokJson } from './grok.js';
import { BULLETS_SCHEMA, GENERATE_SYSTEM, REVISE_SYSTEM } from './prompts.js';
import { bulletsAreUnchanged, buildRevisionUserPayload } from './revise.js';
import { fitGeneratedBullets } from './fit.js';
import { measureBulletWidthPx } from './measure.js';

const MIN_FULL_WIDTH_PX = 430;

function bulletTexts(fitted) {
  return (Array.isArray(fitted) ? fitted : []).map((item) => String(item?.text || item || ''));
}

function hasStubbyBullet(fitted) {
  return bulletTexts(fitted).some((text) => text && measureBulletWidthPx(text) < MIN_FULL_WIDTH_PX);
}

async function requestBullets({ revising, role, history, bullets, feedback, grok, retry = false }) {
  return grok({
    system: revising ? REVISE_SYSTEM : GENERATE_SYSTEM,
    user: JSON.stringify(
      revising
        ? buildRevisionUserPayload({ role, history, bullets, feedback, retry })
        : {
            role,
            history,
            instruction:
              'Write 4 implied first-person past-tense bullets. Aim for 430px to 530px each, roughly 70 to 84 characters, still strictly <= 555px. Keep why-it-is-impressive context from the interview. Never refer to the job seeker in third person. End every bullet with a period.',
          },
    ),
    schemaName: 'resume_bullets',
    schema: BULLETS_SCHEMA,
    temperature: revising ? 0.2 : 0.3,
    maxTokens: GROK_MAX_TOKENS.generate,
    budgetMs: 32 * 1000,
  });
}

async function expandStubbyBullets(fitted, { revising, role, history, bullets, feedback, grok }) {
  if (!hasStubbyBullet(fitted)) return fitted;
  try {
    const result = await grok({
      system: revising ? REVISE_SYSTEM : GENERATE_SYSTEM,
      user: JSON.stringify({
        role,
        history,
        bullets: bulletTexts(fitted),
        currentBullets: bullets,
        feedback,
        instruction:
          'Rewrite any stubby half-line bullets so each of the 4 bullets is a fuller 1-line bullet around 430px to 530px, roughly 70 to 84 characters, still strictly <= 555px. Keep every fact, comparison, and why-it-is-impressive context from the source material. Use implied first-person past tense. Never refer to the job seeker as the rep or the candidate. End every bullet with a period. Never invent facts.',
      }),
      schemaName: 'resume_bullets',
      schema: BULLETS_SCHEMA,
      temperature: 0.2,
      maxTokens: GROK_MAX_TOKENS.generate,
      budgetMs: 16 * 1000,
    });
    const expanded = await fitGeneratedBullets(result.bullets, { grok, allowModel: true });
    return hasStubbyBullet(expanded) && !hasStubbyBullet(fitted) ? fitted : expanded;
  } catch {
    return fitted;
  }
}

export async function produceFittedBullets({
  revising = false,
  role,
  history,
  bullets = [],
  feedback = '',
  grok = grokJson,
} = {}) {
  let result = await requestBullets({ revising, role, history, bullets, feedback, grok });
  if (revising && bulletsAreUnchanged(bullets, result.bullets)) {
    result = await requestBullets({ revising, role, history, bullets, feedback, grok, retry: true });
  }
  const fitted = await fitGeneratedBullets(result.bullets, { grok, allowModel: true });
  return expandStubbyBullets(fitted, { revising, role, history, bullets, feedback, grok });
}
