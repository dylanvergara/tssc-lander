import { authConfigured, issueSessionCookie, sessionCookieHeader, verifyPassword } from '../../../../lib/resume-builder/auth.js';
import { json, limitRequest, readJson, requireOrigin } from '../../../../lib/resume-builder/http.js';
import { RESUME_BUILDER_LIMITS } from '../../../../lib/resume-builder/limits.js';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request) {
  const originError = requireOrigin(request);
  if (originError) return originError;
  const config = authConfigured();
  if (!config.ok) {
    return json(503, { error: config.error });
  }
  const limited = limitRequest(request, null, 'login');
  if (limited) return limited;

  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const password = typeof parsed.body.password === 'string' ? parsed.body.password : '';
  if (!password || password.length > RESUME_BUILDER_LIMITS.maxPasswordChars) {
    return json(401, { error: 'That password did not work.' });
  }
  if (!verifyPassword(password)) {
    return json(401, { error: 'That password did not work.' });
  }
  const session = issueSessionCookie();
  return json(200, { ok: true }, { 'Set-Cookie': sessionCookieHeader(session.token) });
}
