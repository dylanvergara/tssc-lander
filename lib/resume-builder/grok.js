import { replaceBrandPunctuation, sanitizeModelTree } from './punctuation.js';

const XAI_URL = 'https://api.x.ai/v1/chat/completions';
// grok-4.7 thinks by default (effort high) and was the source of generate timeouts.
// grok-4-fast-non-reasoning and grok-3-fast retired on 15 May 2026. Those slugs
// still resolve, but xAI serves them as grok-4.3 with reasoning effort none.
// Call that live model directly so bullet generation stays a short non-thinking pass.
export const DEFAULT_GROK_MODEL = 'grok-4.3';
export const GROK_TIMEOUT_MS = 45 * 1000;

export const GROK_MAX_TOKENS = {
  parse: 4000,
  interview: 700,
  generate: 640,
  tighten: 640,
  regenerate: 320,
};

export const XAI_API_KEY_MISSING =
  'XAI_API_KEY or xAPI_TSSC_Resume_Builder is not set on the server.';

export function getXaiApiKey() {
  return (process.env.XAI_API_KEY || process.env.xAPI_TSSC_Resume_Builder || '').trim();
}

export function grokConfigured() {
  return Boolean(getXaiApiKey());
}

export function grokModel() {
  const model = process.env.XAI_MODEL;
  return typeof model === 'string' && model.trim() ? model.trim() : DEFAULT_GROK_MODEL;
}

export function reasoningEffortFor(model) {
  const name = String(model || '').trim();
  if (/non-reasoning/i.test(name)) return undefined;
  if (/^grok-3(?:-mini)?(?:-fast)?(?:-latest)?$/.test(name)) return undefined;
  if (/^grok-4\.3(?:-|$)/.test(name)) return 'none';
  if (/^grok-4\.(?:5|6|7)(?:-|$)/.test(name)) return 'low';
  return undefined;
}

export function buildGrokPayload({ system, user, schemaName, schema, temperature = 0.2, maxTokens = 800 }) {
  const model = grokModel();
  const payload = {
    model,
    temperature,
    max_tokens: maxTokens,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: schemaName,
        strict: true,
        schema,
      },
    },
  };
  const effort = reasoningEffortFor(model);
  if (effort) payload.reasoning_effort = effort;
  return payload;
}

function extractJson(text) {
  const raw = String(text || '').trim();
  if (!raw) throw new Error('The model returned an empty response.');
  try {
    return JSON.parse(raw);
  } catch {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(raw.slice(start, end + 1));
    throw new Error('The model did not return valid JSON.');
  }
}

export async function grokJson({ system, user, schemaName, schema, temperature = 0.2, maxTokens = 800 }) {
  const apiKey = getXaiApiKey();
  if (!apiKey) {
    const error = new Error(XAI_API_KEY_MISSING);
    error.status = 503;
    throw error;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GROK_TIMEOUT_MS);
  try {
    const response = await fetch(XAI_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      signal: controller.signal,
      body: JSON.stringify(buildGrokPayload({ system, user, schemaName, schema, temperature, maxTokens })),
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = payload?.error?.message || payload?.error || `Grok request failed (${response.status}).`;
      const error = new Error(replaceBrandPunctuation(typeof detail === 'string' ? detail : 'Grok request failed.'));
      error.status = response.status >= 400 && response.status < 600 ? response.status : 502;
      throw error;
    }
    const content = payload?.choices?.[0]?.message?.content;
    return sanitizeModelTree(extractJson(content));
  } catch (error) {
    if (error.name === 'AbortError' || error.name === 'TimeoutError') {
      const timeout = new Error('The writing model took too long. Try again.');
      timeout.status = 504;
      throw timeout;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
