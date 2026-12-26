const METRIC_STATUSES = new Set(['missing', 'estimated', 'known', 'weak', 'unavailable']);
const BIG3_STATUSES = new Set(['missing', 'known', 'unavailable']);

export const MATTERED_MOST_QUESTION = 'What mattered most or was measured most closely in this role?';

export const GENERIC_RESPONSIBILITIES =
  /what were your (?:core |main )?day-to-day responsibilities/i;

export const USER_DONE_MESSAGE = 'Press Generate 4 bullets below when you are ready.';

const FRUSTRATION_PHRASE =
  /\b(?:as i (?:just )?told you|i (?:just |already )?told you|like i (?:just )?said|i already (?:said|answered)|you already asked)\b/i;

const USER_DONE_SIGNAL =
  /\b(?:that(?:'s| is) everything|that(?:'s| is) all(?: i have)?|that(?:'s| is) about it|that(?:'s| is) it|i think that(?:'s| is) it|nothing else(?: really| to add)?|nothing else(?: i can| to| that i can)? (?:add|share|think of|remember|give)|nothing more to add|no more details?|i have no more|we(?:'re| are) good|good to go|wrap(?: it)? up|ready to generate|just generate|generate now|generate (?:the |my )?bullets|let'?s generate|skip to bullets|done answering|all i have)\b/i;

const USER_DONE_READY = /^(?:i(?:'m| am) )?ready(?: now)?[.!]?$/i;

const FILLER_CATCH_ALL =
  /what else should we capture|anything else (?:we should|to) (?:capture|add|know|share)|what else (?:should|can|could) we (?:capture|know|add|cover)|any other (?:details?|results?|accomplishments?) (?:to|we should)/i;

const METRIC_TOKEN = /\d/;

function clipSlotText(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400);
}

export function emptySlot(sourceBullet = '') {
  return {
    sourceBullet: clipSlotText(sourceBullet),
    metricStatus: 'missing',
    big3Status: 'missing',
    covered: false,
  };
}

export function seedInterviewSlots(role) {
  const bullets = (Array.isArray(role?.originalBullets) ? role.originalBullets : [])
    .map((item) => clipSlotText(item))
    .filter(Boolean)
    .slice(0, 4);
  const slots = bullets.map((bullet) => emptySlot(bullet));
  while (slots.length < 4) slots.push(emptySlot(''));
  return slots;
}

export function normalizeInterviewSlots(slots, role) {
  const seeded = seedInterviewSlots(role);
  const incoming = Array.isArray(slots) ? slots : [];
  return seeded.map((fallback, index) => {
    const item = incoming[index] && typeof incoming[index] === 'object' ? incoming[index] : {};
    const metricStatus = METRIC_STATUSES.has(item.metricStatus) ? item.metricStatus : fallback.metricStatus;
    const big3Status = BIG3_STATUSES.has(item.big3Status) ? item.big3Status : fallback.big3Status;
    return {
      sourceBullet: clipSlotText(item.sourceBullet || fallback.sourceBullet),
      metricStatus,
      big3Status,
      covered: Boolean(item.covered),
    };
  });
}

export function slotsReadyToGenerate(slots) {
  const list = Array.isArray(slots) ? slots : [];
  if (list.length < 4) return false;
  return list.every((slot) => {
    if (!slot?.covered) return false;
    if (slot.metricStatus === 'missing') return false;
    if (slot.big3Status === 'missing') return false;
    return true;
  });
}

export function pastedTurnOneNeedsRetry(result, { discovery, history } = {}) {
  if (discovery) return false;
  if (Array.isArray(history) && history.length) return false;
  const questions = Array.isArray(result?.questions) ? result.questions : [];
  const blob = `${result?.message || ''} ${questions.join(' ')}`;
  if (GENERIC_RESPONSIBILITIES.test(blob)) return true;
  if (!/mattered most|measured most closely/i.test(blob)) return true;
  return questions.length < 1 && !result?.readyToGenerate;
}

export function interviewMode(discovery) {
  return discovery ? 'scratch' : 'pasted';
}

export function lastUserMessage(history) {
  const turns = Array.isArray(history) ? history : [];
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    if (turns[index]?.role === 'user') return String(turns[index].content || '');
  }
  return '';
}

export function isFrustrationPhrase(text) {
  return FRUSTRATION_PHRASE.test(String(text || ''));
}

export function userSignaledDone(text) {
  const value = String(text || '').trim();
  if (!value) return false;
  if (USER_DONE_READY.test(value)) return true;
  if (isFrustrationPhrase(value) && !USER_DONE_SIGNAL.test(value)) return false;
  return USER_DONE_SIGNAL.test(value);
}

function userTurns(history) {
  return (Array.isArray(history) ? history : []).filter((turn) => turn?.role === 'user');
}

function isFactTurn(text) {
  const value = String(text || '').trim();
  if (!value) return false;
  if (isFrustrationPhrase(value) && value.length < 40) return false;
  if (userSignaledDone(value) && value.split(/\s+/).length <= 12 && !METRIC_TOKEN.test(value)) return false;
  return value.length >= 2;
}

export function userFactTurnCount(history) {
  return userTurns(history).filter((turn) => isFactTurn(turn.content)).length;
}

function lastMessageMixesFactsAndDone(text) {
  const value = String(text || '').trim();
  if (!userSignaledDone(value)) return false;
  const stripped = value
    .replace(USER_DONE_SIGNAL, ' ')
    .replace(/[^\w\s$#%+.-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped) return false;
  if (METRIC_TOKEN.test(stripped)) return true;
  return stripped.split(' ').filter(Boolean).length >= 3;
}

export function canCloseFromUserDoneSignal(history, { discovery } = {}) {
  const last = lastUserMessage(history);
  if (!userSignaledDone(last)) return false;
  if (isFrustrationPhrase(last) && !USER_DONE_SIGNAL.test(last)) return false;
  const users = userTurns(history).length;
  if (users < 1) return false;
  if (!discovery && users >= 1) return true;
  if (userHistoryCannotMeasure(history) && users >= 1) return true;
  if (lastMessageMixesFactsAndDone(last)) return true;
  const priorFacts = userTurns(history)
    .slice(0, -1)
    .filter((turn) => isFactTurn(turn.content)).length;
  const factsIncludingLast = userFactTurnCount(history);
  return priorFacts >= 2 || factsIncludingLast >= 2;
}

function splitFactChunks(text) {
  return String(text || '')
    .split(/\n+|(?<=[.!?])\s+/)
    .map((item) => item.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function normalizeFactKey(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9%$#+\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wordCount(text) {
  return String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

export function userSaidCannotMeasure(text) {
  return CANNOT_MEASURE.test(String(text || ''));
}

export function userHistoryCannotMeasure(history) {
  return CANNOT_MEASURE.test(userHistoryText(history));
}

function allowQualitativeCoverage(history, role) {
  if (role?.roleType === 'non-sales') return true;
  return userHistoryCannotMeasure(history);
}

function isBareShortReply(chunk) {
  const words = wordCount(chunk);
  if (words <= 2) return true;
  if (/^(?:yes|no|ok|okay|sure|maybe|idk|n\/a|none|nope|yeah|yep)[.!]?$/i.test(String(chunk || '').trim())) {
    return true;
  }
  return false;
}

function isSubstantiveQualitativeChunk(chunk) {
  const value = String(chunk || '').trim();
  if (!value || isBareShortReply(value)) return false;
  if (userSignaledDone(value) && wordCount(value) <= 12) return false;
  if (userSaidCannotMeasure(value) && wordCount(value) <= 12) return false;
  return wordCount(value) >= 4 && value.length >= 18;
}

export function discoveryMetricAccomplishments(history, role) {
  const seen = new Set();
  const accomplishments = [];
  const qualitative = allowQualitativeCoverage(history, role);
  for (const turn of userTurns(history)) {
    if (!isFactTurn(turn.content) && !METRIC_TOKEN.test(String(turn.content || ''))) continue;
    for (const chunk of splitFactChunks(turn.content)) {
      const hasMetric = METRIC_TOKEN.test(chunk);
      if (!hasMetric && !(qualitative && isSubstantiveQualitativeChunk(chunk))) continue;
      if (userSignaledDone(chunk) && chunk.split(/\s+/).length <= 8) continue;
      const key = normalizeFactKey(chunk);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      accomplishments.push(chunk.slice(0, 400));
    }
  }
  return accomplishments;
}

export function discoveryAccomplishmentCount(history, slots, role) {
  const fromHistory = discoveryMetricAccomplishments(history, role).length;
  const fromSlots = (Array.isArray(slots) ? slots : []).filter((slot) => {
    const text = clipSlotText(slot?.sourceBullet);
    return Boolean(text) && (slot?.covered || METRIC_TOKEN.test(text) || slot?.metricStatus === 'known' || slot?.metricStatus === 'estimated' || slot?.metricStatus === 'unavailable' || slot?.metricStatus === 'weak');
  }).length;
  return Math.max(fromHistory, fromSlots);
}

export function discoveryHasSolidCoverage(history, slots, role) {
  return discoveryAccomplishmentCount(history, slots, role) >= 3;
}

export function discoveryReadyFromCoverage(history, slots, role) {
  if (slotsReadyToGenerate(slots) && discoveryAccomplishmentCount(history, slots, role) >= 4) return true;
  return discoveryMetricAccomplishments(history, role).length >= 4;
}

function hasBig3Language(text) {
  return /#\s*\d+|\btop\b|\brank|\bquota\b|\baverage|\bvs\.?\b|\bversus\b|\bindustry\b|\bnorm|\bteam\b|\bof\s+\d+/i.test(
    String(text || ''),
  );
}

export function coverDiscoverySlots(slots, history, role) {
  const next = normalizeInterviewSlots(slots, role);
  const accomplishments = discoveryMetricAccomplishments(history, role);
  const qualitative = allowQualitativeCoverage(history, role);
  let accomplishmentIndex = 0;
  return next.map((slot) => {
    let sourceBullet = slot.sourceBullet;
    if (!sourceBullet && accomplishmentIndex < accomplishments.length) {
      sourceBullet = clipSlotText(accomplishments[accomplishmentIndex]);
    }
    if (sourceBullet) {
      const matched = accomplishments.find((item) => normalizeFactKey(item) === normalizeFactKey(sourceBullet));
      if (matched) accomplishmentIndex = Math.max(accomplishmentIndex, accomplishments.indexOf(matched) + 1);
      else if (!slot.sourceBullet) accomplishmentIndex += 1;
    }
    const qualitativeBullet = Boolean(sourceBullet) && qualitative && !METRIC_TOKEN.test(sourceBullet);
    const metricStatus =
      slot.metricStatus !== 'missing'
        ? slot.metricStatus
        : METRIC_TOKEN.test(sourceBullet)
          ? 'known'
          : qualitativeBullet
            ? 'unavailable'
            : slot.metricStatus;
    const big3Status =
      slot.big3Status !== 'missing'
        ? slot.big3Status
        : hasBig3Language(sourceBullet)
          ? 'known'
          : qualitativeBullet
            ? 'unavailable'
            : slot.big3Status;
    const covered =
      Boolean(slot.covered) ||
      (Boolean(sourceBullet) && metricStatus !== 'missing' && (big3Status !== 'missing' || METRIC_TOKEN.test(sourceBullet) || qualitativeBullet));
    return {
      sourceBullet,
      metricStatus,
      big3Status: covered && big3Status === 'missing' ? 'known' : big3Status,
      covered,
    };
  });
}

export function isFillerCatchAllQuestion(question) {
  return FILLER_CATCH_ALL.test(String(question || ''));
}

export const PEER_COUNT_QUESTION = 'Roughly how many other people held the same position as you?';

export const PEER_STANDING_QUESTION = 'How did you perform or rank amongst them?';

const PEER_ROLE_WORDS =
  '(?:people|persons|folks|others|staff|reps?|servers?|hosts?|hostesses?|salespeople|teammates?|peers?|coworkers?|colleagues?|AEs?|SDRs?|BDRs?|CSMs?|closers?|setters?|agents?|associates?|employees?|bartenders?|managers?|technicians?|engineers?|leads?|nurses?|supervisors?|drivers?|advisors?|consultants?|analysts?|workers?|specialists?|coordinators?|directors?|foremen|foreman|cashiers?|baristas?|chefs?|cooks?|therapists?|teachers?|mechanics?|installers?|electricians?|plumbers?|carpenters?|waiters?|waitresses?)';

const PEER_COUNT_STATED = new RegExp(
  [
    '#\\s*\\d+\\s+(?:of|out of)\\s+\\d+',
    '\\btop\\s+\\d+\\s+(?:of|out of)\\s+\\d+\\b',
    '\\b(?:ranked|placed|#\\d+|top)\\s+(?:#?\\d+\\s+)?(?:of|out of)\\s+\\d+\\b',
    `\\btop\\s+(?:\\d+\\s*%|${PEER_ROLE_WORDS}|performer|seller|producer)\\b.{0,24}\\b(?:of|out of)\\s+\\d+`,
    '\\b(?:team|group|crew|floor) of\\s+\\d+',
    `\\b\\d+\\s+(?:other\\s+)?${PEER_ROLE_WORDS}\\b`,
    `\\b(?:there were|about|around|roughly)\\s+\\d+\\s+(?:of us|${PEER_ROLE_WORDS}|others)\\b`,
    `\\bout of\\s+\\d+(?:\\s+${PEER_ROLE_WORDS})?\\b`,
    '\\b\\d+\\s+of us\\b',
    `\\bof\\s+\\d+\\s+${PEER_ROLE_WORDS}\\b`,
  ].join('|'),
  'i',
);

const PEER_STANDING_STATED =
  /#\s*\d+|\brank(?:ed|ing)?\b|\btop\s+\d+\s*%|\btop\s+(?:\d+\s+)?(?:rep|performer|seller|producer|closer|server|host)\b|\b(?:first|second|third|1st|2nd|3rd)\b|\btop\s+\d+\b|\bamong(?:st)? (?:the )?(?:best|top)\b|\babove average\b|\bbelow average\b|\bmiddle of the pack\b|\btop percentile\b/i;

const SOLO_ROLE =
  /\b(?:solo(?: role)?|only person(?: in (?:that|this|the) (?:role|position))?|only one in (?:that|this|the) (?:role|position)|(?:i was|i am|i'm) the only|no (?:other )?(?:peers|teammates)|no people in (?:that|this|the) (?:role|position)|no one else (?:held|in|had)|nobody else|just me|only (?:rep|server|host|salesperson|AE|SDR|BDR))\b/i;

const PEER_COUNT_ASK =
  /\b(?:how many (?:other )?(?:people|reps|servers|hosts|salespeople|teammates|peers|coworkers|colleagues).{0,48}(?:same (?:position|role)|on (?:the|your) team|in (?:that|this|the) role)|(?:team|peer) size|how many (?:others|people) (?:held|were in|had) (?:the )?same|others (?:held|in) the same (?:position|role)|how many (?:other )?(?:people|reps|servers|hosts) (?:held|were on|were in)|how many other [a-z\s/-]{2,35} (?:were|held|worked|did|at|on|in)\b|same position as you)\b/i;

const PEER_STANDING_ASK =
  /\b(?:how did you (?:perform|rank|stand|compare).{0,40}(?:them|peers|team|others|amongst|among)|rank(?:ed|ing)? amongst|amongst them|among them|where did you (?:rank|place)|top percentage|how you (?:performed|ranked) amongst)\b/i;

function assistantHistoryText(history) {
  return (Array.isArray(history) ? history : [])
    .filter((turn) => turn?.role === 'assistant')
    .map((turn) => `${turn.content || ''} ${(Array.isArray(turn.questions) ? turn.questions : []).join(' ')}`)
    .join('\n');
}

function roleFactText(role) {
  const bullets = Array.isArray(role?.originalBullets) ? role.originalBullets.join('\n') : '';
  return `${role?.context || ''}\n${bullets}`.trim();
}

export function userSaidSoloRole(history, role) {
  return SOLO_ROLE.test(`${userHistoryText(history)}\n${roleFactText(role)}`);
}

export function peerStandingEstablished(history, role) {
  const text = `${userHistoryText(history)}\n${roleFactText(role)}`;
  return PEER_COUNT_STATED.test(text) && PEER_STANDING_STATED.test(text);
}

export function assistantAskedPeerStanding(history) {
  const text = assistantHistoryText(history);
  return PEER_COUNT_ASK.test(text) && PEER_STANDING_ASK.test(text);
}

export function peerStandingQuestions() {
  return [PEER_COUNT_QUESTION, PEER_STANDING_QUESTION];
}

export const TENURE_QUESTION = 'How long were you in this role?';

export const TRAINING_QUESTION = 'Did you train or mentor any new hires?';

export const TENURE_TRAINING_QUESTION =
  'How long were you in this role, and did you train or mentor any new hires?';

const TENURE_STATED =
  /\b(?:\d+\s*(?:\+|plus)?\s*(?:years?|months?|weeks?)|for\s+\d+\s*(?:years?|months?|weeks?)|(?:19|20)\d{2}\s*(?:-|to|through)\s*(?:(?:19|20)\d{2}|present|now)|tenure)\b/i;

const TRAINING_STATED =
  /\b(?:train(?:ed|ing|er)|mentor(?:ed|ing)?|new hires?|onboard(?:ed|ing)?)\b/i;

const TENURE_ASK =
  /\b(?:how long (?:were you|did you|have you)|how many (?:years|months|weeks)|tenure|when did you (?:start|begin|work))\b/i;

const TRAINING_ASK =
  /\b(?:did you train|train(?:ed|ing)? or mentor|mentor(?:ed|ing)? (?:any |new )?(?:hires?|servers?|people|staff)|whether you trained)\b/i;

function lastAssistantTurnFromHistory(history) {
  const turns = Array.isArray(history) ? history : [];
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    if (turns[index]?.role === 'assistant') return turns[index];
  }
  return null;
}

function assistantTurnAskedPeerOrRank(turn) {
  const text = assistantTurnText(turn);
  return PEER_COUNT_ASK.test(text) || PEER_STANDING_ASK.test(text) || RANK_ASK.test(text);
}

export function userMentionedTenure(history, role) {
  if (String(role?.dates || '').trim()) return true;
  return TENURE_STATED.test(userHistoryText(history));
}

export function userMentionedTraining(history) {
  return TRAINING_STATED.test(userHistoryText(history));
}

export function peerRankAskCount(history) {
  let count = 0;
  for (const turn of Array.isArray(history) ? history : []) {
    if (turn?.role !== 'assistant') continue;
    if (assistantTurnAskedPeerOrRank(turn)) count += 1;
  }
  return count;
}

export function lastAssistantAskedPeerOrRank(history) {
  return assistantTurnAskedPeerOrRank(lastAssistantTurnFromHistory(history));
}

export function lastAssistantAskedTenure(history) {
  return TENURE_ASK.test(assistantTurnText(lastAssistantTurnFromHistory(history)));
}

export function lastAssistantAskedTraining(history) {
  return TRAINING_ASK.test(assistantTurnText(lastAssistantTurnFromHistory(history)));
}

export function lastAssistantAskedTenureOrTraining(history) {
  return lastAssistantAskedTenure(history) || lastAssistantAskedTraining(history);
}

export function discoveryPeerRankStillOpen(history, role) {
  if (userSaidSoloRole(history, role)) return false;
  if (userCannotEstimateFurther(history)) return false;
  if (peerStandingEstablished(history, role)) return false;
  if (peerRankAskCount(history) >= 2) return false;
  if (lastAssistantAskedPeerOrRank(history)) return false;
  return true;
}

export function discoveryTenureStillOpen(history, role) {
  if (userCannotEstimateFurther(history)) return false;
  if (userMentionedTenure(history, role)) return false;
  if (lastAssistantAskedTenure(history)) return false;
  return true;
}

export function discoveryTrainingStillOpen(history) {
  if (userCannotEstimateFurther(history)) return false;
  if (userMentionedTraining(history)) return false;
  if (lastAssistantAskedTraining(history)) return false;
  return true;
}

export function discoveryTenureTrainingStillOpen(history, role) {
  return discoveryTenureStillOpen(history, role) || discoveryTrainingStillOpen(history);
}

function tenureTrainingExtraQuestion(history, role) {
  const tenureOpen = discoveryTenureStillOpen(history, role);
  const trainingOpen = discoveryTrainingStillOpen(history);
  if (tenureOpen && trainingOpen) return TENURE_TRAINING_QUESTION;
  if (tenureOpen) return TENURE_QUESTION;
  if (trainingOpen) return TRAINING_QUESTION;
  return '';
}

const COUNT_TOKEN = String.raw`\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?\+?`;
const CADENCE_TOKEN =
  String.raw`(?:per shift|a shift|each shift|per day|a day|each day|daily|per week|a week|each week|weekly|per hour|an hour|each hour|hourly|per night|a night|each night|nightly)`;
const UNIT_NOUN =
  String.raw`(?:tables?|guests?|covers?|customers?|clients?|orders?|calls?|tickets?|checks?|parties|seats?|items?|packages?|picks?|deliver(?:y|ies)|appointments?|leads?|deals?|invoices?|cases?|patients?|students?|rooms?|cars?|vehicles?|people)`;
const BARE_COUNT_PAIR = new RegExp(
  `(?:\\b(${COUNT_TOKEN})\\b(.{0,32}?)\\b(${CADENCE_TOKEN})\\b)|(?:\\b(${CADENCE_TOKEN})\\b(.{0,32}?)\\b(${COUNT_TOKEN})\\b)`,
  'gi',
);
const UNIT_NOUN_RE = new RegExp(`\\b${UNIT_NOUN}\\b`, 'i');
const COUNT_WITH_UNIT = new RegExp(
  `\\b(?:${COUNT_TOKEN})\\s+${UNIT_NOUN}\\b|\\b${UNIT_NOUN}\\s+(?:of\\s+)?(?:${COUNT_TOKEN})\\b`,
  'i',
);
const HOSPITALITY_ROLE =
  /\b(?:server|host|hostess|bartender|waiter|waitress|busser|barista|sommelier|food runner)\b/i;
const BARE_COUNT_CLARIFY_ASK =
  /\b(?:was that|were those|what were you counting|tables,\s*guests,\s*or covers|customers,\s*orders,\s*calls,\s*or tickets)\b/i;

function cadenceLabel(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function compactCount(value) {
  return String(value || '').replace(/\s+/g, '');
}

const AFTER_COUNT_FILLER =
  /^(?:per|a|an|each|daily|weekly|hourly|nightly|depending|about|around|roughly|or|and|on|in|during|for|to|of|the|plus)$/i;

function countHasAdjacentUnitNoun(text, count) {
  const value = String(text || '');
  const needle = String(count || '').replace(/-/g, '\\s*-\\s*');
  if (!needle) return false;
  const pattern = new RegExp(`\\b${needle}\\+?\\s+([A-Za-z][A-Za-z-]{2,})\\b`, 'i');
  const match = pattern.exec(value);
  if (!match) return UNIT_NOUN_RE.test(value) && COUNT_WITH_UNIT.test(value);
  return !AFTER_COUNT_FILLER.test(match[1]);
}

export function findBareCountMention(text) {
  const value = String(text || '');
  if (!value.trim()) return null;
  BARE_COUNT_PAIR.lastIndex = 0;
  let match = BARE_COUNT_PAIR.exec(value);
  while (match) {
    const count = compactCount(match[1] || match[6]);
    const cadence = cadenceLabel(match[3] || match[4]);
    const window = String(match[0] || '');
    const before = value.slice(Math.max(0, match.index - 2), match.index);
    if (
      count &&
      cadence &&
      !/\$/.test(`${before}${window}`) &&
      !UNIT_NOUN_RE.test(window) &&
      !countHasAdjacentUnitNoun(value, count)
    ) {
      return { count, cadence, window };
    }
    match = BARE_COUNT_PAIR.exec(value);
  }
  return null;
}

function roleAndUserFactText(history, role) {
  return `${roleFactText(role)}\n${userHistoryText(history)}`;
}

function confirmedUnitPresent(history, role) {
  const text = roleAndUserFactText(history, role);
  if (COUNT_WITH_UNIT.test(text)) return true;
  if (!assistantAskedBareCountClarification(history)) return false;
  return userTurns(history).some((turn, index) => {
    if (index === 0) return false;
    return UNIT_NOUN_RE.test(String(turn.content || '')) && !findBareCountMention(turn.content);
  });
}

function assistantAskedBareCountClarification(history) {
  return BARE_COUNT_CLARIFY_ASK.test(assistantHistoryText(history));
}

function hospitalityRole(role) {
  return HOSPITALITY_ROLE.test(`${role?.title || ''} ${role?.company || ''}`);
}

export function bareCountClarificationQuestion(history, role) {
  if (userSignaledDone(lastUserMessage(history))) return '';
  if (userCannotEstimateFurther(history)) return '';
  if (assistantAskedBareCountClarification(history)) return '';
  if (confirmedUnitPresent(history, role)) return '';
  let mention = null;
  for (const turn of userTurns(history)) {
    mention = findBareCountMention(turn.content) || mention;
  }
  if (!mention) return '';
  if (hospitalityRole(role)) {
    return `When you mentioned ${mention.count} ${mention.cadence}, was that tables, guests, or covers?`;
  }
  return `When you mentioned ${mention.count} ${mention.cadence}, what were you counting (for example, customers, orders, calls, or tickets)?`;
}

export function discoveryExtraRoundQuestions(history, role) {
  if (userFactTurnCount(history) !== 2) return [];
  if (userSignaledDone(lastUserMessage(history))) return [];
  const questions = [];
  const clarify = bareCountClarificationQuestion(history, role);
  const peerOpen = discoveryPeerRankStillOpen(history, role);
  const tenureTrainingQuestion = tenureTrainingExtraQuestion(history, role);
  if (clarify) questions.push(clarify);
  if (peerOpen && tenureTrainingQuestion && !clarify) {
    questions.push(
      'Roughly how many other people held the same position as you, and where did you rank amongst them?',
      tenureTrainingQuestion,
    );
  } else if (peerOpen && clarify) {
    questions.push(
      'Roughly how many other people held the same position as you, and where did you rank amongst them?',
    );
  } else if (peerOpen) {
    questions.push(...peerStandingQuestions());
  } else if (tenureTrainingQuestion) {
    questions.push(tenureTrainingQuestion);
  }
  return questions.slice(0, 2);
}

const CANNOT_MEASURE =
  /\b(?:don'?t know|do not know|can'?t estimate|cannot estimate|no idea|not sure|can'?t measure|cannot measure|nothing(?: that)?(?: i)? can measure|nothing measurable|can'?t think of (?:any )?numbers|cannot think of (?:any )?numbers|no numbers|don'?t have exact numbers|do not have exact numbers|hard to measure|no metrics|not tracked|no way to (?:know|measure|estimate)|unable to (?:estimate|measure)|i can'?t say)\b/i;

const BENCHMARK_ASK =
  /\b(?:average|team average|compared?|comparison|versus|vs\.?|benchmark|quota|industry(?: average| norms?)?|how did .{0,48}compare|what did (?:an |a )?(?:average|typical)|typical (?:server|rep|person|peer|night|shift))\b/i;

const RANK_ASK =
  /\b(?:where did you (?:rank|place|stand)|how did you (?:rank|place|stand)|what(?: was| is) your rank|rank(?:ed|ing)? (?:amongst|among|on the team|out of)|top\s+\d+\s*%|top percentage|how many (?:people|servers?|reps?|others).{0,48}(?:team|role|position)|out of how many|amongst them|among them)\b/i;

const ACHIEVEMENT_ASK =
  /\b(?:how many .{0,48}(?:train(?:ed|ing)?|people|hires|servers|reps)|how long .{0,48}(?:train(?:er|ing)?|lead|promot)|for how long|scope of (?:that|the|this)|roughly how many .{0,24}train)\b/i;

function assistantTurnText(turn) {
  return `${turn?.content || ''} ${(Array.isArray(turn?.questions) ? turn.questions : []).join(' ')}`;
}

function assistantAskedThenUserReplied(history, askPattern) {
  const turns = Array.isArray(history) ? history : [];
  let asked = false;
  for (const turn of turns) {
    if (turn?.role === 'assistant') {
      if (askPattern.test(assistantTurnText(turn))) asked = true;
      continue;
    }
    if (asked && turn?.role === 'user' && String(turn.content || '').trim()) return true;
  }
  return false;
}

const VAGUE_RANK =
  /\b(?:one of the better|better servers?|better sections?|top percentile|high[- ]volume|one of the best|among the best|really good|pretty good)\b/i;

const NUMERIC_RANK =
  /#\s*\d+|\btop\s+\d+\s*%|\btop\s+\d+\s*(?:-|to)\s*\d+\s+out of\s+\d+|\b\d+\s+of\s+\d+|\brank(?:ed|ing)?\s+#?\d+|\bout of\s+\d+/i;

const RAW_VOLUME =
  /\$\s*\d|\b\d[\d,]*(?:\.\d+)?\s*(?:-|to)\s*\$?\d|\bper shift\b|\bper night\b/i;

const BENCHMARK_LANGUAGE =
  /\b(?:average|typical|team average|compared|versus|vs\.?|other servers?|quota|target|industry|norm)\b/i;

const NEW_ACHIEVEMENT =
  /\b(?:train(?:ed|ing|er)|paid trainer|team lead|promoted|record(?:\s+company)?\s+tip|company[- ]record|set a record)\b/i;

const ACHIEVEMENT_SCOPE =
  /\b(?:\d+\s+(?:new\s+)?(?:servers?|hires?|people|trainees|reps)|trained\s+\d+|for\s+\d+\s+(?:months?|years?|weeks?)\s+(?:as|of)\s+(?:a\s+)?(?:trainer|lead)|company[- ]record|single-shift)\b/i;

function userHistoryText(history) {
  return (Array.isArray(history) ? history : [])
    .filter((turn) => turn?.role === 'user')
    .map((turn) => String(turn.content || ''))
    .join('\n');
}

function laterUserAnsweredEstimate(history, pattern, answered) {
  const turns = Array.isArray(history) ? history : [];
  let seenClaim = false;
  for (const turn of turns) {
    if (turn?.role !== 'user') continue;
    const text = String(turn.content || '');
    if (!seenClaim && pattern.test(text)) {
      seenClaim = true;
      continue;
    }
    if (seenClaim && (CANNOT_MEASURE.test(text) || answered(text))) return true;
  }
  return false;
}

export function userCannotEstimateFurther(history) {
  return CANNOT_MEASURE.test(lastUserMessage(history));
}

export function remainingEstimateGaps(history, role) {
  const userText = userHistoryText(history);
  if (!userText.trim()) return [];
  if (userSignaledDone(lastUserMessage(history)) || userCannotEstimateFurther(history)) return [];

  const gaps = [];
  if (
    RAW_VOLUME.test(userText) &&
    !BENCHMARK_LANGUAGE.test(userText) &&
    !laterUserAnsweredEstimate(history, RAW_VOLUME, (text) => BENCHMARK_LANGUAGE.test(text)) &&
    !assistantAskedThenUserReplied(history, BENCHMARK_ASK)
  ) {
    gaps.push('benchmark');
  }
  if (
    VAGUE_RANK.test(userText) &&
    !NUMERIC_RANK.test(userText) &&
    !laterUserAnsweredEstimate(history, VAGUE_RANK, (text) => NUMERIC_RANK.test(text) || /\b\d+\s+(?:servers?|people|reps|on the team)\b/i.test(text)) &&
    !assistantAskedThenUserReplied(history, RANK_ASK)
  ) {
    gaps.push('rank');
  }
  if (
    NEW_ACHIEVEMENT.test(userText) &&
    !ACHIEVEMENT_SCOPE.test(userText) &&
    !laterUserAnsweredEstimate(history, NEW_ACHIEVEMENT, (text) => ACHIEVEMENT_SCOPE.test(text)) &&
    !assistantAskedThenUserReplied(history, ACHIEVEMENT_ASK)
  ) {
    gaps.push('achievement');
  }
  if (
    !userSaidSoloRole(history, role) &&
    !peerStandingEstablished(history, role) &&
    !assistantAskedPeerStanding(history)
  ) {
    gaps.push('peers');
  }
  return gaps;
}

export function interviewHasEstimateGaps(history, role) {
  return remainingEstimateGaps(history, role).length > 0;
}
