import { grokConfigured, grokJson } from '../../../../lib/resume-builder/grok.js';
import { json, limitRequest, readJson, requireConfigured, requireOrigin, requireSession } from '../../../../lib/resume-builder/http.js';
import { INTERVIEW_SCHEMA, INTERVIEW_SYSTEM } from '../../../../lib/resume-builder/prompts.js';
import { normalizeHistory, normalizeRole } from '../../../../lib/resume-builder/roles.js';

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
    return json(503, { error: 'XAI_API_KEY is not set on the server.' });
  }

  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const role = normalizeRole(parsed.body.role);
  if (!role) return json(400, { error: 'A valid role is required.' });
  const history = normalizeHistory(parsed.body.history);

  try {
    const result = await grokJson({
      system: INTERVIEW_SYSTEM,
      user: JSON.stringify({
        role,
        history,
        instruction: history.length
          ? 'Continue the interview. Ask 2-3 new questions that fill remaining metric gaps.'
          : 'Start the interview for this role. Ask 2-3 sharp questions.',
      }),
      schemaName: 'resume_interview',
      schema: INTERVIEW_SCHEMA,
      temperature: 0.3,
    });
    const questions = Array.isArray(result.questions)
      ? result.questions.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 3)
      : [];
    const message = String(result.message || questions.join(' ')).trim();
    return json(200, {
      message: message || 'Share any ranking, quota, or standout results you remember for this role.',
      questions,
      readyToGenerate: Boolean(result.readyToGenerate),
    });
  } catch (error) {
    console.error('[resume-builder] interview failed', error);
    return json(error.status || 502, { error: error.message || 'Could not continue the interview.' });
  }
}
