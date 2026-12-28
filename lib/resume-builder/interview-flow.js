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
  USER_DONE_MESSAGE,
  bareCountClarificationQuestion,
  canCloseFromUserDoneSignal,
  coverDiscoverySlots,
  discoveryExtraRoundQuestions,
  discoveryHasSolidCoverage,
  discoveryMetricAccomplishments,
  discoveryReadyFromCoverage,
  interviewHasEstimateGaps,
  isFillerCatchAllQuestion,
  lastUserMessage as lastUserMessageFromState,
  normalizeInterviewSlots,
  userSignaledDone,
  pastedTurnOneNeedsRetry,
  peerStandingQuestions,
  remainingEstimateGaps,
  seedInterviewSlots,
  slotsReadyToGenerate,
  userFactTurnCount,
} from './interview-state.js';

export const READY_TO_GENERATE_MESSAGE =
  'We have enough detail to write your four bullets. Press Generate 4 bullets below when you are ready.';

export const ONE_JOB_INTERVIEW_RULE =
  'This interview is only about this one role. Use only this role and this conversation history. Never reuse messages, answers, or turn counts from any other job. Give this role the same thorough interview depth as a single-job session. Never shorten, rush, skip discovery, or wrap up early because other jobs may remain. If the history is empty, start a brand new interview for this role.';

// Emergency ceiling only. A broken session must never loop forever.
export const INTERVIEW_USER_TURN_CAP = 8;

export const FALLBACK_CATCH_ALL_QUESTION =
  'What measurable result from this role is still missing a number or comparison?';

export const ROLE_REASONING_RULE =
  'First silently reason about the job title, the company name and likely industry or business model, and the actual work typically performed in that role. Then expand those ideas inside the questions with concrete, realistic examples the user can confirm or estimate. For a Site Manager at a construction or commercial contractor, ask about safety, OSHA incidents, crew and subcontractor headcount, schedules, budgets, change orders, and inspections. For a Server, ask about covers, check average, peak dinner sections, tip percent, upsells, and training new hires. For a Warehouse Associate, ask about pick and pack rate, accuracy, safety streak, dock throughput, and equipment certifications. For an Exit Planning Site Lead, ask about site readiness, stakeholder handoffs, timelines, and retention or transition results. Never wait for the user to over-explain. Keep each turn to 2 or 3 sharp questions with a short lead-in, no numbering, and no repeated questions.';

const PRESS_GENERATE_LANGUAGE = /press generate|generate 4 bullets/i;

const CATCH_ALL_QUESTION =
  /what measurable result from this role is still missing|which result from this role still needs a number/i;

const NATURAL_ASK_LEAD = 'A few concrete details will make these bullets stronger.';

const QUESTION_STOPWORDS = new Set([
  'a', 'an', 'the', 'did', 'do', 'does', 'you', 'your', 'what', 'how', 'was', 'were',
  'in', 'this', 'that', 'to', 'of', 'for', 'and', 'or', 'with', 'on', 'at', 'from',
  'is', 'are', 'be', 'been', 'about', 'any', 'please', 'could', 'would', 'should',
  'many', 'much', 'typical', 'typically', 'average', 'usually', 'roughly',
]);

const QUESTION_TOPIC_GROUPS = [
  { id: 'crew', pattern: /\b(?:crews?|headcounts?|subcontractors?|crew size)\b/i },
  { id: 'inspection', pattern: /\b(?:inspections?|first[- ]pass|punch[- ]lists?)\b/i },
  { id: 'budget', pattern: /\b(?:budgets?|variance|costs?|change[- ]orders?)\b/i },
  { id: 'schedule', pattern: /\b(?:schedules?|milestones?|ahead of schedule|on schedule)\b/i },
  {
    id: 'project',
    pattern:
      /\b(?:project (?:count|value|size)|(?:how many|number of|typical) (?:projects|jobs|sites)|(?:projects?|jobs?) (?:did you|you) (?:manage|run|complete|oversee))\b/i,
  },
  { id: 'safety', pattern: /\b(?:zero[- ]incidents?|osha|safety|incidents?)\b/i },
  { id: 'certification', pattern: /\b(?:certifications?|equipment)\b/i },
  {
    id: 'peers',
    pattern:
      /\b(?:same position|other people held|rank amongst|perform or rank|how many other people)\b/i,
  },
  {
    id: 'rank',
    pattern:
      /\b(?:where did you (?:rank|place|stand)|how did you (?:rank|place|stand)|top percentage|one of the better)\b/i,
  },
];

