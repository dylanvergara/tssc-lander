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

export function preservesMeasurementUnits(original, rewritten) {
  const source = String(original || '').toLowerCase();
  const next = String(rewritten || '').toLowerCase();
  if (/\bhours?\b/.test(source) && /\bappointments?\b/.test(source)) {
    if (!/\bhours?\b|\bhrs\b/.test(next)) return false;
    if (/\bservice appts?\b/.test(next) && !/\bhours?\b|\bhrs\b/.test(next)) return false;
  }
  return true;
}
