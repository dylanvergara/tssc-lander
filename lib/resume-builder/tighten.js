import { grokJson } from './grok.js';
import { ensureFourBullets } from './bullets.js';
import { rewriteBulletsToFit } from './fit.js';

export async function tightenBullets(bullets, { allowModel = true, grok = grokJson, budgetMs = 10 * 1000 } = {}) {
  const current = (Array.isArray(bullets) ? bullets : [bullets]).filter((item) => String(item || '').trim());
  return rewriteBulletsToFit(current, { grok, allowModel, budgetMs, attemptTimeoutMs: 10 * 1000 });
}

export async function tightenFour(bullets, options) {
  const four = ensureFourBullets(bullets);
  return tightenBullets(four, options);
}
