const TIME_CADENCE =
  /\b(?:daily|weekly|monthly|annually|yearly|per day|per week|per month|per year|\/day|\/wk|\/mo|\/yr|a day|a week|a month|each day|each week|each month|each shift|per shift)\b/i;

const VOLUME_WITHOUT_CADENCE =
  /\b\d+\+?\s*(?:hours?|hrs?|calls?|emails?|meetings?|deals?|reviews?|dials?|sets?|appointments?)\b/i;

const RANK_CONTEXT =
  /#\s*\d+|\btop\s+\d+\s*%|\btop\s+(?:rep|performer|seller|producer|closer)\b|\b\d+\s+of\s+\d+|\brank(?:ed|ing)?\b|\b\d+(?:\.\d+)?%\s+of\b|\bshare of\b/i;

const QUOTA_CONTEXT =
  /\bquota\b|\btarget\b|\bkpi\b|\bexpected\b|\b\d+(?:\.\d+)?%\s+of\s+(?:quota|target|goal)\b|\bexceed(?:ed|ing)?\b|\battainment\b|\b(?:beat|hit)\s+(?:my\s+)?(?:quota|target|goal)\b/i;

const INDUSTRY_CONTEXT =
  /\bindustry\b|\baverage\b|\bnorm(?:s)?\b|\b2x\b|\bhighest[- ]volume\b|\bcompared (?:with|to)\b/i;

const UNMEASURED_ACTIVITY =
  /\b(?:coached|coaching|trained|training|managed|led|helped|supported|mentored)\b/i;