const VAGUE_CLAIM_PATTERN =
  /\b(?:one of the better|better servers?|better sections?|top percentile|high[- ]volume|one of the best|among the best|really good|pretty good)\b/i;

const GENERIC_KEY_TERMS = new Set([
  'site', 'sites', 'role', 'job', 'jobs', 'work', 'result', 'results', 'detail', 'details',
  'member', 'members', 'size', 'number', 'time', 'period', 'week', 'month', 'year',
]);

export function userTurnCount(history) {
  return (Array.isArray(history) ? history : []).filter((turn) => turn?.role === 'user').length;
}

export function lastUserMessage(history) {
  return lastUserMessageFromState(history);
}

export function userHasNoMoreDetails(history, options = {}) {
  return canCloseFromUserDoneSignal(history, options);
}

export function shouldCloseInterview(history, options = {}) {
  return userTurnCount(history) >= INTERVIEW_USER_TURN_CAP || userHasNoMoreDetails(history, options);
}

export function shouldShortCircuitDiscoveryExtraRound(history, options = {}) {
  return Boolean(options.discovery) && userFactTurnCount(history) === 2 && discoveryExtraRoundQuestions(history, options.role).length > 0;
}

function withBareCountClarification(questions, history, role, limit = 3) {
  const clarify = bareCountClarificationQuestion(history, role);
  const next = Array.isArray(questions) ? [...questions] : [];
  if (!clarify) return next.slice(0, limit);
  if (next.some((question) => /was that tables, guests, or covers|what were you counting/i.test(question))) {
    return next.slice(0, limit);
  }
  return [clarify, ...next].slice(0, limit);
}

function pendingBareCountTurn(history, slots, role) {
  if (userSignaledDone(lastUserMessage(history))) return null;
  const clarify = withBareCountClarification([], history, role, 2);
  if (!clarify.length) return null;
  return askingInterviewTurn(
    'One unit check will keep the later bullets faithful to what you counted.',
    clarify,
    slots,
  );
}

export function readyInterviewTurn(history, slots, options = {}) {
  const message = userHasNoMoreDetails(history, options) ? USER_DONE_MESSAGE : READY_TO_GENERATE_MESSAGE;
  return {
    message,
    questions: [],
    readyToGenerate: true,
    slots: Array.isArray(slots) ? slots : [],
  };
}

