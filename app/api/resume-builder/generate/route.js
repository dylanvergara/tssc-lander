import { XAI_API_KEY_MISSING, grokConfigured, logResumeBuilderEvent } from '../../../../lib/resume-builder/grok.js';
import { ensureFittedPeriod } from '../../../../lib/resume-builder/fit.js';
import { produceFittedBullets } from '../../../../lib/resume-builder/generate.js';
import { json, limitRequest, readJson, requireConfigured, requireOrigin, requireSession } from '../../../../lib/resume-builder/http.js';
import { interviewMode } from '../../../../lib/resume-builder/interview-state.js';
import { measureBulletWidthPx } from '../../../../lib/resume-builder/measure.js';
import { readCurrentBullets, readFeedbackHistory, readRevisionFeedback } from '../../../../lib/resume-builder/revise.js';
import { historyForRole, needsDiscoveryInterview, normalizeRole } from '../../../../lib/resume-builder/roles.js';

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
  const feedbackHistory = readFeedbackHistory(parsed.body.feedbackHistory || parsed.body.role?.feedbackHistory);
  const revising = Boolean(feedback);
  const discovery = needsDiscoveryInterview(role);

  if (revising) {
    const bullets = readCurrentBullets(parsed.body.bullets);
    if (bullets.length !== 4) {
      return json(400, { error: 'The current 4 bullets are required to apply feedback.' });
    }
  }

  const startedAt = Date.now();
  try {
    const bullets = revising ? readCurrentBullets(parsed.body.bullets) : [];
    const produced = await produceFittedBullets({
      revising,
      role,
      history,
      bullets,
      feedback,
      feedbackHistory,
    });
    const bulletsWithPeriods = produced.bullets.map((item) => {
      const text = ensureFittedPeriod(item.text);
      const widthPx = Math.round(measureBulletWidthPx(text) * 10) / 10;
      const overflow = widthPx > 555;
      return {
        ...item,
        text,
        widthPx,
        fits: !overflow && widthPx <= 555,
        overflow,
      };
    });
    const overflow = produced.overflow || bulletsWithPeriods.some((item) => item.overflow);
    const telemetry = produced.telemetry || {};
    logResumeBuilderEvent({
      route: '/generate',
      roleTitle: role.title,
      mode: interviewMode(discovery),
      model: telemetry.model || null,
      reasoningEffort: telemetry.reasoningEffort || null,
      latencyMs: telemetry.latencyMs || Date.now() - startedAt,
      attemptModels: Array.isArray(telemetry.attemptModels) ? telemetry.attemptModels : [],
      attemptLatencies: Array.isArray(telemetry.attemptLatencies) ? telemetry.attemptLatencies : [],
      readyToGenerate: true,
      bulletWidthsPx: bulletsWithPeriods.map((item) => item.widthPx),
      overflow,
    });
    return json(200, {
      bullets: bulletsWithPeriods.map((item) => item.text),
      meta: bulletsWithPeriods,
      overflow,
    });
  } catch (error) {
    const failure = {
      route: '/generate',
      roleTitle: role.title,
      status: error.status || 502,
      attemptModels: Array.isArray(error.attemptModels) ? error.attemptModels : [],
      attemptLatencies: Array.isArray(error.attemptLatencies) ? error.attemptLatencies : [],
      latencyMs: error.latencyMs || Date.now() - startedAt,
    };
    logResumeBuilderEvent(failure);
    console.error('[resume-builder] generate failed', failure);
    return json(error.status || 502, {
      error: error.message || (revising ? 'Could not update the bullets.' : 'Could not generate bullets.'),
    });
  }
}
