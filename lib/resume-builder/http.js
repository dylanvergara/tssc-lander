import { originAllowed, clientIp } from '../request-guard.js';
import { authConfigured, readSession } from './auth.js';
import { rateLimit } from './rate-limit.js';
import { RESUME_BUILDER_LIMITS } from './limits.js';

export function json(status, body, headers = {}) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', ...headers },
  });
}

export function requireOrigin(request) {
  if (originAllowed(request)) return null;
  return json(403, { error: 'Forbidden.' });
}

export function requireConfigured() {
  const config = authConfigured();
  if (config.ok) return null;
  return json(503, { error: config.error });
}

export function requireSession(request) {
  const session = readSession(request);
  if (!session) {
    return { error: json(401, { error: 'Unauthorized. Enter the password to continue.' }) };
  }
  return { session };
}

export function limitRequest(request, session, kind) {
  const ip = clientIp(request);
  const sid = session?.sid || 'anon';
  if (kind === 'login') {
    const retry = rateLimit(`rb:login:${ip}`, { windowMs: 15 * 60 * 1000, max: 8 });
    return retry ? json(429, { error: 'Too many password attempts. Try again later.', retryAfter: retry }, { 'Retry-After': String(retry) }) : null;
  }
  if (kind === 'ai') {
    const retryIp = rateLimit(`rb:ai:ip:${ip}`, { windowMs: 60 * 1000, max: 20 });
    const retrySid = rateLimit(`rb:ai:sid:${sid}`, { windowMs: 60 * 1000, max: 16 });
    const retry = retryIp || retrySid;
    return retry ? json(429, { error: 'Slow down. Too many resume builder requests.', retryAfter: retry }, { 'Retry-After': String(retry) }) : null;
  }
  const retry = rateLimit(`rb:api:${ip}:${sid}`, { windowMs: 60 * 1000, max: 40 });
  return retry ? json(429, { error: 'Slow down. Too many resume builder requests.', retryAfter: retry }, { 'Retry-After': String(retry) }) : null;
}

export async function readJson(request) {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > RESUME_BUILDER_LIMITS.maxJsonBytes) {
    return { error: json(413, { error: 'Request is too large.' }) };
  }
  try {
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return { error: json(400, { error: 'Body must be a JSON object.' }) };
    }
    return { body };
  } catch {
    return { error: json(400, { error: 'Body must be valid JSON.' }) };
  }
}

export function clip(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/\u0000/g, '').trim().slice(0, max);
}
