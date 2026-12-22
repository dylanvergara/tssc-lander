import { collectedInterviewText } from './big3.js';
import { stripInterviewQuestionNumbering } from './interview-turn.js';

export const INTERVIEW_BUCKETS = [
  'team_ranking',
  'quota_or_kpi_attainment',
  'industry_or_store_benchmark',
  'volume_and_cadence',
  'conversion_or_close_rate',
  'deal_size_or_revenue',
  'retention_referrals_reviews',
  'coaching_or_leadership',
];

const BIG3_BUCKETS = new Set([
  'team_ranking',
  'quota_or_kpi_attainment',
  'industry_or_store_benchmark',
]);

const SUBSTANCE_BUCKETS = [
  'volume_and_cadence',
  'conversion_or_close_rate',
  'deal_size_or_revenue',
  'retention_referrals_reviews',
  'coaching_or_leadership',
  'industry_or_store_benchmark',
];

const ANSWER_PATTERNS = {
  team_ranking:
    /#\s*\d+|\btop\s+\d+\s*%|\btop\s+(?:rep|performer|seller|producer|closer)\b|\b(?:ranked|ranking)\b|\b(?:first|1st|second|2nd|third|3rd)\s+(?:on|of|among|amongst)\b|\b(?:best|highest)[- ](?:ranked|performing)\b|\bamong(?:st)?\s+(?:the\s+)?(?:team|reps|peers)\b/i,
  quota_or_kpi_attainment:
    /\bquota\b|\bkpi\b|\battainment\b|\b\d+(?:\.\d+)?%\s+of\s+(?:quota|target|goal|kpi)\b|\b(?:beat|hit|exceed(?:ed|ing)?|missed|above|over|under)\s+(?:my\s+)?(?:quota|target|goal|kpi)\b/i,
  industry_or_store_benchmark:
    /\bindustry\b|\bstore average\b|\bcompany average\b|\bteam average\b|\b2x\b|\bhighest[- ]volume\b|\bcompared (?:with|to) (?:the )?(?:industry|store|company|market)\b|\btypical (?:rep|night|store|result)\b/i,
  volume_and_cadence:
    /\b\d+\+?\s*(?:dials?|calls?|emails?|meetings?|sets?|appointments?|demos?|doors?|knocks?|inspections?|estimates?|jobs?|deals?)\b|\b(?:daily|weekly|monthly|per day|per week|per month|\/day|\/wk|\/mo)\b/i,
  conversion_or_close_rate:
    /\bclose rate\b|\bconversion(?: rate)?\b|\bshow rate\b|\bwin rate\b|\bset rate\b|\b\d+(?:\.\d+)?%\s+(?:close|conversion|show|win)\b|\bclosed\s+\d+(?:\.\d+)?%/i,
  deal_size_or_revenue:
    /\b(?:average|avg)\s+(?:deal|ticket|sale|job|contract)\b|\bdeal size\b|\b(?:revenue|arr|acv)\b|\$\s*\d|\b\d+(?:\.\d+)?\s*[kKmM]\b|\bmonthly (?:sales|revenue|production)\b/i,
  retention_referrals_reviews:
    /\breferral|\breviews?\b|\bretention\b|\bpull[- ]through\b|\brepeat (?:customer|client|business)\b|\bchurn\b|\brenew/i,
  coaching_or_leadership:
    /\bcoach(?:ed|ing)?\b|\btrain(?:ed|ing)?\b|\bmentor(?:ed|ing)?\b|\bonboard(?:ed|ing)?\b|\bled (?:a |the )?(?:team|reps|pod)\b|\bprocess(?:es)?\b|\bstreamlin(?:e|ed|ing)\b|\b(?:implement(?:ed|ing)?|improv(?:e|ed|ing)|chang(?:e|ed|ing))\b.{0,60}\b(?:process|workflow|pipeline)\b|\bno appts?\b|\bno appointments?\b/i,
};