export function closedInterviewTurn(history, slots, options = {}) {
  return readyInterviewTurn(history, slots, options);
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

function stemQuestionToken(token) {
  const value = String(token || '');
  if (value.endsWith('ies') && value.length > 4) return `${value.slice(0, -3)}y`;
  if (value.endsWith('s') && !value.endsWith('ss') && value.length > 3) return value.slice(0, -1);
  return value;
}

function questionTokens(text) {
  return normalizeQuestion(text)
    .split(' ')
    .map(stemQuestionToken)
    .filter((token) => token && !QUESTION_STOPWORDS.has(token));
}

export function questionTopics(text) {
  const value = String(text || '');
  return QUESTION_TOPIC_GROUPS.filter((group) => group.pattern.test(value)).map((group) => group.id);
}

function distinctiveKeyTerms(text) {
  return questionTokens(text).filter((token) => token.length >= 4 && !GENERIC_KEY_TERMS.has(token));
}

function keyTermOverlap(previous, next) {
  const left = new Set(distinctiveKeyTerms(previous));
  const right = distinctiveKeyTerms(next);
  if (!left.size || !right.length) return 0;
  return right.filter((token) => left.has(token)).length;
}

export function questionsShareTopic(previous, next) {
  const left = questionTopics(previous);
  const right = new Set(questionTopics(next));
  if (left.some((topic) => right.has(topic))) return true;
  return keyTermOverlap(previous, next) >= 2;
}

export function questionsRepeat(previous, next) {
  const left = normalizeQuestion(previous);
  const right = normalizeQuestion(next);
  if (!left || !right) return false;
  if (left === right) return true;
  if (left.length >= 24 && right.length >= 24 && (left.includes(right) || right.includes(left))) return true;
  if (questionsShareTopic(previous, next)) return true;
  const leftTokens = questionTokens(previous);
  const rightTokens = questionTokens(next);
  if (!leftTokens.length || !rightTokens.length) return false;
  const rightSet = new Set(rightTokens);
  const overlap = leftTokens.filter((token) => rightSet.has(token)).length;
  const union = new Set([...leftTokens, ...rightTokens]).size;
  const jaccard = union ? overlap / union : 0;
  if (jaccard >= 0.72) return true;
  const leftNums = leftTokens.filter((token) => /\d/.test(token));
  const rightNums = new Set(rightTokens.filter((token) => /\d/.test(token)));
  if (leftNums.length && leftNums.every((token) => rightNums.has(token)) && jaccard >= 0.55) return true;
  return false;
}

export function askedInterviewQuestions(history) {
  const asked = [];
  for (const turn of Array.isArray(history) ? history : []) {
    if (turn?.role !== 'assistant') continue;
    const fromContent = questionsFromLooseMessage(turn.content);
    const fromField = Array.isArray(turn.questions)
      ? turn.questions.map((item) => stripInterviewQuestionNumbering(item)).filter(Boolean)
      : [];
    asked.push(...fromContent, ...fromField);
    const lines = String(turn.content || '')
      .split(/\n+/)
      .map((line) => stripInterviewQuestionNumbering(line))
      .filter((line) => line.endsWith('?'));
    asked.push(...lines);
  }
  return asked;
}

function userTurnTexts(history) {
  return (Array.isArray(history) ? history : [])
    .filter((turn) => turn?.role === 'user')
    .map((turn) => String(turn.content || ''));
}

function lastAssistantTurn(history) {
  const turns = Array.isArray(history) ? history : [];
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    if (turns[index]?.role === 'assistant') return turns[index];
  }
  return null;
}

function questionsFromAssistantTurn(turn) {
  if (!turn) return [];
  const fromContent = questionsFromLooseMessage(turn.content);
  const fromField = Array.isArray(turn.questions)
    ? turn.questions.map((item) => stripInterviewQuestionNumbering(item)).filter(Boolean)
    : [];
  return [...fromContent, ...fromField];
}

function topicAskCount(history, topic) {
  let count = 0;
  for (const turn of Array.isArray(history) ? history : []) {
    if (turn?.role !== 'assistant') continue;
    const asked = questionsFromAssistantTurn(turn);
    const blob = `${turn.content || ''} ${asked.join(' ')}`;
    if (questionTopics(blob).includes(topic) || asked.some((question) => questionTopics(question).includes(topic))) {
      count += 1;
    }
  }
  return count;
}

function lastUserIntroducedVagueClaim(history) {
  const replies = userTurnTexts(history);
  if (!replies.length) return false;
  const last = replies[replies.length - 1];
  if (!VAGUE_CLAIM_PATTERN.test(last)) return false;
  return !replies.slice(0, -1).some((text) => VAGUE_CLAIM_PATTERN.test(text));
}

function askedOnImmediatelyPrecedingTurn(history, question) {
  return questionsFromAssistantTurn(lastAssistantTurn(history)).some((previous) =>
    questionsRepeat(previous, question),
  );
}

function allowRepeatForNewVagueClaim(question, history) {
  if (!lastUserIntroducedVagueClaim(history)) return false;
  if (askedOnImmediatelyPrecedingTurn(history, question)) return false;
  const topics = questionTopics(question);
  if (!topics.length) return false;
  if (!topics.some((topic) => topic === 'rank' || topic === 'peers')) return false;
  return topics.every((topic) => topicAskCount(history, topic) < 3);
}

function uniqueQuestions(questions, history, { dropFiller = false } = {}) {
  const asked = askedInterviewQuestions(history);
  return realInterviewQuestions(questions).filter((question) => {
    if (dropFiller && isFillerCatchAllQuestion(question)) return false;
    if (askedOnImmediatelyPrecedingTurn(history, question)) return false;
    const topics = questionTopics(question);
    if (topics.some((topic) => topicAskCount(history, topic) >= 3)) return false;
    const repeated = asked.some((previous) => questionsRepeat(previous, question));
    if (!repeated) return true;
    return allowRepeatForNewVagueClaim(question, history);
  });
}