const UNKNOWN_COMPARISON =
  /\b(?:don'?t know|do not know|not sure|no idea|no quota|no target|no ranking|n\/a)\b/i;

const ESTIMATE_PROMPT =
  /\b(?:best honest estimate|honest estimate or range|rough range|roughly what)\b/i;

const NO_WAY_TO_ESTIMATE =
  /\b(?:no way to estimate|cannot estimate|can't estimate|can not estimate|impossible to estimate|no estimate)\b/i;

const HOSPITALITY_TITLE =
  /\b(?:host|hostess|server|bartender|waiter|waitress|barista|restaurant|busser)\b/i;

export function collectedInterviewText(role, history) {
  const turns = Array.isArray(history) ? history : [];
  return [
    role?.title,
    role?.company,
    role?.context,
    ...((role?.originalBullets || []).map((item) => String(item || ''))),
    ...turns.filter((turn) => turn?.role === 'user').map((turn) => String(turn?.content || '')),
  ]
    .filter(Boolean)
    .join('\n');
}

export function hasTimeCadence(text) {
  return TIME_CADENCE.test(String(text || ''));
}

export function hasAmbiguousTimePeriod(text) {
  const value = String(text || '');
  return VOLUME_WITHOUT_CADENCE.test(value) && !hasTimeCadence(value);
}

export function hasRankContext(text) {
  return RANK_CONTEXT.test(String(text || ''));
}

export function hasQuotaContext(text) {
  return QUOTA_CONTEXT.test(String(text || ''));
}

export function hasIndustryContext(text) {
  return INDUSTRY_CONTEXT.test(String(text || ''));
}

export function hasBig3Context(text) {
  return hasRankContext(text) || hasQuotaContext(text) || hasIndustryContext(text);
}

export function hasUnmeasuredActivity(text) {
  const value = String(text || '');
  if (!UNMEASURED_ACTIVITY.test(value)) return false;
  return !/\d/.test(value);
}

export function userDoesNotKnowComparison(history) {
  const turns = Array.isArray(history) ? history : [];
  return turns.some((turn) => turn?.role === 'user' && UNKNOWN_COMPARISON.test(String(turn.content || '')));
}

export function estimateFollowUpState(history) {
  const turns = Array.isArray(history) ? history : [];
  let sawUnknown = false;
  let askedEstimateAfterUnknown = false;
  let refusedEstimate = false;
  for (const turn of turns) {
    const text = String(turn?.content || '');
    if (turn?.role === 'user') {
      if (UNKNOWN_COMPARISON.test(text) || /\b(?:don'?t know|not sure|no idea)\b/i.test(text)) {
        sawUnknown = true;
      }
      if (sawUnknown && NO_WAY_TO_ESTIMATE.test(text)) refusedEstimate = true;
    } else if (turn?.role === 'assistant' && sawUnknown && ESTIMATE_PROMPT.test(text)) {
      askedEstimateAfterUnknown = true;
    }
  }
  return { sawUnknown, askedEstimateAfterUnknown, refusedEstimate };
}

export function shouldAskForEstimate(history) {
  const state = estimateFollowUpState(history);
  return state.sawUnknown && !state.askedEstimateAfterUnknown && !state.refusedEstimate;
}

export function canSkipMissingBenchmark(history) {
  const state = estimateFollowUpState(history);
  return state.refusedEstimate || (state.sawUnknown && state.askedEstimateAfterUnknown);
}

export function isHospitalityRole(role) {
  const haystack = `${role?.title || ''} ${role?.company || ''} ${role?.context || ''} ${(role?.originalBullets || []).join(' ')}`;
  return HOSPITALITY_TITLE.test(haystack);
}

export function comparativeTokens(text) {
  const value = String(text || '');
  const tokens = [
    ...(value.match(/\b\d+(?:\.\d+)?%?\s+of\s+\d+/gi) || []),
    ...(value.match(/\b\d+(?:\.\d+)?%/g) || []),
    ...(value.match(/#\s*\d+\s+of\s+\d+/gi) || []),
    ...(value.match(/\btop\s+\d+\s*%/gi) || []),
    ...(value.match(/\b\d+(?:\.\d+)?%\s+of\s+quota\b/gi) || []),
  ];
  return [...new Set(tokens.map((item) => item.replace(/\s+/g, ' ').trim().toLowerCase()))];
}

export function preservesComparativeContext(original, rewritten) {
  const needed = comparativeTokens(original);
  if (!needed.length) return true;
  const next = String(rewritten || '').toLowerCase();
  return needed.every((token) => {
    if (next.includes(token)) return true;
    const numbers = token.match(/\d+(?:\.\d+)?/g) || [];
    return numbers.length > 0 && numbers.every((number) => next.includes(number));
  });
}

function askedText(history) {
  return (Array.isArray(history) ? history : [])
    .filter((turn) => turn?.role === 'assistant')
    .map((turn) => String(turn.content || ''))
    .join('\n');
}

function alreadyAsked(history, pattern) {
  return pattern.test(askedText(history));
}

export const MATTERED_MOST_QUESTION =
  'What mattered most or was measured most closely in this role?';

export function missingInterviewGaps(role, history) {
  const text = collectedInterviewText(role, history);
  const questions = [];

  if (
    !alreadyAsked(history, /mattered most|measured most closely/i) &&
    !(Array.isArray(history) ? history : []).some((turn) => turn?.role === 'user')
  ) {
    questions.push(MATTERED_MOST_QUESTION);
  }

  if (hasAmbiguousTimePeriod(text) && !alreadyAsked(history, /per day|per week|per month|daily|weekly|monthly|time period/i)) {
    questions.push('Was that volume or those hours per day, per week, or per month, and what did it compare to?');
  }

  if (hasUnmeasuredActivity(text) && !alreadyAsked(history, /how many reps|what metric|compared to target|compared with the team/i)) {
    questions.push('How many people did that involve, what metric moved, and how did that compare with the target or the team?');
  }

  if (!hasBig3Context(text) && shouldAskForEstimate(history) && !alreadyAsked(history, ESTIMATE_PROMPT)) {
    questions.push('Roughly what would your best honest estimate or range be for that ranking, target, or comparison?');
  } else if (!hasBig3Context(text) && !canSkipMissingBenchmark(history)) {
    if (isHospitalityRole(role)) {
      if (!alreadyAsked(history, /other hosts|restaurant target|typical night|team or company total/i)) {
        questions.push('How did that result compare with other hosts, the restaurant target, or a typical night?');
      }
    } else if (role?.roleType === 'sales') {
      if (!hasRankContext(text) && !alreadyAsked(history, /rank|among(?:st)? the team|top rep/i)) {
        questions.push('Where did you rank on the team, and over what time period?');
      }
      if (!hasQuotaContext(text) && !alreadyAsked(history, /quota|kpi|target|attainment/i)) {
        questions.push('What quota or KPI did you hit, and by how much?');
      }
      if (!questions.length && !hasIndustryContext(text) && !alreadyAsked(history, /industry|store average|typical industry/i)) {
        questions.push('How did that compare with a typical industry result?');
      }
    } else if (!alreadyAsked(history, /teammates|expected target|typical result|compared with/i)) {
      questions.push('How did that result compare with teammates, the expected target, or a typical result in that role?');
    }
  }

  return questions.slice(0, 2);
}

export function roleAwareFallbackQuestions(role, discovery) {
  if (isHospitalityRole(role)) {
    return [
      MATTERED_MOST_QUESTION,
      'What were your core day-to-day responsibilities in this role?',
      'How many guests did you typically seat or serve on a busy shift, and was that per shift, day, or week?',
      'How did that volume, wait time, or those reviews compare with other hosts, the restaurant target, or a typical night?',
      'What measurable result improved because of your work, and compared with what?',
    ];
  }

  if (role?.roleType === 'sales') {
    return [
      MATTERED_MOST_QUESTION,
      'Where did you rank on the team, and over what time period?',
      'What quota or KPI did you hit, and by how much?',
      'What was your typical volume, such as dials, sets, meetings, or deals, and was that daily, weekly, or monthly?',
      'How did your results compare with the team, company, or industry?',
    ];
  }

  if (discovery || role?.startedFromScratch || !(role?.originalBullets || []).length) {
    return [
      MATTERED_MOST_QUESTION,
      'What were your core day-to-day responsibilities in this role?',
      'What volume of work did you handle, and was that daily, weekly, or monthly?',
      'What measurable win, time saved, or money saved can you share?',
      'How did that result compare with teammates, the expected target, or a typical result in that role?',
    ];
  }

  return [
    MATTERED_MOST_QUESTION,
    'What volume of work did you handle, and was that daily, weekly, or monthly?',
    'How did your results compare with teammates, the expected target, or a typical result in that role?',
    'What unique value or measurable win came from this role?',
    'Did you earn a promotion, award, or other recognition?',
  ];
}
