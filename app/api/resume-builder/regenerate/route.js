import { GROK_MAX_TOKENS, XAI_API_KEY_MISSING, grokConfigured, grokJson } from '../../../../lib/resume-builder/grok.js';
import { json, limitRequest, readJson, requireConfigured, requireOrigin, requireSession } from '../../../../lib/resume-builder/http.js';
import { BULLET_SCHEMA, REGENERATE_SYSTEM } from '../../../../lib/resume-builder/prompts.js';
import { historyForRole, normalizeRole } from '../../../../lib/resume-builder/roles.js';
import { clip } from '../../../../lib/resume-builder/http.js';
import { RESUME_BUILDER_LIMITS } from '../../../../lib/resume-builder/limits.js';
import { sanitizeBullet } from '../../../../lib/resume-builder/bullets.js';
import { tightenBullets } from '../../../../lib/resume-builder/tighten.js';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request) {
  const originError = requireOrigin(request);
  if (originError) return originError;
  const configError = requireConfigured();
  if (configError) return configError;
  const auth = requireSession(request);
  if (auth.error) return auth.error;
  const limited = limitRequest(request, auth.session, 'ai');
  if (limited) return limited;
  if (!grokConfigured()) {
    return json(503, { error: XAI_API_KEY_MISSING });
  }

  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const role = normalizeRole(parsed.body.role);
  if (!role) return json(400, { error: 'A valid role is required.' });
  const history = historyForRole(parsed.body.history, role.id);
  const current = sanitizeBullet(clip(parsed.body.bullet, RESUME_BUILDER_LIMITS.maxBulletChars * 4));
  const index = Number(parsed.body.index);
  if (!current) return json(400, { error: 'The current bullet is required.' });

  try {
    const result = await grokJson({
      system: REGENERATE_SYSTEM,
      user: JSON.stringify({ role, history, current, index }),
      schemaName: 'resume_bullet',
      schema: BULLET_SCHEMA,
      temperature: 0.4,
      maxTokens: GROK_MAX_TOKENS.regenerate,
    });
    const tightened = await tightenBullets([result.bullet || current], { allowModel: false });
    return json(200, { bullet: tightened[0].text, meta: tightened[0] });
  } catch (error) {
    console.error('[resume-builder] regenerate failed', error);
    return json(error.status || 502, { error: error.message || 'Could not regenerate that bullet.' });
  }
}
