import { XAI_API_KEY_MISSING, grokConfigured } from '../../../../lib/resume-builder/grok.js';
import { ensureFittedPeriod } from '../../../../lib/resume-builder/fit.js';
import { produceFittedBullets } from '../../../../lib/resume-builder/generate.js';
import { json, limitRequest, readJson, requireConfigured, requireOrigin, requireSession } from '../../../../lib/resume-builder/http.js';
import { readCurrentBullets, readRevisionFeedback } from '../../../../lib/resume-builder/revise.js';
import { historyForRole, normalizeRole } from '../../../../lib/resume-builder/roles.js';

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
  if (!grokConfigured()) {
    return json(503, { error: XAI_API_KEY_MISSING });
  }

  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const role = normalizeRole(parsed.body.role);
  if (!role) return json(400, { error: 'A valid role is required.' });
  const history = historyForRole(parsed.body.history, role.id);
  const feedback = readRevisionFeedback(parsed.body.feedback);
  const revising = Boolean(feedback);

  if (revising) {
    const bullets = readCurrentBullets(parsed.body.bullets);
    if (bullets.length !== 4) {
      return json(400, { error: 'The current 4 bullets are required to apply feedback.' });
    }
  }

  try {
    const bullets = revising ? readCurrentBullets(parsed.body.bullets) : [];
    const tightened = await produceFittedBullets({
      revising,
      role,
      history,
      bullets,
      feedback,
    });
    const bulletsWithPeriods = tightened.map((item) => {
      const text = ensureFittedPeriod(item.text);
      return {
        ...item,
        text,
      };
    });
    return json(200, {
      bullets: bulletsWithPeriods.map((item) => item.text),
      meta: bulletsWithPeriods,
    });
  } catch (error) {
    console.error('[resume-builder] generate failed', error);
    return json(error.status || 502, {
      error: error.message || (revising ? 'Could not update the bullets.' : 'Could not generate bullets.'),
    });
  }
}