function collectedQuestions(result, turn) {
  const fromTurn = realInterviewQuestions(turn?.questions);
  if (fromTurn.length) return fromTurn;
  return realInterviewQuestions(questionsFromLooseMessage(result?.message || turn?.message));
}

function resolvedSlots(result, history, options = {}) {
  const slots = normalizeInterviewSlots(result?.slots || options.slots, options.role);
  if (options.discovery) return coverDiscoverySlots(slots, history, options.role);
  return slots;
}

function roleHasSolidCoverage(history, slots, discovery, role) {
  if (interviewHasEstimateGaps(history, role)) return false;
  if (slotsReadyToGenerate(slots)) return true;
  if (discovery && discoveryHasSolidCoverage(history, slots, role)) return true;
  return false;
}

function roleReadyFromCoverage(history, slots, discovery, role) {
  if (interviewHasEstimateGaps(history, role)) return false;
  if (slotsReadyToGenerate(slots)) return true;
  if (discovery && discoveryReadyFromCoverage(history, slots, role)) return true;
  return false;
}

export function messageTellsUserToGenerate(message) {
  return PRESS_GENERATE_LANGUAGE.test(String(message || ''));
}

export function isCatchAllQuestion(question) {
  return CATCH_ALL_QUESTION.test(String(question || ''));
}

export function catchAllAlreadyAsked(history) {
  return askedInterviewQuestions(history).some((question) => isCatchAllQuestion(question));
}

function safeAskingLead(message, questions) {
  const lead = interviewLead(message, questions) || String(message || '').trim();
  if (!lead || messageTellsUserToGenerate(lead)) return NATURAL_ASK_LEAD;
  return lead;
}

export function interviewSafetyClose(history, slots, questions = [], role, options = {}) {
  const facts = userFactTurnCount(history);
  const users = userTurnCount(history);
  const extraRoundOpen =
    Boolean(options.discovery) &&
    userFactTurnCount(history) === 2 &&
    discoveryExtraRoundQuestions(history, role).length > 0;
  if (catchAllAlreadyAsked(history) && users >= 1 && !extraRoundOpen) return true;
  if (users >= 6 && (!Array.isArray(questions) || questions.length === 0)) return true;
  if (
    slotsReadyToGenerate(slots) &&
    facts >= 4 &&
    !interviewHasEstimateGaps(history, role)
  ) {
    return true;
  }
  return false;
}

function peerStandingAskTurn(history, slots) {
  const questions = uniqueQuestions(peerStandingQuestions(), history);
  if (!questions.length) return null;
  return askingInterviewTurn(
    'One comparison will show how you stood amongst others in the same role.',
    questions,
    slots,
  );
}

function discoveryExtraRoundTurn(history, slots, role) {
  const questions = discoveryExtraRoundQuestions(history, role);
  if (!questions.length) return null;
  const peerAsk = questions.some((question) => /how many other people|rank amongst them|perform or rank/i.test(question));
  const tenureAsk = questions.some((question) => /how long were you in this role/i.test(question));
  const trainingAsk = questions.some((question) => /train or mentor/i.test(question));
  let lead = 'A few concrete details will make these bullets stronger.';
  if (peerAsk && tenureAsk && trainingAsk) {
    lead = 'A couple of details will show how you stood amongst others and how long you did this work.';
  } else if (peerAsk && tenureAsk) {
    lead = 'A couple of details will show how you stood amongst others and how long you did this work.';
  } else if (peerAsk && trainingAsk) {
    lead = 'A couple of details will show how you stood amongst others and whether you trained new hires.';
  } else if (peerAsk) {
    lead = 'One comparison will show how you stood amongst others in the same role.';
  } else if (tenureAsk && trainingAsk) {
    lead = 'Tenure and training details will make these bullets stronger.';
  } else if (tenureAsk) {
    lead = 'How long you were in this role will make these bullets stronger.';
  } else if (trainingAsk) {
    lead = 'Whether you trained or mentored new hires will make these bullets stronger.';
  }
  return askingInterviewTurn(lead, questions, slots);
}

