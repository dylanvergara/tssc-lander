import { GROK_MAX_TOKENS, grokJson } from './grok.js';
import { describeBullet, ensureFourBullets, sanitizeBullet, tightenBulletLocally } from './bullets.js';
import { TIGHTEN_SYSTEM, BULLETS_SCHEMA } from './prompts.js';

export async function tightenBullets(bullets, { allowModel = true } = {}) {
  let current = (Array.isArray(bullets) ? bullets : [bullets]).map((item) => sanitizeBullet(item));
  const described = current.map(describeBullet);
  if (described.every((item) => item.fits) || !allowModel) {
    return current.map((item) => (describeBullet(item).fits ? describeBullet(item) : tightenBulletLocally(item)));
  }

  try {
    const result = await grokJson({
      system: TIGHTEN_SYSTEM,
      user: JSON.stringify({ bullets: current }),
      schemaName: 'tightened_bullets',
      schema: BULLETS_SCHEMA,
      temperature: 0.1,
      maxTokens: GROK_MAX_TOKENS.tighten,
    });
    const next = Array.isArray(result.bullets) ? result.bullets : current;
    current = current.map((item, index) => sanitizeBullet(next[index] || item));
  } catch {
    // Fall through to local trim so a model error cannot leave overflow bullets.
  }

  return current.map((item) => {
    const clean = describeBullet(item);
    return clean.fits ? clean : tightenBulletLocally(clean.text);
  });
}

export async function tightenFour(bullets, options) {
  const four = ensureFourBullets(bullets);
  return tightenBullets(four, options);
}
