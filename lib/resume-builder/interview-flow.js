import {
  dropAnsweredBucketQuestions,
  hasEnoughBulletMaterial,
  interviewCoverageSummary,
  pendingEstimateNudge,
  uncoveredSubstanceQuestions,
} from './answered-buckets.js';
import { MATTERED_MOST_QUESTION, missingInterviewGaps, roleAwareFallbackQuestions } from './big3.js';
import {
  normalizeInterviewTurn,
  questionsFromLooseMessage,
  realInterviewQuestions,
  stripInterviewQuestionNumbering,
} from './interview-turn.js';

const ROBOTIC_LEAD =
  /\b(?:one more detail|one last (?:question|detail)|a few concrete details will make these bullets stronger|a few comparative details will make these bullets stronger|a few more details will make all 4 bullets stronger)\b/i;

const FALLBACK_LEADS = [
  'Thanks, that helps. I still need a couple of specifics.',
  'Got it. Let us pin down the results that mattered most.',
  'Understood. A bit more on the numbers will help.',
  'That is useful. Let us capture how this compared.',
  'Thanks for sharing that. I want to lock in the remaining facts.',
];

export const READY_TO_GENERATE_MESSAGE =
  'We have enough detail to write your four bullets. Press Generate 4 bullets below when you are ready.';

export const ONE_JOB_INTERVIEW_RULE =
  'This interview is only about this one role. Use only this role and this conversation history. Never reuse messages, answers, or turn counts from any other job. Give this role the same thorough interview depth as a single-job session. Never shorten, rush, skip discovery, or wrap up early because other jobs may remain. If the history is empty, start a brand new interview for this role.';

// Emergency ceiling only. A broken session must never loop forever.
export const INTERVIEW_USER_TURN_CAP = 15;

const WRAP_UP_PATTERNS = [
  /\bi just told you\b/i,
  /\balready (told|answered|said|gave)\b/i,
  /\byou already asked\b/i,
  /\basked (that|this) already\b/i,
  /\bsame questions?\b/i,
  /\bstop (asking|repeating|interviewing)\b/i,
  /\bwrap (this |it )?up\b/i,
  /\b(that'?s|that is) enough\b/i,
  /\b(that'?s|that is) all i have\b/i,
  /\bjust generate\b/i,
  /\bgenerate now\b/i,
  /\bgenerate (the |my )?bullets\b/i,
];

const QUESTION_STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'did',
  'you',
  'your',
  'what',
  'how',
  'many',
  'was',
  'were',
  'on',
  'of',
  'to',
  'for',
  'in',
  'and',
  'or',
  'do',
  'does',
]);

export function userTurnCount(history) {
  return (Array.isArray(history) ? history : []).filter((turn) => turn?.role === 'user').length;
}

export function lastUserMessage(history) {
  const turns = Array.isArray(history) ? history : [];
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    if (turns[index]?.role === 'user') return String(turns[index].content || '');
  }
  return '';
}

export function userWantsToFinish(history) {
  const text = lastUserMessage(history);
  return WRAP_UP_PATTERNS.some((pattern) => pattern.test(text));
}

export function shouldCloseInterview(history) {
  return userTurnCount(history) >= INTERVIEW_USER_TURN_CAP || userWantsToFinish(history);
}

export function readyInterviewTurn(history) {
  const message = userWantsToFinish(history)
    ? 'Got it. We will use what you already shared. Press Generate 4 bullets below when you are ready.'
    : READY_TO_GENERATE_MESSAGE;
  return {
    message,
    questions: [],
    readyToGenerate: true,
  };
}

export function closedInterviewTurn(history) {
  return readyInterviewTurn(history);
}

export function formatInterviewTranscript(history) {
  return (Array.isArray(history) ? history : [])
    .map((turn, index) => {
      const label = turn?.role === 'assistant' ? 'Assistant' : 'User';
      return `${label} turn ${index + 1}:\n${String(turn?.content || '').trim()}`;
    })
    .filter((block) => !block.endsWith(':\n'))
    .join('\n\n');
}

