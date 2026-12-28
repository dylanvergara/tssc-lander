import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { COOKIE_NAME, RESUME_BUILDER_LIMITS } from './limits.js';

function sha256(value) {
  return createHash('sha256').update(String(value)).digest();
}

export function passwordsMatch(input, expected) {
  const left = sha256(typeof input === 'string' ? input : '');
  const right = sha256(typeof expected === 'string' ? expected : '');
  return timingSafeEqual(left, right);
}

export function resumeBuilderPassword() {
  const password = process.env.RESUME_BUILDER_PASSWORD;
  return typeof password === 'string' && password.length > 0 ? password : '';
}

export function resumeBuilderSecret() {
  const dedicated = process.env.RESUME_BUILDER_SESSION_SECRET;
  if (typeof dedicated === 'string' && dedicated.length > 0) return dedicated;
  return resumeBuilderPassword();
}

export function authConfigured() {
  if (!resumeBuilderPassword()) {
    return {
      ok: false,
      error: 'Resume builder is not configured. Set RESUME_BUILDER_PASSWORD on the server.',
    };
  }
  if (!resumeBuilderSecret()) {
    return {
      ok: false,
      error: 'Resume builder is not configured. Set RESUME_BUILDER_SESSION_SECRET or RESUME_BUILDER_PASSWORD.',
    };
  }
  return { ok: true };
}

function sign(payload) {
  return createHmac('sha256', resumeBuilderSecret()).update(payload).digest('base64url');
}

export function issueSessionCookie() {
  const exp = Date.now() + RESUME_BUILDER_LIMITS.sessionTtlMs;
  const sid = randomBytes(16).toString('hex');
  const payload = Buffer.from(JSON.stringify({ exp, sid, v: 1 }), 'utf8').toString('base64url');
  const token = `${payload}.${sign(payload)}`;
  return { token, sid, exp };
}

export function readSessionFromToken(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 800) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, mac] = parts;
  const expected = sign(payload);
  const left = Buffer.from(mac);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || data.v !== 1 || typeof data.sid !== 'string' || typeof data.exp !== 'number') return null;
    if (data.exp <= Date.now()) return null;
    return { sid: data.sid, exp: data.exp };
  } catch {
    return null;
  }
}

export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

export function readSession(request) {
  const cookies = parseCookies(request.headers.get('cookie'));
  return readSessionFromToken(cookies[COOKIE_NAME] || '');
}

export function sessionCookieHeader(token, { clear = false } = {}) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  if (clear) {
    return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
  }
  const maxAge = Math.floor(RESUME_BUILDER_LIMITS.sessionTtlMs / 1000);
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function verifyPassword(input) {
  const expected = resumeBuilderPassword();
  const usable = typeof input === 'string' && input.length > 0 && input.length <= RESUME_BUILDER_LIMITS.maxPasswordChars;
  const attempt = usable ? input : 'x';
  const ok = passwordsMatch(attempt, expected || 'x');
  return Boolean(expected) && usable && ok;
}
