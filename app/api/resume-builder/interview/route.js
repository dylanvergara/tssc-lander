import { GROK_MAX_TOKENS, XAI_API_KEY_MISSING, grokConfigured, grokJson, logResumeBuilderEvent, readGrokTelemetry } from '../../../../lib/resume-builder/grok.js';
import { json, limitRequest, readJson, requireConfigured, requireOrigin, requireSession } from '../../../../lib/resume-builder/http.js';
import {
  ROLE_REASONING_RULE,
  buildInterviewUserPayload,
  closedInterviewTurn,
  fallbackInterviewTurn,
  finalizeInterviewTurn,
  interviewTurnNeedsRetry,
  messageTellsUserToGenerate,
  shouldCloseInterview,
  shouldShortCircuitDiscoveryExtraRound,
} from '../../../../lib/resume-builder/interview-flow.js';
import {
  interviewMode,
  normalizeInterviewSlots,
} from '../../../../lib/resume-builder/interview-state.js';
import {
  INTERVIEW_ROUTE_DEADLINE_MS,
  interviewCallBudget,
} from '../../../../lib/resume-builder/interview-deadline.js';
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
  const turnOptions = { role, discovery, slots };
  const turnRules =
    `Interview only this one role. Give this role the same thorough interview depth as a single-job session. Never shorten, rush, or wrap up early because other jobs may remain. Never reuse messages, answers, or turn counts from any other job. If the history is empty, start a brand new interview for this role. ${ROLE_REASONING_RULE} Each question must be its own item in questions, and each question must end with a question mark. Never number the questions. message is a short natural lead-in and must not repeat the questions. Never send a standalone statement with no question. Every turn must either ask at least 1 real question or set readyToGenerate true with an empty questions array and tell the user to press Generate 4 bullets below. Never tell the user to press Generate when readyToGenerate is false. If they do not know a valuable number, ask them to estimate. Almost always ask roughly how many other people held the same position and how the user performed or ranked amongst them, unless they already stated both, said it was a solo role, said they cannot estimate it, or that question was already asked. Never re-ask a question the user already answered. Never repeat a question already asked in history, including rephrased repeats of the same topic such as crew or headcount, inspections, budget, schedule, project count, safety, or certifications. If the user skipped a question or answered a different one, do not re-ask that skipped topic on the next turn. Never repeat a question from the immediately preceding turn, and never ask the same topic 3 times. For from-scratch discovery, after 2 factual user turns, if peer headcount or exact standing is still unanswered and was not asked on the immediately preceding turn, ask it once more, with at most 2 peer or rank asks total. Also ask tenure or training once if the user has not mentioned duration or whether they trained or mentored new hires. If no new unanswered topics remain after at least 2 factual user turns, set readyToGenerate true with an empty questions array and tell the user to press Generate 4 bullets below. For from-scratch discovery, do not wrap up after only 2 factual user turns while peer standing or tenure and training are still unanswered and unexcused. After 3 factual user turns, if no new unanswered topics remain, set readyToGenerate true. Never repeat "What measurable result from this role is still missing a number or comparison?" If that catch-all was already asked, set readyToGenerate true. If the user says they have shared everything after at least 2 factual turns, set readyToGenerate true. If a pasted-bullets user says they have shared everything, or a user who cannot measure numbers says they have nothing else to add, set readyToGenerate true after at least 1 user turn. Return updated slots.`;

  if (shouldCloseInterview(history, turnOptions)) {
    const closed = closedInterviewTurn(history, slots, turnOptions);
    logResumeBuilderEvent({
      route: '/interview',
      roleTitle: role.title,
      mode: interviewMode(discovery),
      model: null,
      reasoningEffort: null,
      latencyMs: 0,
      callLatencyMs: [],
      readyToGenerate: true,
    });
    return json(200, closed);
  }

  const startedAt = Date.now();
  const deadline = startedAt + INTERVIEW_ROUTE_DEADLINE_MS;
  const callTelemetry = [];

  function respond(turn, result) {
    const telemetry = readGrokTelemetry(result) || {};
    logResumeBuilderEvent({
      route: '/interview',
      roleTitle: role.title,
      mode: interviewMode(discovery),
      model: telemetry.model || null,
      reasoningEffort: telemetry.reasoningEffort || null,
      latencyMs: Date.now() - startedAt,
      callLatencyMs: callTelemetry,
      attemptModels: Array.isArray(telemetry.attemptModels) ? telemetry.attemptModels : [],
      attemptLatencies: Array.isArray(telemetry.attemptLatencies) ? telemetry.attemptLatencies : [],
      readyToGenerate: Boolean(turn.readyToGenerate),
    });
    return json(200, {
      message: turn.message,
      questions: turn.questions,
      readyToGenerate: Boolean(turn.readyToGenerate),
      slots: turn.slots,
    });
  }

  if (shouldShortCircuitDiscoveryExtraRound(history, turnOptions)) {
    const turn = finalizeInterviewTurn(
      { message: '', questions: [], readyToGenerate: false, slots },
      history,
      turnOptions,
    );
    return respond(turn, null);
  }

  try {
    const payload = buildInterviewUserPayload({ role, history, discovery, slots, turnRules });
    const firstBudget = interviewCallBudget(deadline);
    let result = await grokJson({
      system: INTERVIEW_SYSTEM,
      user: JSON.stringify(payload),
      schemaName: 'resume_interview',
      schema: INTERVIEW_SCHEMA,
      temperature: 0.3,
      maxTokens: GROK_MAX_TOKENS.interview,
      budgetMs: firstBudget.budgetMs,
      attemptTimeoutMs: firstBudget.attemptTimeoutMs,
    });
    callTelemetry.push(readGrokTelemetry(result)?.latencyMs || null);
    if (interviewTurnNeedsRetry(result, history, turnOptions)) {
      const retryBudget = interviewCallBudget(deadline);
      if (retryBudget.skipRetry) {
        let turn = finalizeInterviewTurn(result, history, turnOptions);
        if (turn.needsRetry) {
          turn = fallbackInterviewTurn(turn, history, { role, discovery, slots: turn.slots });
        }
        if (!turn.readyToGenerate && messageTellsUserToGenerate(turn.message)) {
          turn = {
            ...turn,
            message: 'A few concrete details will make these bullets stronger.',
          };
        }
        return respond(turn, result);
      }
      result = await grokJson({
        system: INTERVIEW_SYSTEM,
        user: JSON.stringify({
          ...payload,
          instruction: `${payload.instruction} The previous draft was invalid. Ask 1-3 concrete unanswered questions ending with a question mark, including one estimate pushback for any vague ranking, unbenchmarked volume or revenue, or newly revealed achievement that still lacks scope. Never repeat a question already asked, including a rephrased version of the same topic. If peer count and standing amongst peers are still missing, ask roughly how many other people held the same position and how the user performed or ranked amongst them. Set readyToGenerate true only with an empty questions array and tell the user to press Generate 4 bullets below, and only if the material is benchmarked or the user said they have no further estimates. Never tell the user to press Generate when readyToGenerate is false. On a pasted-bullets first turn, never ask generic day-to-day responsibilities. Read originalBullets and ask what mattered most plus targeted questions about weak bullets.`,
        }),
        schemaName: 'resume_interview',
        schema: INTERVIEW_SCHEMA,
        temperature: 0.3,
        maxTokens: GROK_MAX_TOKENS.interview,
        budgetMs: retryBudget.budgetMs,
        attemptTimeoutMs: retryBudget.attemptTimeoutMs,
      });
      callTelemetry.push(readGrokTelemetry(result)?.latencyMs || null);
    }
    let turn = finalizeInterviewTurn(result, history, turnOptions);
    if (turn.needsRetry) {
      const secondRetryBudget = interviewCallBudget(deadline);
      if (secondRetryBudget.skipRetry) {
        turn = fallbackInterviewTurn(turn, history, { role, discovery, slots: turn.slots });
      } else {
        result = await grokJson({
          system: INTERVIEW_SYSTEM,
          user: JSON.stringify({
            ...payload,
            slots: turn.slots,
            instruction: `${payload.instruction} The previous draft had no usable question and was not ready to generate. Ask 1-3 concrete unanswered questions that were not already asked, including one estimate pushback for any vague ranking, unbenchmarked volume or revenue, or newly revealed achievement that still lacks scope. Never repeat a skipped or already asked topic in different words. If no new unanswered topics remain after at least 2 factual user turns, set readyToGenerate true with an empty questions array. If peer count and standing amongst peers are still missing, ask roughly how many other people held the same position and how the user performed or ranked amongst them. Set readyToGenerate true only if all 4 slots have real benchmarked substance, 4 distinct discovery accomplishments have enough detail, the user said they have nothing else to add, or the user said they have no further estimates. Never invent a filler catch-all question. Never repeat "What measurable result from this role is still missing a number or comparison?" Never tell the user to press Generate when readyToGenerate is false. Never re-ask something the user already said they cannot measure.`,
          }),
          schemaName: 'resume_interview',
          schema: INTERVIEW_SCHEMA,
          temperature: 0.3,
          maxTokens: GROK_MAX_TOKENS.interview,
          budgetMs: secondRetryBudget.budgetMs,
          attemptTimeoutMs: secondRetryBudget.attemptTimeoutMs,
        });
        callTelemetry.push(readGrokTelemetry(result)?.latencyMs || null);
        turn = finalizeInterviewTurn(result, history, { role, discovery, slots: turn.slots });
      }
    }
    if (turn.needsRetry) {
      turn = fallbackInterviewTurn(turn, history, { role, discovery, slots: turn.slots });
    }
    if (!turn.readyToGenerate && messageTellsUserToGenerate(turn.message)) {
      turn = {
        ...turn,
        message: 'A few concrete details will make these bullets stronger.',
      };
    }
    return respond(turn, result);
  } catch (error) {
    const failure = {
      route: '/interview',
      roleTitle: role.title,
      status: error.status || 502,
      attemptModels: Array.isArray(error.attemptModels) ? error.attemptModels : [],
      attemptLatencies: Array.isArray(error.attemptLatencies) ? error.attemptLatencies : [],
      latencyMs: error.latencyMs || Date.now() - startedAt,
      callLatencyMs: callTelemetry,
    };
    logResumeBuilderEvent(failure);
    console.error('[resume-builder] interview failed', failure);
    return json(error.status || 502, { error: error.message || 'Could not continue the interview.' });
  }
}