const QUESTION_PATTERNS = {
  team_ranking:
    /\brank(?:ed|ing)?\b|\bamong(?:st)? (?:the )?(?:team|reps|peers)\b|\bcompared with (?:the )?(?:rest of the )?(?:team|reps|peers)\b|\bwhere did you (?:stand|finish|place)\b|\btop (?:rep|performer|seller)\b|\bpeer comparison\b|\bhow did (?:you|your performance) (?:stack|compare).{0,40}\bteam\b|\bperformance amongst the team\b|\bperformance among the team\b/i,
  quota_or_kpi_attainment:
    /\bquota\b|\bkpi\b|\battainment\b|\bversus (?:quota|target|goal)\b|\bvs\.? (?:quota|target|goal)\b|\bhow did you do (?:versus|against|vs)\b|\bwhat (?:quota|target|kpi|goal) did you\b|\bpercent of (?:quota|target)\b|\bkpi attainment\b/i,
  industry_or_store_benchmark:
    /\bindustry\b|\bstore average\b|\bcompany average\b|\btypical (?:industry|store|rep|result)\b|\bcompared with (?:the )?(?:industry|store|company|market)\b/i,
  volume_and_cadence:
    /\b(?:volume|how many|how much).{0,40}\b(?:dials?|calls?|emails?|meetings?|sets?|appointments?|demos?|doors?|knocks?|inspections?|deals?|jobs?)\b|\b(?:daily|weekly|monthly|per day|per week|per month)\b|\bcadence\b/i,
  conversion_or_close_rate:
    /\bclose rate\b|\bconversion(?: rate)?\b|\bshow rate\b|\bwin rate\b|\bset rate\b|\bwhat percent.{0,30}\b(?:close|convert|show)\b/i,
  deal_size_or_revenue:
    /\b(?:average|avg) (?:deal|ticket|sale|job|contract)\b|\bdeal size\b|\brevenue\b|\bhow much.{0,20}\b(?:close|sell|produce|earn)\b|\bmonthly (?:sales|revenue|production)\b/i,
  retention_referrals_reviews:
    /\breferral|\breviews?\b|\bretention\b|\bpull[- ]through\b|\brepeat\b|\brenew/i,
  coaching_or_leadership:
    /\bcoach|\btrain|\bmentor|\bonboard|\bleadership\b|\bprocess\b|\bteam you (?:led|managed)\b/i,
};

const UNCOVERED_QUESTIONS = {
  volume_and_cadence:
    'What volume did you handle, such as appointments, inspections, or deals, and was that daily, weekly, or monthly?',
  conversion_or_close_rate:
    'What was your close rate or conversion rate, and over what time period?',
  deal_size_or_revenue:
    'What was your average deal size or monthly revenue, and over what time period?',
  retention_referrals_reviews:
    'Did customers refer others, leave reviews, or stay on, and how did that compare with the team?',
  coaching_or_leadership:
    'Did you train, coach, or improve a process, and what changed because of it?',
  industry_or_store_benchmark:
    'How did that result compare with a typical industry, store, or company benchmark?',
};

const UNKNOWN_REPLY =
  /\b(?:don'?t know|do not know|not sure|no idea|n\/a|unsure|can'?t remember|cannot remember)\b/i;

const ESTIMATE_ASK =
  /\b(?:best honest estimate|honest estimate or range|rough range|roughly what)\b/i;

function bucketsForText(text, patterns) {
  const value = String(text || '');
  return INTERVIEW_BUCKETS.filter((bucket) => patterns[bucket].test(value));
}

function questionsFromTurn(turn) {
  if (Array.isArray(turn?.questions) && turn.questions.length) {
    return turn.questions.map((item) => String(item || '').trim()).filter(Boolean);
  }
  return String(turn?.content || '')
    .split(/\n+/)
    .map((line) => stripInterviewQuestionNumbering(line))
    .filter((line) => line.endsWith('?'));
}