export function interviewTurnNeedsRetry(result, history, options = {}) {
  if (shouldCloseInterview(history, options)) return false;
  if (interviewSafetyClose(history, resolvedSlots(result, history, options), [], options.role, options)) return false;
  if (pastedTurnOneNeedsRetry(result, { discovery: options.discovery, history })) return true;
  const turn = normalizeInterviewTurn(result);
  if (turn.readyToGenerate) return false;
  const slots = resolvedSlots(result, history, options);
  const dropFiller = Boolean(options.discovery) && discoveryHasSolidCoverage(history, slots, options.role);
  if (uniqueQuestions(collectedQuestions(result, turn), history, { dropFiller }).length === 0) {
    if (options.discovery && discoveryExtraRoundQuestions(history, options.role).length) {
      return false;
    }
    if (bareCountClarificationQuestion(history, options.role)) {
      return false;
    }
    if (
      roleHasSolidCoverage(history, slots, options.discovery, options.role) ||
      roleReadyFromCoverage(history, slots, options.discovery, options.role)
    ) {
      return false;
    }
    if (userFactTurnCount(history) >= 2 && !interviewHasEstimateGaps(history, options.role)) {
      return false;
    }
    return true;
  }
  return false;
}

function askingInterviewTurn(message, questions, slots) {
  return {
    message: safeAskingLead(message, questions),
    questions,
    readyToGenerate: false,
    slots,
  };
}

function guardInterviewTurn(turn) {
  if (!turn || turn.readyToGenerate) return turn;
  if (!messageTellsUserToGenerate(turn.message)) return turn;
  return {
    ...turn,
    message: NATURAL_ASK_LEAD,
  };
}

export function finalizeInterviewTurn(result, history, options = {}) {
  const slots = resolvedSlots(result, history, options);
  if (shouldCloseInterview(history, options)) return closedInterviewTurn(history, slots);

  const turn = normalizeInterviewTurn(result);
  const dropFiller = Boolean(options.discovery) && discoveryHasSolidCoverage(history, slots, options.role);
  let questions = uniqueQuestions(collectedQuestions(result, turn), history, { dropFiller });
  questions = questions.filter((question) => !isCatchAllQuestion(question) || !catchAllAlreadyAsked(history));

  if (options.discovery) {
    const extraTurn = discoveryExtraRoundTurn(history, slots, options.role);
    if (extraTurn) return guardInterviewTurn(extraTurn);
  }

  questions = withBareCountClarification(questions, history, options.role, 3);

  if (interviewSafetyClose(history, slots, questions, options.role, options)) {
    const clarifyTurn = pendingBareCountTurn(history, slots, options.role);
    if (clarifyTurn) return guardInterviewTurn(clarifyTurn);
    return closedInterviewTurn(history, slots);
  }

  if (
    options.discovery &&
    discoveryReadyFromCoverage(history, slots, options.role) &&
    userFactTurnCount(history) >= 2 &&
    !interviewHasEstimateGaps(history, options.role)
  ) {
    const clarifyTurn = pendingBareCountTurn(history, slots, options.role);
    if (clarifyTurn) return guardInterviewTurn(clarifyTurn);
    return readyInterviewTurn(history, slots);
  }

  if (!history.length && !options.discovery) {
    questions = questions.filter((question) => !GENERIC_RESPONSIBILITIES.test(question));
    if (!questions.some((question) => /mattered most|measured most closely/i.test(question))) {
      questions = [MATTERED_MOST_QUESTION, ...questions].slice(0, 3);
    }
  }

  if (questions.length) {
    return guardInterviewTurn(askingInterviewTurn(turn.message, questions.slice(0, 3), slots));
  }

  const clarifyTurn = pendingBareCountTurn(history, slots, options.role);
  if (clarifyTurn) return guardInterviewTurn(clarifyTurn);

  if (turn.readyToGenerate && userHasNoMoreDetails(history)) {
    return readyInterviewTurn(history, slots);
  }

  if (interviewHasEstimateGaps(history, options.role)) {
    if (remainingEstimateGaps(history, options.role).includes('peers')) {
      const peerTurn = peerStandingAskTurn(history, slots);
      if (peerTurn) return guardInterviewTurn(peerTurn);
    }
    if (catchAllAlreadyAsked(history) || userTurnCount(history) >= 6) {
      return closedInterviewTurn(history, slots);
    }
    if (userFactTurnCount(history) >= 2 && collectedQuestions(result, turn).length > 0) {
      return closedInterviewTurn(history, slots);
    }
    return guardInterviewTurn({
      message: turn.message,
      questions: [],
      readyToGenerate: false,
      slots,
      needsRetry: true,
    });
  }

  if (options.discovery) {
    const extraTurn = discoveryExtraRoundTurn(history, slots, options.role);
    if (extraTurn) return guardInterviewTurn(extraTurn);
  }

  if (userFactTurnCount(history) >= 2) {
    return closedInterviewTurn(history, slots);
  }

  if (turn.readyToGenerate && slotsReadyToGenerate(slots)) {
    return readyInterviewTurn(history, slots);
  }

  if (turn.readyToGenerate && userTurnCount(history) > 0 && slotsReadyToGenerate(slots)) {
    return readyInterviewTurn(history, slots);
  }

  if (
    (turn.readyToGenerate || collectedQuestions(result, turn).length > 0) &&
    roleHasSolidCoverage(history, slots, options.discovery, options.role) &&
    userFactTurnCount(history) >= 2
  ) {
    return readyInterviewTurn(history, slots);
  }

  if (roleReadyFromCoverage(history, slots, options.discovery, options.role) && userFactTurnCount(history) >= 2) {
    return readyInterviewTurn(history, slots);
  }

  if (catchAllAlreadyAsked(history) || userTurnCount(history) >= 6) {
    return closedInterviewTurn(history, slots);
  }

  return guardInterviewTurn({
    message: turn.message,
    questions: [],
    readyToGenerate: false,
    slots,
    needsRetry: true,
  });
}

