import { GROK_MAX_TOKENS, XAI_API_KEY_MISSING, grokConfigured, grokJson } from '../../../../lib/resume-builder/grok.js';
import { json, limitRequest, readJson, requireConfigured, requireOrigin, requireSession } from '../../../../lib/resume-builder/http.js';
import {
  buildInterviewUserPayload,
  closedInterviewTurn,
  finalizeInterviewTurn,
  interviewTurnNeedsRetry,
  shouldCloseInterview,
} from '../../../../lib/resume-builder/interview-flow.js';
import { INTERVIEW_SCHEMA, INTERVIEW_SYSTEM } from '../../../../lib/resume-builder/prompts.js';
import { historyForRole, needsDiscoveryInterview, normalizeRole } from '../../../../lib/resume-builder/roles.js';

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
  const discovery = needsDiscoveryInterview(role);
  const turnRules =
    'Interview only this one role. Give this role the same thorough interview depth as a single-job session. Never shorten, rush, or wrap up early because other jobs may remain. Never reuse messages, answers, or turn counts from any other job. If the history is empty, start a brand new interview for this role. Each question must be its own item in questions, one question per line, and each question must end with a question mark. Never number the questions. Never merge questions into one sentence. message is a short natural lead-in grounded in what the user just answered, and must not repeat the questions. Never say "One more detail" or "One last question" unless this is genuinely the final question. Never send a standalone statement with no question. Every turn must either ask at least 1 real question or set readyToGenerate true with an empty questions array and tell the user to press Generate 4 bullets below. Early in the interview, ask: "What mattered most or was measured most closely in this role?" If they do not know an exact number or Big 3 benchmark, do not skip it immediately: on the next turn, prompt them once for their best honest estimate or rough range. Never nag more than once on the same metric. Only fall back to descriptive detail if they truly have no way to estimate or if the numbers would tell a weak story. Estimates and ranges are totally fine. Do not invent numbers. Frame the role like a top performer without fabricating facts. Always push first for quantified Big 3 context with explicit time periods. Never re-ask an already answered bucket such as team ranking, peer comparison, quota, KPI attainment, or process improvements and training. If the user already described a process improvement, do not ask what process improvements or training they implemented. Once those are answered, ask uncovered dimensions that can power bullets 3 and 4. Only stay descriptive when the numbers tell a weak story or there is genuinely no creative way to quantify the experience. Skip weak denominators, small team sizes, and modest targets. Ask questions that fit this Job Position Title. Never ask a restaurant host what they sold, built, or managed.';

  if (shouldCloseInterview(history)) {
    return json(200, closedInterviewTurn(history));
  }

  try {
    const payload = buildInterviewUserPayload({ role, history, discovery, turnRules });
    let result = await grokJson({
      system: INTERVIEW_SYSTEM,
      user: JSON.stringify(payload),
      schemaName: 'resume_interview',
      schema: INTERVIEW_SCHEMA,
      temperature: 0.3,
      maxTokens: GROK_MAX_TOKENS.interview,
    });
    if (interviewTurnNeedsRetry(result, history, role)) {
      result = await grokJson({
        system: INTERVIEW_SYSTEM,
        user: JSON.stringify({
          ...payload,
          instruction: `${payload.instruction} The previous draft was invalid because it had no real question and readyToGenerate was false. Ask at least 1 concrete unanswered question ending with a question mark, or set readyToGenerate true with an empty questions array and tell the user to press Generate 4 bullets below.`,
        }),
        schemaName: 'resume_interview',
        schema: INTERVIEW_SCHEMA,
        temperature: 0.3,
        maxTokens: GROK_MAX_TOKENS.interview,
      });
    }
    return json(200, finalizeInterviewTurn(result, history, { role, discovery }));
  } catch (error) {
    console.error('[resume-builder] interview failed', error);
    return json(error.status || 502, { error: error.message || 'Could not continue the interview.' });
  }
}
