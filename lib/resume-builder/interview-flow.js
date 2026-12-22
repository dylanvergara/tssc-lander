import { normalizeInterviewTurn, questionsFromMessage } from './interview-turn.js';

export const INTERVIEW_USER_TURN_CAP = 3;

const WRAP_UP_PATTERNS = [
  /\bi just told you\b/i,
  /\balready (told|answered|said|gave)\b/i,
  /\byou already asked\b/i,
  /\basked (that|this) already\b/i,
  /\bsame questions?\b/i,
  /\bstop (asking|repeating)\b/i,
  /\bwrap (this |it )?up\b/i,
  /\b(that'?s|that is) enough\b/i,
  /\bjust generate\b/i,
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

export function closedInterviewTurn(history) {
  const message = userWantsToFinish(history)
    ? 'Got it. We will use what you already shared and write the four bullets from that.'
    : 'We have enough honest detail to write the four bullets. Generate them when you are ready.';
  return {
    message,
    questions: [],
    readyToGenerate: true,
  };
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
      pending = questionsFromMessage(turn.content);
      if (!pending.length && Array.isArray(turn.questions)) {
        pending = turn.questions.map((item) => String(item || '').trim()).filter(Boolean);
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

export function finalizeInterviewTurn(result, history) {
  if (shouldCloseInterview(history)) return closedInterviewTurn(history);
  const turn = normalizeInterviewTurn(result);
  const questions = dropAnsweredQuestions(turn.questions, history);
  if (userTurnCount(history) > 0 && questions.length === 0) {
    return {
      message: turn.message || 'We have enough honest detail to write the four bullets. Generate them when you are ready.',
      questions: [],
      readyToGenerate: true,
    };
  }
  return {
    message: turn.message,
    questions,
    readyToGenerate: Boolean(turn.readyToGenerate),
  };
}

export function buildInterviewUserPayload({ role, history, discovery, turnRules }) {
  const rules = String(turnRules || '').trim();
  const historyRules =
    'Read the entire conversation history carefully, including the transcript. Map short answers such as "50" or "10 min" in order to the previous numbered questions. Never re-ask a question the user already answered or already gave an estimate for. Keep the interview tight, typically 2 or 3 user turns, and never drag it on. If the user already gave enough honest detail, set readyToGenerate true and return an empty questions array.';
  let instruction;
  if (!history.length) {
    instruction = discovery
      ? `This role was started from scratch and has no existing resume bullets. Ask 1-3 fundamental discovery questions first: core day-to-day responsibilities, what they sold/built/managed, volume or activity, quotas/KPIs/targets, measurable wins, time or money saved, and customer or team impact. Do not jump straight to ranking or quota decimals. ${rules}`
      : `Start the interview for this role. Ask 2-3 sharp questions. ${rules}`;
  } else if (discovery) {
    instruction = `This role was started from scratch or has no original bullets. Continue with fundamental discovery only if core facts are still missing: day-to-day responsibilities, what they sold/built/managed, volume or activity, quotas/KPIs/targets, measurable wins, time or money saved, customer or team impact. Ask 1-3 crisp questions only for facts that are still missing. After those fundamentals are covered, fill remaining metric gaps. ${historyRules} ${rules}`;
  } else {
    instruction = `Continue the interview only for metric gaps that are still unanswered. ${historyRules} ${rules}`;
  }
  return {
    role,
    history,
    transcript: formatInterviewTranscript(history),
    startedFromScratch: Boolean(discovery),
    userTurns: userTurnCount(history),
    instruction,
  };
}
