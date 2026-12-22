import { json, limitRequest, readJson, requireConfigured, requireOrigin, requireSession } from '../../../../lib/resume-builder/http.js';
import { RESUME_BUILDER_LIMITS } from '../../../../lib/resume-builder/limits.js';
import { clip } from '../../../../lib/resume-builder/http.js';
import { sanitizeBullet } from '../../../../lib/resume-builder/bullets.js';
import { tightenBullets } from '../../../../lib/resume-builder/tighten.js';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request) {
  const originError = requireOrigin(request);
  if (originError) return originError;
  const configError = requireConfigured();
  if (configError) return configError;
  const auth = requireSession(request);
  if (auth.error) return auth.error;
  const limited = limitRequest(request, auth.session, 'ai');
  if (limited) return limited;

  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const incoming = Array.isArray(parsed.body.bullets)
    ? parsed.body.bullets
    : typeof parsed.body.bullet === 'string'
      ? [parsed.body.bullet]
      : [];
  const bullets = incoming
    .map((item) => sanitizeBullet(clip(String(item || ''), RESUME_BUILDER_LIMITS.maxBulletChars * 4)))
    .filter(Boolean);
  if (!bullets.length) return json(400, { error: 'Provide a bullet or bullets to tighten.' });
  if (bullets.length > 4) return json(400, { error: 'Tighten at most 4 bullets at a time.' });

  try {
    const tightened = await tightenBullets(bullets);
    return json(200, {
      bullets: tightened.map((item) => item.text),
      meta: tightened,
    });
  } catch (error) {
    console.error('[resume-builder] tighten failed', error);
    return json(error.status || 502, { error: error.message || 'Could not tighten that bullet.' });
  }
}