export function answeredInterviewBuckets(role, history) {
  const text = collectedInterviewText(role, history);
  const answered = new Set(bucketsForText(text, ANSWER_PATTERNS));
  if (/\btop rep of \d+\b/i.test(text)) answered.add('team_ranking');
  if (/\b\d+\s+of\s+\d+\b/.test(text) && /\b(?:reps?|team|rank)/i.test(text)) answered.add('team_ranking');
  if (/\b\d+(?:\.\d+)?%\s+of\s+(?:quota|target|goal)\b/i.test(text)) answered.add('quota_or_kpi_attainment');
  return answered;
}

export function questionInterviewBuckets(question) {
  return bucketsForText(question, QUESTION_PATTERNS);
}

export function questionReasksAnsweredBucket(question, role, history) {
  const answered = answeredInterviewBuckets(role, history);
  if (!answered.size) return false;
  return questionInterviewBuckets(question).some((bucket) => answered.has(bucket));
}

export function dropAnsweredBucketQuestions(questions, role, history) {
  return (Array.isArray(questions) ? questions : []).filter(
    (question) => !questionReasksAnsweredBucket(question, role, history),
  );
}

function estimateState(history) {
  const turns = Array.isArray(history) ? history : [];
  const nudged = new Set();
  let pendingBuckets = [];
  let lastAskedBuckets = [];
  for (const turn of turns) {
    if (turn?.role === 'assistant') {
      lastAskedBuckets = [...new Set(questionsFromTurn(turn).flatMap((question) => questionInterviewBuckets(question)))];
      if (ESTIMATE_ASK.test(String(turn.content || '')) && pendingBuckets.length) {
        for (const bucket of pendingBuckets) nudged.add(bucket);
        pendingBuckets = [];
      }
    } else if (turn?.role === 'user' && UNKNOWN_REPLY.test(String(turn.content || ''))) {
      pendingBuckets = lastAskedBuckets.length ? lastAskedBuckets : ['metric'];
    }
  }
  return { pendingBuckets, nudged, lastAskedBuckets };
}

export function pendingEstimateNudge(role, history) {
  const turns = Array.isArray(history) ? history : [];
  const last = [...turns].reverse().find((turn) => turn?.role === 'user');
  if (!last || !UNKNOWN_REPLY.test(String(last.content || ''))) return [];
  const { pendingBuckets, nudged } = estimateState(history);
  const open = pendingBuckets.filter((bucket) => !nudged.has(bucket));
  if (!open.length) return [];
  const target = open[0];
  const label =
    target === 'team_ranking'
      ? 'that ranking'
      : target === 'quota_or_kpi_attainment'
        ? 'that quota or KPI'
        : target === 'conversion_or_close_rate'
          ? 'that close or conversion rate'
          : target === 'deal_size_or_revenue'
            ? 'that deal size or revenue'
            : 'that number';
  return [`Roughly what would your best honest estimate or range be for ${label}?`];
}

export function uncoveredSubstanceQuestions(role, history) {
  const answered = answeredInterviewBuckets(role, history);
  const questions = [];
  for (const bucket of SUBSTANCE_BUCKETS) {
    if (answered.has(bucket)) continue;
    if (role?.roleType !== 'sales' && (bucket === 'conversion_or_close_rate' || bucket === 'deal_size_or_revenue')) {
      continue;
    }
    questions.push(UNCOVERED_QUESTIONS[bucket]);
  }
  return questions;
}

export function hasEnoughBulletMaterial(role, history) {
  const answered = answeredInterviewBuckets(role, history);
  const big3 = [...answered].filter((bucket) => BIG3_BUCKETS.has(bucket));
  if (role?.roleType === 'sales') {
    return big3.length >= 1 && answered.size >= 4;
  }
  return answered.size >= 3 || big3.length >= 1;
}

export function interviewCoverageSummary(role, history) {
  const answered = [...answeredInterviewBuckets(role, history)];
  const unanswered = INTERVIEW_BUCKETS.filter((bucket) => !answered.includes(bucket));
  return { answered, unanswered };
}