function normalizeQuestion(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function questionTokens(text) {
  return normalizeQuestion(text)
    .split(' ')
    .filter((word) => word && !QUESTION_STOP_WORDS.has(word));
}

export function questionsRepeat(previous, next) {
  const left = normalizeQuestion(previous);
  const right = normalizeQuestion(next);
  if (!left || !right) return false;
  if (left === right) return true;
  if (left.includes(right) || right.includes(left)) return true;
  const leftTokens = new Set(questionTokens(previous));
  const rightTokens = questionTokens(next);
  if (!leftTokens.size || !rightTokens.length) return false;
  const overlap = rightTokens.filter((token) => leftTokens.has(token)).length;
  const ratio = overlap / Math.min(leftTokens.size, rightTokens.length);
  return overlap >= 2 && ratio >= 0.6;
}

export function answeredInterviewQuestions(history) {
  const answered = [];
  let pending = [];
  for (const turn of Array.isArray(history) ? history : []) {
    if (turn?.role === 'assistant') {
      pending = questionsFromLooseMessage(turn.content);
      if (!pending.length && Array.isArray(turn.questions)) {
        pending = turn.questions.map((item) => stripInterviewQuestionNumbering(item)).filter(Boolean);
      }
    } else if (turn?.role === 'user' && pending.length) {
      answered.push(...pending);
      pending = [];
    }
  }
  return answered;
}

export function dropAnsweredQuestions(questions, history) {
  const answered = answeredInterviewQuestions(history);
  return (Array.isArray(questions) ? questions : []).filter(
    (question) => !answered.some((previous) => questionsRepeat(previous, question)),
  );
}

function askedInterviewQuestions(history) {
  const asked = [];
  for (const turn of Array.isArray(history) ? history : []) {
    if (turn?.role !== 'assistant') continue;
    const fromContent = questionsFromLooseMessage(turn.content);
    const fromField = Array.isArray(turn.questions)
      ? turn.questions.map((item) => stripInterviewQuestionNumbering(item)).filter(Boolean)
      : [];
    asked.push(...fromContent, ...fromField);
  }
  return asked;
}

function unusedQuestions(questions, history, role) {
  const asked = askedInterviewQuestions(history);
  return dropAnsweredBucketQuestions(
    dropAnsweredQuestions(realInterviewQuestions(questions), history).filter(
      (question) => !asked.some((previous) => questionsRepeat(previous, question)),
    ),
    role,
    history,
  );
}

export function fallbackInterviewQuestions(history, role, discovery) {
  const gaps = unusedQuestions(missingInterviewGaps(role, history), history, role);
  if (gaps.length) return gaps.slice(0, 2);
  const uncovered = unusedQuestions(uncoveredSubstanceQuestions(role, history), history, role);
  if (uncovered.length) return uncovered.slice(0, 2);
  return unusedQuestions(roleAwareFallbackQuestions(role, discovery), history, role).slice(0, 2);
}

function collectedQuestions(result, turn) {
  const fromTurn = realInterviewQuestions(turn?.questions);
  if (fromTurn.length) return fromTurn;
  return realInterviewQuestions(questionsFromLooseMessage(result?.message || turn?.message));
}

export function interviewTurnNeedsRetry(result, history, role) {
  if (shouldCloseInterview(history)) return false;
  const turn = normalizeInterviewTurn(result);
  if (turn.readyToGenerate) return false;
  return unusedQuestions(collectedQuestions(result, turn), history, role).length === 0;
}

function lastAssistantLead(history) {
  const turns = Array.isArray(history) ? history : [];
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    if (turns[index]?.role !== 'assistant') continue;
    const content = String(turns[index].content || '').trim();
    if (!content) continue;
    return content.split(/\n\n/)[0].split('\n')[0].trim();
  }
  return '';
}

