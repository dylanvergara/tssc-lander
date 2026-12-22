import { extractPastedText, extractResumeFile } from '../../../../lib/resume-builder/extract.js';
import { json, limitRequest, requireConfigured, requireOrigin, requireSession } from '../../../../lib/resume-builder/http.js';
import { RESUME_BUILDER_LIMITS } from '../../../../lib/resume-builder/limits.js';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request) {
  const originError = requireOrigin(request);
  if (originError) return originError;
  const configError = requireConfigured();
  if (configError) return configError;
  const auth = requireSession(request);
  if (auth.error) return auth.error;
  const limited = limitRequest(request, auth.session, 'api');
  if (limited) return limited;

  const contentType = request.headers.get('content-type') || '';
  try {
    if (contentType.includes('multipart/form-data')) {
      const length = Number(request.headers.get('content-length') || 0);
      if (length > RESUME_BUILDER_LIMITS.maxFileBytes + 64 * 1024) {
        return json(413, { error: 'File is too large. The limit is 5 MB.' });
      }
      const form = await request.formData();
      const file = form.get('file');
      if (!file || typeof file === 'string') {
        return json(400, { error: 'Attach a .pdf or .docx file.' });
      }
      const extracted = await extractResumeFile(file);
      if (extracted.error) {
        return json(extracted.scanned ? 422 : 400, { error: extracted.error, scanned: Boolean(extracted.scanned) });
      }
      return json(200, extracted);
    }

    const length = Number(request.headers.get('content-length') || 0);
    if (length > RESUME_BUILDER_LIMITS.maxJsonBytes) {
      return json(413, { error: 'Request is too large.' });
    }
    const body = await request.json().catch(() => null);
    const extracted = extractPastedText(body?.text);
    if (extracted.error) return json(400, { error: extracted.error });
    return json(200, extracted);
  } catch (error) {
    console.error('[resume-builder] extract failed', error);
    return json(500, { error: 'Could not read that file. Paste past work experience instead.' });
  }
}
