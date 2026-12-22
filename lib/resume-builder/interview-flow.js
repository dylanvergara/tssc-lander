import {
  interviewLead,
  normalizeInterviewTurn,
  questionsFromLooseMessage,
  realInterviewQuestions,
  stripInterviewQuestionNumbering,
} from './interview-turn.js';
import {
  GENERIC_RESPONSIBILITIES,
  MATTERED_MOST_QUESTION,
  normalizeInterviewSlots,
  pastedTurnOneNeedsRetry,
  seedInterviewSlots,
  slotsReadyToGenerate,
} from './interview-state.js';

export const READY_TO_GENERATE_MESSAGE =
  'We have enough detail to write your four bullets. Press Generate 4 bullets below when you are ready.';

export const ONE_JOB_INTERVIEW_RULE =
  'This interview is only about this one role. Use only this role and this conversation history. Never reuse messages, answers, or turn counts from any other job. Give this role the same thorough interview depth as a single-job session. Never shorten, rush, skip discovery, or wrap up early because other jobs may remain. If the history is empty, start a brand new interview for this role.';

// Emergency ceiling only. A broken session must never loop forever.
export const INTERVIEW_USER_TURN_CAP = 15;

const NO_MORE_DETAILS =
  /\b(?:no more details?|nothing more to add|that(?:'s| is) all i have|i have no more|just generate|generate now|generate (?:the |my )?bullets)\b/i;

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

export function userHasNoMoreDetails(history) {
  return NO_MORE_DETAILS.test(lastUserMessage(history));
}

export function shouldCloseInterview(history) {
  return userTurnCount(history) >= INTERVIEW_USER_TURN_CAP || userHasNoMoreDetails(history);
}

export function readyInterviewTurn(history, slots) {
  const message = userHasNoMoreDetails(history)
    ? 'Got it. We will use what you already shared. Press Generate 4 bullets below when you are ready.'
    : READY_TO_GENERATE_MESSAGE;
  return {
    message,
    questions: [],
    readyToGenerate: true,
    slots: Array.isArray(slots) ? slots : [],
  };
}

export function closedInterviewTurn(history, slots) {
  return readyInterviewTurn(history, slots);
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

export function questionsRepeat(previous, next) {
  const left = normalizeQuestion(previous);
  const right = normalizeQuestion(next);
  return Boolean(left) && left === right;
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

function uniqueQuestions(questions, history) {
  const asked = askedInterviewQuestions(history);
  return realInterviewQuestions(questions).filter(
    (question) => !asked.some((previous) => questionsRepeat(previous, question)),
  );
}

function collectedQuestions(result, turn) {
  const fromTurn = realInterviewQuestions(turn?.questions);
  if (fromTurn.length) return fromTurn;
  return realInterviewQuestions(questionsFromLooseMessage(result?.message || turn?.message));
}

export function interviewTurnNeedsRetry(result, history, options = {}) {
  if (shouldCloseInterview(history)) return false;
  if (pastedTurnOneNeedsRetry(result, { discovery: options.discovery, history })) return true;
  const turn = normalizeInterviewTurn(result);
  if (turn.readyToGenerate) return false;
  return uniqueQuestions(collectedQuestions(result, turn), history).length === 0;
}

function askingInterviewTurn(message, questions, slots) {
  const lead = interviewLead(message, questions) || String(message || '').trim();
  return {
    message: lead,
    questions,
    readyToGenerate: false,
    slots,
  };
}

export function finalizeInterviewTurn(result, history, options = {}) {
  const slots = normalizeInterviewSlots(result?.slots || options.slots, options.role);
  if (shouldCloseInterview(history)) return closedInterviewTurn(history, slots);

  const turn = normalizeInterviewTurn(result);
  let questions = uniqueQuestions(collectedQuestions(result, turn), history);

  if (!history.length && !options.discovery) {
    questions = questions.filter((question) => !GENERIC_RESPONSIBILITIES.test(question));
    if (!questions.some((question) => /mattered most|measured most closely/i.test(question))) {
      questions = [MATTERED_MOST_QUESTION, ...questions].slice(0, 3);
    }
  }

  if (questions.length) {
    return askingInterviewTurn(turn.message, questions.slice(0, 3), slots);
  }

  if (turn.readyToGenerate && (slotsReadyToGenerate(slots) || userHasNoMoreDetails(history))) {
    return readyInterviewTurn(history, slots);
  }

  if (turn.readyToGenerate && userTurnCount(history) > 0 && slotsReadyToGenerate(slots)) {
    return readyInterviewTurn(history, slots);
  }

  return {
    message: turn.message,
    questions: [],
    readyToGenerate: false,
    slots,
    needsRetry: true,
  };
}

export function buildInterviewUserPayload({ role, history, discovery, slots, turnRules }) {
  const rules = [ONE_JOB_INTERVIEW_RULE, String(turnRules || '').trim()].filter(Boolean).join(' ');
  const currentSlots = normalizeInterviewSlots(slots, role);
  let instruction;
  if (!history.length) {
    instruction = discovery
      ? `This role was started from scratch and has no existing resume bullets. Ask 1-3 discovery questions that fit this Job Position Title. Include: "${MATTERED_MOST_QUESTION}" Then uncover distinct accomplishments, volume with a time period, and Big 3 context. Never ask a hospitality or other non-sales role what they sold. Never number the questions. ${rules}`
      : `Start the interview for this role. Read role.originalBullets. Never ask "What were your core day-to-day responsibilities?" Ask "${MATTERED_MOST_QUESTION}" and ask targeted questions about specific pasted bullets that lack numbers, timeframes, or Big 3 significance. Never number the questions. ${rules}`;
  } else if (discovery) {
    instruction = `Continue from-scratch discovery only for facts still missing. Uncover 4 distinct accomplishments with timeframes and Big 3 context. Never re-ask an answered question. Never number the questions. ${rules}`;
  } else {
    instruction = `Continue the pasted-bullets interview. Audit remaining weak originalBullets that still lack numbers, timeframes, or Big 3 context. Never re-ask an answered question. Never number the questions. ${rules}`;
  }
  return {
    role,
    roleId: role?.id || '',
    history,
    transcript: formatInterviewTranscript(history),
    startedFromScratch: Boolean(discovery),
    discovery: Boolean(discovery),
    independentInterview: history.length === 0,
    userTurns: userTurnCount(history),
    originalBullets: Array.isArray(role?.originalBullets) ? role.originalBullets : [],
    slots: currentSlots.length ? currentSlots : seedInterviewSlots(role),
    instruction,
  };
}