function leadsMatch(left, right) {
  const a = String(left || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const b = String(right || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return Boolean(a) && a === b;
}

export function conversationalInterviewLead(history, previousLead = '') {
  const last = lastUserMessage(history).replace(/\s+/g, ' ').trim();
  const grounded = last
    ? [
        'Thanks for sharing that. I want to lock in a couple more specifics.',
        'Got it. That detail helps. Let us fill in what is still missing.',
        'Understood. I will use what you just shared and ask about the remaining gaps.',
      ]
    : FALLBACK_LEADS;
  const previous = previousLead || lastAssistantLead(history);
  const open = grounded.filter((lead) => !leadsMatch(lead, previous));
  const pool = open.length ? open : grounded;
  return pool[userTurnCount(history) % pool.length];
}

function naturalInterviewLead(message, history, { forceFallback = false } = {}) {
  const previous = lastAssistantLead(history);
  const lead = String(message || '').trim();
  const usable =
    lead &&
    !forceFallback &&
    !questionsFromLooseMessage(lead).length &&
    !ROBOTIC_LEAD.test(lead) &&
    !leadsMatch(lead, previous);
  if (usable) return lead;
  return conversationalInterviewLead(history, previous);
}

function askingInterviewTurn(message, questions, history, options = {}) {
  return {
    message: naturalInterviewLead(message, history, options),
    questions,
    readyToGenerate: false,
  };
}

function followUpQuestions(history, role, discovery) {
  const gaps = unusedQuestions(missingInterviewGaps(role, history), history, role);
  if (gaps.length) return gaps.slice(0, 2);
  if (!hasEnoughBulletMaterial(role, history)) {
    const uncovered = unusedQuestions(uncoveredSubstanceQuestions(role, history), history, role);
    if (uncovered.length) return uncovered.slice(0, 2);
  }
  return fallbackInterviewQuestions(history, role, discovery);
}

function withOpeningMatteredMost(questions, history) {
  const list = Array.isArray(questions) ? questions.filter(Boolean) : [];
  if (userTurnCount(history) > 0) return list.slice(0, 3);
  if (list.some((question) => /mattered most|measured most closely/i.test(question))) return list.slice(0, 3);
  return [MATTERED_MOST_QUESTION, ...list].slice(0, 3);
}

export function finalizeInterviewTurn(result, history, options = {}) {
  if (shouldCloseInterview(history)) return closedInterviewTurn(history);
  const estimate = unusedQuestions(pendingEstimateNudge(options.role, history), history, options.role);
  if (estimate.length) {
    return askingInterviewTurn('Estimates and ranges are totally fine.', estimate, history);
  }
  const turn = normalizeInterviewTurn(result);
  const questions = withOpeningMatteredMost(
    unusedQuestions(collectedQuestions(result, turn), history, options.role),
    history,
  );
  if (questions.length) {
    const modelQuestions = unusedQuestions(realInterviewQuestions(turn.questions), history, options.role);
    const usedFallback = modelQuestions.length === 0;
    return askingInterviewTurn(turn.message, questions, history, { forceFallback: usedFallback });
  }
  if (turn.readyToGenerate) {
    const followUps = followUpQuestions(history, options.role, options.discovery);
    if (followUps.length && (!hasEnoughBulletMaterial(options.role, history) || unusedQuestions(missingInterviewGaps(options.role, history), history, options.role).length)) {
      return askingInterviewTurn('', withOpeningMatteredMost(followUps, history), history, { forceFallback: true });
    }
    return readyInterviewTurn(history);
  }
  const fallback = followUpQuestions(history, options.role, options.discovery);
  if (fallback.length) {
    return askingInterviewTurn('', withOpeningMatteredMost(fallback, history), history, { forceFallback: true });
  }
  return readyInterviewTurn(history);
}

export function buildInterviewUserPayload({ role, history, discovery, turnRules }) {
  const rules = [ONE_JOB_INTERVIEW_RULE, String(turnRules || '').trim()].filter(Boolean).join(' ');
  const coverage = interviewCoverageSummary(role, history);
  const historyRules =
    `Read the entire conversation history carefully, including the transcript. Map short answers such as "50" or "10 min" in order to the previous numbered questions. Never re-ask a question the user already answered or already gave an estimate for. Never re-ask a topic the user already answered. Already answered buckets: ${coverage.answered.join(', ') || 'none'}. Still open buckets: ${coverage.unanswered.join(', ') || 'none'}. Never ask another variation of an answered bucket, including team ranking, peer comparison, quota, KPI attainment, or process improvements and training. If the user already described a process improvement, never ask what process improvements or training they implemented. Always push first for quantified Big 3 context: team ranking or share, performance vs quota or KPI expectations, or industry norms, with explicit time periods. Once ranking, quota, or revenue context is already answered, ask uncovered dimensions that can power bullets 3 and 4, such as close rate, conversion rate, average deal size, referrals, reviews, retention, sales cycle speed, or training and process impact. If the user does not know an exact number or Big 3 benchmark, do not skip it immediately: on the next turn, prompt them once for their best honest estimate or rough range. Never nag more than once on the same metric. Only stay descriptive when they truly have no way to estimate, the numbers tell a weak story, or there is genuinely no creative way to quantify the experience. Keep interviewing until you have enough strong, concrete detail to write 4 distinct, resume-worthy bullets. Do not finish with generic duty filler for bullets 3 and 4. If that quality material is already present, including Big 3 comparative context unless the user cannot provide it, set readyToGenerate true, return an empty questions array, and tell the user to press Generate 4 bullets below. If scope, volume, outcomes, responsibilities, achievements, time periods, or comparative significance are still missing, ask targeted follow-up questions for the facts that are still missing. Never send a standalone statement with no question. Every turn must either include at least 1 real question ending with a question mark, or set readyToGenerate true. If the user asks to stop interviewing and generate now, set readyToGenerate true. Ask questions that fit this Job Position Title. Never ask a restaurant host what they sold, built, or managed.`;
  let instruction;
  if (!history.length) {
    instruction = discovery
      ? `This role was started from scratch and has no existing resume bullets. Ask 1-3 fundamental discovery questions first that fit this Job Position Title. Include this exact question: "${MATTERED_MOST_QUESTION}" Also ask core day-to-day responsibilities, the actual work of THIS role, volume or activity with a clear time period, quotas/KPIs/targets when the role has them, measurable wins, time or money saved, and customer or team impact. Do not jump straight to ranking or quota decimals. Never ask a hospitality or other non-sales role what they sold. Write a short natural lead-in grounded in this role. Never number the questions. ${rules}`
      : `Start the interview for this role. Ask 2-3 sharp questions that fit this Job Position Title. Include this exact question: "${MATTERED_MOST_QUESTION}" Write a short natural lead-in. Never number the questions. ${rules}`;
  } else if (discovery) {
    instruction = `This role was started from scratch or has no original bullets. Continue with fundamental discovery only if core facts are still missing: day-to-day responsibilities, the actual work of THIS role, what mattered most or was measured most closely, volume or activity with a clear time period, quotas/KPIs/targets when the role has them, measurable wins, time or money saved, customer or team impact. Ask 1-3 crisp questions only for facts that are still missing. After those fundamentals are covered, fill remaining ranking, quota, industry, or metric gaps. Never ask a hospitality or other non-sales role what they sold. Write a brief conversational acknowledgement grounded in the user's last answer. Never number the questions. ${historyRules} ${rules}`;
  } else {
    instruction = `Continue the interview only for metric gaps that are still unanswered. Write a brief conversational acknowledgement grounded in the user's last answer. Never number the questions. ${historyRules} ${rules}`;
  }
  return {
    role,
    roleId: role?.id || '',
    history,
    transcript: formatInterviewTranscript(history),
    startedFromScratch: Boolean(discovery),
    independentInterview: history.length === 0,
    userTurns: userTurnCount(history),
    instruction,
  };
}
