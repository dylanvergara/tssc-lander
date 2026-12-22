import { GROK_MAX_TOKENS, XAI_API_KEY_MISSING, grokConfigured, grokJson } from '../../../../lib/resume-builder/grok.js';
import { json, limitRequest, readJson, requireConfigured, requireOrigin, requireSession } from '../../../../lib/resume-builder/http.js';
import { BULLETS_SCHEMA, GENERATE_SYSTEM } from '../../../../lib/resume-builder/prompts.js';
import { normalizeHistory, normalizeRole } from '../../../../lib/resume-builder/roles.js';
import { tightenFour } from '../../../../lib/resume-builder/tighten.js';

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
  const history = normalizeHistory(parsed.body.history);

  try {
    const result = await grokJson({
      system: GENERATE_SYSTEM,
      user: JSON.stringify({
        role,
        history,
      }),
      schemaName: 'resume_bullets',
      schema: BULLETS_SCHEMA,
      temperature: 0.3,
      maxTokens: GROK_MAX_TOKENS.generate,
    });
    const tightened = await tightenFour(result.bullets, { allowModel: false });
    return json(200, {
      bullets: tightened.map((item) => item.text),
      meta: tightened,
    });
  } catch (error) {
    console.error('[resume-builder] generate failed', error);
    return json(error.status || 502, { error: error.message || 'Could not generate bullets.' });
  }
}