export function fallbackInterviewTurn(turn, history, options = {}) {
  const slots = Array.isArray(turn?.slots) ? turn.slots : [];
  if (shouldCloseInterview(history, options)) {
    return closedInterviewTurn(history, slots);
  }
  if (options.discovery) {
    const extraTurn = discoveryExtraRoundTurn(history, slots, options.role);
    if (extraTurn) return guardInterviewTurn(extraTurn);
  }
  const clarifyTurn = pendingBareCountTurn(history, slots, options.role);
  if (clarifyTurn) return guardInterviewTurn(clarifyTurn);
  if (interviewSafetyClose(history, slots, [], options.role, options)) {
    return closedInterviewTurn(history, slots);
  }
  if (
    (discoveryHasSolidCoverage(history, slots, options.role) &&
      !interviewHasEstimateGaps(history, options.role) &&
      options.discovery) ||
    (slotsReadyToGenerate(slots) && !interviewHasEstimateGaps(history, options.role))
  ) {
    return closedInterviewTurn(history, slots);
  }
  if (remainingEstimateGaps(history, options.role).includes('peers')) {
    const peerTurn = peerStandingAskTurn(history, slots);
    if (peerTurn) return guardInterviewTurn(peerTurn);
  }
  if (userFactTurnCount(history) >= 2 && !interviewHasEstimateGaps(history, options.role)) {
    return closedInterviewTurn(history, slots);
  }
  if (catchAllAlreadyAsked(history) || userTurnCount(history) >= 6) {
    return closedInterviewTurn(history, slots);
  }
  return guardInterviewTurn(
    askingInterviewTurn(
      'I still need a few concrete facts for this role.',
      [FALLBACK_CATCH_ALL_QUESTION],
      slots,
    ),
  );
}

