import { XAI_API_KEY_MISSING, grokConfigured, grokJson } from '../../../../lib/resume-builder/grok.js';
import { clip, json, limitRequest, readJson, requireConfigured, requireOrigin, requireSession } from '../../../../lib/resume-builder/http.js';
import { RESUME_BUILDER_LIMITS } from '../../../../lib/resume-builder/limits.js';
import { PARSE_SCHEMA, PARSE_SYSTEM } from '../../../../lib/resume-builder/prompts.js';
import { newRoleId, normalizeRoles } from '../../../../lib/resume-builder/roles.js';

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
  const text = clip(parsed.body.text, RESUME_BUILDER_LIMITS.maxResumeChars);
  if (text.length < 40) {
    return json(400, { error: 'That text is too short to find past work experience.' });
  }

  try {
    const result = await grokJson({
      system: PARSE_SYSTEM,
      user: text,
      schemaName: 'resume_roles',
      schema: PARSE_SCHEMA,
    });
    const roles = normalizeRoles(
      (result.roles || []).map((role) => ({
        ...role,
        id: newRoleId(),
      })),
    );
    if (!roles.length) {
      return json(422, { error: 'No past jobs were found. Paste work experience, add a job, or start from scratch.' });
    }
    return json(200, { roles });
  } catch (error) {
    console.error('[resume-builder] parse failed', error);
    return json(error.status || 502, { error: error.message || 'Could not parse work experience.' });
  }
}
