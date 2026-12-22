import { XAI_API_KEY_MISSING, grokConfigured, grokJson } from '../../../../lib/resume-builder/grok.js';
import { json, limitRequest, readJson, requireConfigured, requireOrigin, requireSession } from '../../../../lib/resume-builder/http.js';
import { INTERVIEW_SCHEMA, INTERVIEW_SYSTEM } from '../../../../lib/resume-builder/prompts.js';
import { needsDiscoveryInterview, normalizeHistory, normalizeRole } from '../../../../lib/resume-builder/roles.js';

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
  const discovery = needsDiscoveryInterview(role);

  try {
    const result = await grokJson({
      system: INTERVIEW_SYSTEM,
      user: JSON.stringify({
        role,
        history,
        startedFromScratch: discovery,
        instruction: discovery
          ? history.length
            ? 'This role was started from scratch or has no original bullets. Continue with fundamental discovery if core facts are still missing: day-to-day responsibilities, what they sold/built/managed, volume/activity, team size, quotas/KPIs/targets, measurable wins, time/money saved, customer/team impact. Ask 1-3 crisp questions. After those fundamentals are covered, fill remaining metric gaps. Do not invent numbers.'
            : 'This role was started from scratch and has no existing resume bullets. Ask 1-3 fundamental discovery questions first: core day-to-day responsibilities, what they sold/built/managed, volume/activity, team size, quotas/KPIs/targets, measurable wins, time/money saved, and customer/team impact. Do not jump straight to ranking or quota decimals.'
          : history.length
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
