import { GROK_MAX_TOKENS, grokJson } from './grok.js';
import { describeBullet, ensureFourBullets, preferCompleteBullet, sanitizeBullet } from './bullets.js';
import { bulletFitsOneLine } from './measure.js';
import { ensureFittedPeriod, fitBulletToOneLine } from './fit.js';
import { TIGHTEN_SYSTEM, BULLETS_SCHEMA } from './prompts.js';

export async function tightenBullets(bullets, { allowModel = true } = {}) {
  let current = (Array.isArray(bullets) ? bullets : [bullets]).map((item) => sanitizeBullet(item));
  const described = current.map((item) => describeBullet(ensureFittedPeriod(item)));
  if (described.every((item) => item.fits && String(item.text || '').endsWith('.'))) {
    return described;
  }

  if (allowModel) {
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
      current = current.map((item, index) => preferCompleteBullet(item, next[index]));
    } catch {
      // Keep the abbreviated phrases. A model error must not chop them mid-phrase.
    }
  }

  current = current.map((item) => ensureFittedPeriod(bulletFitsOneLine(item) ? item : fitBulletToOneLine(item)));
  return current.map((item) => describeBullet(item));
}

export async function tightenFour(bullets, options) {
  const four = ensureFourBullets(bullets);
  return tightenBullets(four, options);
}
