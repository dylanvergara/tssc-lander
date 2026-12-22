import { GROK_MAX_TOKENS, grokJson } from './grok.js';
import { BULLETS_SCHEMA, GENERATE_SYSTEM, REVISE_SYSTEM } from './prompts.js';
import { buildRevisionUserPayload } from './revise.js';
import { fitGeneratedBullets } from './fit.js';

export async function produceFittedBullets({
  revising = false,
  role,
  history,
  bullets = [],
  feedback = '',
  grok = grokJson,
} = {}) {
  const result = await grok({
    system: revising ? REVISE_SYSTEM : GENERATE_SYSTEM,
    user: JSON.stringify(
      revising
        ? buildRevisionUserPayload({ role, history, bullets, feedback })
        : {
            role,
            history,
          },
    ),
    schemaName: 'resume_bullets',
    schema: BULLETS_SCHEMA,
    temperature: revising ? 0.2 : 0.3,
    maxTokens: GROK_MAX_TOKENS.generate,
    budgetMs: 32 * 1000,
  });
  return fitGeneratedBullets(result.bullets, { grok, allowModel: true });
}
