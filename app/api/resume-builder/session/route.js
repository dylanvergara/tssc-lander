import { authConfigured, readSession } from '../../../../lib/resume-builder/auth.js';
import { json } from '../../../../lib/resume-builder/http.js';
import { grokConfigured } from '../../../../lib/resume-builder/grok.js';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request) {
  const config = authConfigured();
  if (!config.ok) {
    return json(503, { authenticated: false, configured: false, error: config.error });
  }
  const session = readSession(request);
  return json(200, {
    authenticated: Boolean(session),
    configured: true,
    aiReady: grokConfigured(),
  });
}
