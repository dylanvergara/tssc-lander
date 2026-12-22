import { GROK_MAX_TOKENS, XAI_API_KEY_MISSING, grokConfigured, grokJson, logResumeBuilderEvent, readGrokTelemetry } from '../../../../lib/resume-builder/grok.js';
import { json, limitRequest, readJson, requireConfigured, requireOrigin, requireSession } from '../../../../lib/resume-builder/http.js';
import {
  buildInterviewUserPayload,
  closedInterviewTurn,
  finalizeInterviewTurn,
  interviewTurnNeedsRetry,
  shouldCloseInterview,
} from '../../../../lib/resume-builder/interview-flow.js';
import {
  discoveryHasSolidCoverage,
  interviewHasEstimateGaps,
  interviewMode,
  isFillerCatchAllQuestion,
  normalizeInterviewSlots,
  peerStandingQuestions,
  remainingEstimateGaps,
} from '../../../../lib/resume-builder/interview-state.js';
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
  const slots = normalizeInterviewSlots(parsed.body.slots || parsed.body.role?.interviewSlots, role);
  const turnRules =
    'Interview only this one role. Give this role the same thorough interview depth as a single-job session. Never shorten, rush, or wrap up early because other jobs may remain. Never reuse messages, answers, or turn counts from any other job. If the history is empty, start a brand new interview for this role. Each question must be its own item in questions, and each question must end with a question mark. Never number the questions. message is a short natural lead-in and must not repeat the questions. Never send a standalone statement with no question. Every turn must either ask at least 1 real question or set readyToGenerate true with an empty questions array and tell the user to press Generate 4 bullets below. If they do not know a valuable number, ask them to estimate. Almost always ask roughly how many other people held the same position and how the user performed or ranked amongst them, unless they already stated both, said it was a solo role, said they cannot estimate it, or that question was already asked. Never re-ask a question the user already answered. Never repeat a question already asked in history. If the user says they have shared everything after at least 2 factual turns, set readyToGenerate true. Return updated slots.';

  if (shouldCloseInterview(history)) {
    const closed = closedInterviewTurn(history, slots);
    logResumeBuilderEvent({
      route: '/interview',
      roleTitle: role.title,
      mode: interviewMode(discovery),
      model: null,
      reasoningEffort: null,
      latencyMs: 0,
      readyToGenerate: true,
    });
    return json(200, closed);
  }

  const startedAt = Date.now();
  try {
    const payload = buildInterviewUserPayload({ role, history, discovery, slots, turnRules });
    let result = await grokJson({
      system: INTERVIEW_SYSTEM,
      user: JSON.stringify(payload),
      schemaName: 'resume_interview',
      schema: INTERVIEW_SCHEMA,
      temperature: 0.3,
      maxTokens: GROK_MAX_TOKENS.interview,
    });
    if (interviewTurnNeedsRetry(result, history, { role, discovery })) {
      result = await grokJson({
        system: INTERVIEW_SYSTEM,
        user: JSON.stringify({
          ...payload,
          instruction: `${payload.instruction} The previous draft was invalid. Ask 1-3 concrete unanswered questions ending with a question mark, including one estimate pushback for any vague ranking, unbenchmarked volume or revenue, or newly revealed achievement that still lacks scope. If peer count and standing amongst peers are still missing, ask roughly how many other people held the same position and how the user performed or ranked amongst them. Set readyToGenerate true only with an empty questions array and tell the user to press Generate 4 bullets below, and only if the material is benchmarked or the user said they have no further estimates. On a pasted-bullets first turn, never ask generic day-to-day responsibilities. Read originalBullets and ask what mattered most plus targeted questions about weak bullets.`,
        }),
        schemaName: 'resume_interview',
        schema: INTERVIEW_SCHEMA,
        temperature: 0.3,
        maxTokens: GROK_MAX_TOKENS.interview,
      });
    }
    let turn = finalizeInterviewTurn(result, history, { role, discovery, slots });
    if (turn.needsRetry) {
      result = await grokJson({
        system: INTERVIEW_SYSTEM,
        user: JSON.stringify({
          ...payload,
          slots: turn.slots,
          instruction: `${payload.instruction} The previous draft had no usable question and was not ready to generate. Ask 1-3 concrete unanswered questions that were not already asked, including one estimate pushback for any vague ranking, unbenchmarked volume or revenue, or newly revealed achievement that still lacks scope. If peer count and standing amongst peers are still missing, ask roughly how many other people held the same position and how the user performed or ranked amongst them. Set readyToGenerate true only if all 4 slots have real benchmarked substance, 4 distinct discovery accomplishments have enough detail, the user said they have nothing else to add, or the user said they have no further estimates. Never invent a filler catch-all question. Never re-ask something the user already said they cannot measure.`,
        }),
        schemaName: 'resume_interview',
        schema: INTERVIEW_SCHEMA,
        temperature: 0.3,
        maxTokens: GROK_MAX_TOKENS.interview,
      });
      turn = finalizeInterviewTurn(result, history, { role, discovery, slots: turn.slots });
    }
    if (turn.needsRetry) {
      const solid =
        (discoveryHasSolidCoverage(history, turn.slots) && !interviewHasEstimateGaps(history, role)) ||
        shouldCloseInterview(history);
      if (solid) {
        turn = closedInterviewTurn(history, turn.slots);
      } else if (remainingEstimateGaps(history, role).includes('peers')) {
        turn = {
          message: turn.message || 'One comparison will show how you stood amongst others in the same role.',
          questions: peerStandingQuestions(),
          readyToGenerate: false,
          slots: turn.slots,
        };
      } else {
        const fallback = 'What measurable result from this role is still missing a number or comparison?';
        turn = {
          message: turn.message || 'I still need a few concrete facts for this role.',
          questions: isFillerCatchAllQuestion(fallback) ? ['Which result from this role still needs a number?'] : [fallback],
          readyToGenerate: false,
          slots: turn.slots,
        };
      }
    }
    const telemetry = readGrokTelemetry(result) || {};
    logResumeBuilderEvent({
      route: '/interview',
      roleTitle: role.title,
      mode: interviewMode(discovery),
      model: telemetry.model || null,
      reasoningEffort: telemetry.reasoningEffort || null,
      latencyMs: telemetry.latencyMs || Date.now() - startedAt,
      readyToGenerate: Boolean(turn.readyToGenerate),
    });
    return json(200, {
      message: turn.message,
      questions: turn.questions,
      readyToGenerate: Boolean(turn.readyToGenerate),
      slots: turn.slots,
    });
  } catch (error) {
    console.error('[resume-builder] interview failed', error);
    return json(error.status || 502, { error: error.message || 'Could not continue the interview.' });
  }
}
