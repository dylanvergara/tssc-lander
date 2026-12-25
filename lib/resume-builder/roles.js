import { randomBytes } from 'crypto';
import { RESUME_BUILDER_LIMITS } from './limits.js';
import { clip } from './http.js';
import { stripInterviewQuestionNumbering } from './interview-turn.js';
import { replaceBrandPunctuation } from './punctuation.js';

function cleanText(value) {
  return typeof value === 'string' ? replaceBrandPunctuation(value) : value;
}

const SALES_RE =
  /\b(account executive|ae\b|sdr|bdr|closer|setter|sales|quota|pipeline|outbound|inbound|appointment|business development|account manager|revenue)\b/i;

const SALES_CORE_RE =
  /\b(account executive|ae\b|sdr|bdr|closer|setter|sales|quota|pipeline|outbound|inbound|business development|account manager)\b/i;

const NON_SALES_TITLE_RE =
  /\b(?:service manager|store manager|site manager|warehouse|server|nurse|operations|bartender|teacher|technician|chef|cook|host|hostess)\b/i;

export function newRoleId() {
  return randomBytes(8).toString('hex');
}

export function inferRoleType(title, bullets, context = '') {
  const titleText = String(title || '');
  const haystack = `${titleText} ${context || ''} ${(bullets || []).join(' ')}`;
  if (NON_SALES_TITLE_RE.test(titleText) && !SALES_CORE_RE.test(titleText)) {
    return SALES_CORE_RE.test(haystack) ? 'sales' : 'non-sales';
  }
  return SALES_RE.test(haystack) ? 'sales' : 'non-sales';
}

export function needsDiscoveryInterview(role) {
  if (!role) return false;
  if (role.startedFromScratch) return true;
  return !(role.originalBullets || []).length;
}

export function normalizeRole(input, { keepId = true } = {}) {
  if (!input || typeof input !== 'object') return null;
  const company = clip(cleanText(input.company), RESUME_BUILDER_LIMITS.maxCompanyChars);
  const title = clip(cleanText(input.title), RESUME_BUILDER_LIMITS.maxTitleChars);
  const dates = clip(cleanText(input.dates), RESUME_BUILDER_LIMITS.maxDatesChars);
  const context = clip(cleanText(input.context), RESUME_BUILDER_LIMITS.maxContextChars);
  const bullets = Array.isArray(input.originalBullets)
    ? input.originalBullets
        .map((item) => clip(replaceBrandPunctuation(String(item || '')), 400))
        .filter(Boolean)
        .slice(0, RESUME_BUILDER_LIMITS.maxBulletsPerRole)
    : [];
  if (!company && !title && !bullets.length) return null;
  const startedFromScratch = Boolean(input.startedFromScratch) || bullets.length === 0;
  const roleType =
    input.roleType === 'non-sales' || input.roleType === 'sales'
      ? input.roleType
      : inferRoleType(title, bullets, context);
  const id = keepId && typeof input.id === 'string' && /^[a-zA-Z0-9_-]{6,40}$/.test(input.id) ? input.id : newRoleId();
  return {
    id,
    company: company || '',
    title: title || '',
    dates: dates || '',
    roleType,
    originalBullets: bullets,
    context,
    startedFromScratch,
  };
}

export function normalizeRoles(list) {
  if (!Array.isArray(list)) return [];
  return list.map((item) => normalizeRole(item)).filter(Boolean).slice(0, RESUME_BUILDER_LIMITS.maxRoles);
}

function historyQuestions(turn) {
  if (!Array.isArray(turn?.questions)) return [];
  return turn.questions
    .map((item) => clip(stripInterviewQuestionNumbering(item), 400))
    .filter(Boolean)
    .slice(0, 3);
}

function assistantHistoryContent(turn) {
  const content = clip(turn.content, RESUME_BUILDER_LIMITS.maxInterviewChars);
  const lead = clip(turn.lead, RESUME_BUILDER_LIMITS.maxInterviewChars);
  const questions = historyQuestions(turn);
  if (!questions.length) return content || lead;
  const missing = questions.filter((question) => !content.includes(question));
  if (content && !missing.length) return content;
  const listed = questions.join('\n');
  const intro = lead || content;
  return clip([intro, listed].filter(Boolean).join('\n\n'), RESUME_BUILDER_LIMITS.maxInterviewChars);
}

export function normalizeHistory(history) {
  if (!Array.isArray(history)) return [];
  return history
    .slice(0, RESUME_BUILDER_LIMITS.maxInterviewTurns * 2)
    .map((turn) => {
      if (!turn || typeof turn !== 'object') return null;
      const role = turn.role === 'assistant' || turn.role === 'user' ? turn.role : null;
      if (!role) return null;
      const content =
        role === 'assistant'
          ? assistantHistoryContent(turn)
          : clip(turn.content, RESUME_BUILDER_LIMITS.maxInterviewChars);
      if (!content) return null;
      return { role, content };
    })
    .filter(Boolean);
}

export function historyForRole(history, roleId) {
  const list = Array.isArray(history) ? history : [];
  const id = typeof roleId === 'string' ? roleId.trim() : '';
  if (!id) return normalizeHistory(list);
  const scoped = list.filter((turn) => {
    if (!turn || typeof turn !== 'object') return false;
    const turnRoleId = typeof turn.roleId === 'string' ? turn.roleId.trim() : '';
    return !turnRoleId || turnRoleId === id;
  });
  return normalizeHistory(scoped);
}