export function buildInterviewUserPayload({ role, history, discovery, slots, turnRules }) {
  const rules = [ONE_JOB_INTERVIEW_RULE, String(turnRules || '').trim()].filter(Boolean).join(' ');
  const currentSlots = discovery
    ? coverDiscoverySlots(normalizeInterviewSlots(slots, role), history, role)
    : normalizeInterviewSlots(slots, role);
  const askedQuestions = askedInterviewQuestions(history);
  const coveredAccomplishments = discovery ? discoveryMetricAccomplishments(history, role) : [];
  const reasoning = `${ROLE_REASONING_RULE} Role title: ${role?.title || 'unknown'}. Company: ${role?.company || 'unknown'}. Role type: ${role?.roleType || 'unknown'}.`;
  let instruction;
  if (!history.length) {
    instruction = discovery
      ? `This role was started from scratch and has no existing resume bullets. ${reasoning} Ask 1-3 discovery questions that fit this Job Position Title. Include: "${MATTERED_MOST_QUESTION}" Then uncover distinct accomplishments, volume with a time period, and Big 3 context. Almost always ask roughly how many other people held the same position and how the user performed or ranked amongst them, unless they already stated both, said it was a solo role, or said they cannot estimate it. Never ask a hospitality or other non-sales role what they sold. Never number the questions. ${rules}`
      : `Start the interview for this role. ${reasoning} Read role.originalBullets. Never ask "What were your core day-to-day responsibilities?" Ask "${MATTERED_MOST_QUESTION}" and ask targeted questions about specific pasted bullets that lack numbers, timeframes, or Big 3 significance. Almost always ask roughly how many other people held the same position and how the user performed or ranked amongst them, unless they already stated both, said it was a solo role, or said they cannot estimate it. Never number the questions. ${rules}`;
  } else if (discovery) {
    instruction = `Continue from-scratch discovery only for facts still missing. ${reasoning} Uncover 4 distinct accomplishments with timeframes and Big 3 context. Track covered accomplishments in slots and coveredAccomplishments. NEVER repeat any question already asked in history or askedQuestions, including rephrased repeats of the same topic such as crew or headcount, inspections, budget, schedule, project count, safety, or certifications. If the user skipped a question or answered a different one, do not re-ask that skipped topic on the next turn. NEVER ask a vague filler catch-all like "What else should we capture..." once 3-4 distinct accomplishments with metrics or benchmarks are already in history. Almost always ask roughly how many other people held the same position and how the user performed or ranked amongst them, unless they already stated both, said it was a solo role, said they cannot estimate it, or that peer question was already asked. After 2 factual user turns, if peer headcount or exact standing is still unanswered, the user just made a vague claim such as "one of the better servers", and that peer or rank topic was not asked on the immediately preceding turn, ask it once more. Cap peer or rank asks at 2 total in discovery when still unanswered. After 2 factual user turns, if the user has not mentioned tenure or duration, or has not said whether they trained or mentored new hires, ask that once instead of wrapping up. Push back ONCE for estimates on vague rankings, unbenchmarked volume or revenue, and newly revealed achievements. NEVER re-ask something the user already said they cannot measure or already estimated. If a follow-up estimate question was already asked and the user replied, accept that reply even if it has no benchmark keywords. If no new unanswered topics remain after at least 3 factual user turns, set readyToGenerate true with an empty questions array. After 2 factual user turns, do not set readyToGenerate true while peer headcount or exact standing, or tenure or training, is still unanswered and unexcused. Mark readyToGenerate true only after 4 distinct accomplishments have enough benchmarked detail, peer count and standing are covered or excused, the user says they have nothing else to add, or the user says they have no further estimates. Never tell the user to press Generate unless readyToGenerate is true. Never number the questions. ${rules}`;
  } else {
    instruction = `Continue the pasted-bullets interview. ${reasoning} Audit remaining weak originalBullets that still lack numbers, timeframes, or Big 3 context. Almost always ask roughly how many other people held the same position and how the user performed or ranked amongst them, unless they already stated both, said it was a solo role, said they cannot estimate it, or that peer question was already asked. Push back ONCE for estimates on vague rankings, unbenchmarked volume or revenue, and newly revealed achievements. NEVER re-ask something the user already said they cannot measure or already estimated. If a follow-up estimate question was already asked and the user replied, accept that reply even if it has no benchmark keywords. Never re-ask an answered question. NEVER repeat any question already asked in history or askedQuestions, including rephrased repeats of the same topic such as crew or headcount, inspections, budget, schedule, project count, safety, or certifications. If the user skipped a question or answered a different one, do not re-ask that skipped topic. If no new unanswered topics remain after at least 2 factual user turns, set readyToGenerate true with an empty questions array. Never tell the user to press Generate unless readyToGenerate is true. Never number the questions. ${rules}`;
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
    askedQuestions,
    coveredAccomplishments,
    instruction,
  };
}
