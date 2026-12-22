import { clip } from './http.js';
import { RESUME_BUILDER_LIMITS } from './limits.js';
import { inferRoleType, normalizeRoles } from './roles.js';

const BULLET_PREFIX = /^(?:[-*•‣▪◦\u00B7\u2013\u2014]|\d+[.)])\s+/;

const SECTION_HEADER =
  /^(work experience|professional experience|employment history|employment|experience|education|skills|technical skills|summary|professional summary|certifications|certificates|projects|objective|references|awards|honors)$/i;

const TITLE_LEAD =
  /^(set|use|describe|compare|managed|led|built|sold|generated|responsible|helped|worked|achieved|increased|decreased|reduced|improved|created|developed|handled|supported|coordinated|delivered|drove|grew|closed|prospected|called|made|did|was|were|i|my|we|our|the|a|an)\b/i;

function cleanTitle(value) {
  return clip(typeof value === 'string' ? value : '', RESUME_BUILDER_LIMITS.maxTitleChars);
}

function isSectionHeader(line) {
  return SECTION_HEADER.test(String(line || '').trim());
}

function isMeaningfulLine(line) {
  const value = String(line || '').trim();
  if (value.length < 12 || !/[A-Za-z]/.test(value) || isSectionHeader(value)) return false;
  return value.split(/\s+/).length >= 3;
}

function looksLikeJobTitle(line) {
  const value = String(line || '').trim();
  const words = value.split(/\s+/);
  if (!value || words.length > 8 || value.length > 60) return false;
  if (/[.!?]$/.test(value)) return false;
  if (TITLE_LEAD.test(value) || isSectionHeader(value)) return false;
  if (/\b(19|20)\d{2}\b/.test(value)) return false;
  return true;
}

export function splitExperienceLines(text) {
  const lines = String(text || '')
    .replace(/\r\n/g, '\n')
    .split(/\n+/)
    .map((line) => line.trim().replace(BULLET_PREFIX, '').trim())
    .filter((line) => /[A-Za-z]/.test(line));
  if (lines.length === 1 && lines[0].length > 180) {
    const sentences = lines[0]
      .split(/(?<=[.!?])\s+/)
      .map((sentence) => sentence.trim())
      .filter((sentence) => sentence.length >= 8 && /[A-Za-z]/.test(sentence));
    if (sentences.length > 1) return sentences;
  }
  return lines;
}

export function inferTitleFromLines(lines) {
  if (!Array.isArray(lines) || lines.length < 2) return { title: '', bullets: lines || [] };
  const [first, ...rest] = lines;
  if (!looksLikeJobTitle(first) || !rest.some(isMeaningfulLine)) {
    return { title: '', bullets: lines };
  }
  return { title: first, bullets: rest };
}

function withoutDuplicateTitle(lines, title) {
  const normalized = String(title || '').trim().toLowerCase();
  if (!normalized || !lines.length) return lines;
  if (lines[0].trim().toLowerCase() === normalized) return lines.slice(1);
  return lines;
}

export function buildParseUserMessage(text, titleHint) {
  const title = cleanTitle(titleHint);
  if (!title) return text;
  return `Job Position Title: ${title}
Use this title only when the paste is a single job. If the paste contains multiple distinct jobs, ignore this title and keep each job's own title.

${text}`;
}

export function fallbackRoleFromPaste(text, titleHint) {
  const suppliedTitle = cleanTitle(titleHint);
  const lines = splitExperienceLines(text);
  const contentLines = lines.filter((line) => !isSectionHeader(line));
  if (!suppliedTitle && !contentLines.some(isMeaningfulLine)) return null;

  let title = suppliedTitle;
  let bullets = contentLines;
  if (!title) {
    const inferred = inferTitleFromLines(contentLines);
    title = inferred.title;
    bullets = inferred.bullets;
  } else {
    bullets = withoutDuplicateTitle(bullets, title);
  }

  if (!bullets.length) {
    const raw = String(text || '').replace(/\s+/g, ' ').trim();
    if (raw && /[A-Za-z]/.test(raw) && !isSectionHeader(raw) && raw.toLowerCase() !== title.toLowerCase()) {
      bullets = [raw.slice(0, 400)];
    }
  }
  if (!title && !bullets.length) return null;

  return {
    company: '',
    title,
    dates: '',
    originalBullets: bullets,
    roleType: inferRoleType(title, bullets),
  };
}

export function applySingleJobTitle(roles, titleHint) {
  const title = cleanTitle(titleHint);
  if (!title || !Array.isArray(roles) || roles.length !== 1) return Array.isArray(roles) ? roles : [];
  return [{ ...roles[0], title }];
}

function withRecoveredBullets(role, text, titleHint) {
  if ((role.originalBullets || []).length) return role;
  const recovered = fallbackRoleFromPaste(text, role.title || titleHint);
  if (!recovered || !recovered.originalBullets.length) return role;
  return {
    ...role,
    originalBullets: recovered.originalBullets,
    title: role.title || recovered.title,
    company: role.company || recovered.company,
    dates: role.dates || recovered.dates,
    startedFromScratch: false,
  };
}

export function resolveParsedRoles({ grokRoles, text, titleHint }) {
  const hinted = cleanTitle(titleHint);
  let roles = normalizeRoles(Array.isArray(grokRoles) ? grokRoles : []);
  if (roles.length === 1) {
    const filled = withRecoveredBullets(roles[0], text, hinted);
    if (filled !== roles[0]) roles = normalizeRoles([filled]);
  }
  if (!roles.length) {
    const fallback = fallbackRoleFromPaste(text, hinted);
    if (fallback) roles = normalizeRoles([fallback]);
  }
  return applySingleJobTitle(roles, hinted);
}
