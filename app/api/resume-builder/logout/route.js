import { sessionCookieHeader } from '../../../../lib/resume-builder/auth.js';
import { json, requireOrigin } from '../../../../lib/resume-builder/http.js';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request) {
  const originError = requireOrigin(request);
  if (originError) return originError;
  return json(200, { ok: true }, { 'Set-Cookie': sessionCookieHeader('', { clear: true }) });
}
