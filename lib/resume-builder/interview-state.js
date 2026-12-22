const METRIC_STATUSES = new Set(['missing', 'estimated', 'known', 'weak', 'unavailable']);
const BIG3_STATUSES = new Set(['missing', 'known', 'unavailable']);

export const MATTERED_MOST_QUESTION = 'What mattered most or was measured most closely in this role?';

export const GENERIC_RESPONSIBILITIES =
  /what were your (?:core |main )?day-to-day responsibilities/i;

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
