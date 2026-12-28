import { replaceBrandPunctuation, sanitizeModelTree } from './punctuation.js';

const XAI_URL = 'https://api.x.ai/v1/chat/completions';
export const DEFAULT_GROK_MODEL = 'grok-4.3';
export const GROK_FAST_TRIM_MODEL = 'grok-4-1-fast-non-reasoning';
export const GROK_FALLBACK_MODELS = [
  'grok-4-1-fast-reasoning',
  GROK_FAST_TRIM_MODEL,
];
export const GROK_ATTEMPT_TIMEOUT_MS = 22 * 1000;
export const GROK_TIMEOUT_MS = 50 * 1000;
export const NON_REASONING_RESERVE_MS = 8000;
const MIN_ATTEMPT_MS = 1500;
export const GROK_BUSY_MESSAGE =
  'Our writing assistant is temporarily busy. Please try again in a moment.';

export const GROK_MAX_TOKENS = {
  parse: 4000,
  interview: 1200,
  generate: 1800,
  tighten: 1800,
};

export const XAI_API_KEY_MISSING =
  'XAI_API_KEY or xAPI_TSSC_Resume_Builder is not set on the server.';

const CAPACITY_STATUS = new Set([429, 502, 503, 529]);
const CAPACITY_TEXT =
  /at capacity|high demand|overloaded|rate limit|too many requests|temporarily unavailable/i;
const INVALID_MODEL_TEXT =
  /model not found|invalid model|unknown model|does not exist|not a valid model|unsupported model/i;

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

export function grokModelChain() {
  const chain = [];
  for (const model of [grokModel(), DEFAULT_GROK_MODEL, ...GROK_FALLBACK_MODELS]) {
    if (model && !chain.includes(model)) chain.push(model);
  }
  return chain;
}

export function reasoningEffortFor(model) {
  const name = String(model || '').trim();
  if (/non-reasoning/i.test(name)) return undefined;
  if (/^grok-3(?:-mini)?(?:-fast)?(?:-latest)?$/.test(name)) return undefined;
  if (/^grok-4\.3(?:-|$)/.test(name)) return 'low';
  if (/fast-reasoning/i.test(name)) return 'low';
  if (/^grok-4\.(?:5|6|7)(?:-|$)/.test(name)) return 'low';
  return undefined;
}

export function buildGrokPayload({
  system,
  user,
  schemaName,
  schema,
  temperature = 0.2,
  maxTokens = 800,
  model = grokModel(),
}) {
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
  if (effort && !/non-reasoning/i.test(String(model || ''))) {
    payload.reasoning_effort = effort;
  }
  return payload;
}

function readMessageContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part.text === 'string') return part.text;
        return '';
      })
      .join('');
  }
  return content;
}

function errorText(value) {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    if (typeof value.message === 'string') return value.message;
    if (typeof value.error === 'string') return value.error;
    try {
      return JSON.stringify(value);
    } catch {
      return '';
    }
  }
  return String(value || '');
}

export function isCapacityFailure({ status, bodyText, message } = {}) {
  if (CAPACITY_STATUS.has(Number(status))) return true;
  return CAPACITY_TEXT.test(`${bodyText || ''} ${message || ''}`);
}

export function isInvalidModelFailure({ status, bodyText, message } = {}) {
  const text = `${bodyText || ''} ${message || ''}`;
  if (Number(status) === 404) return true;
  return INVALID_MODEL_TEXT.test(text);
}

function busyError() {
  const error = new Error(GROK_BUSY_MESSAGE);
  error.status = 503;
  error.capacity = true;
  return error;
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

function parseResponseBody(raw) {
  const text = String(raw || '');
  if (!text.trim()) return { payload: {}, truncated: true, text };
  try {
    return { payload: JSON.parse(text), truncated: false, text };
  } catch {
    return { payload: {}, truncated: true, text };
  }
}

async function requestGrok({ apiKey, payload, timeoutMs, fetchImpl }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(XAI_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      signal: controller.signal,
      body: JSON.stringify(payload),
    });
    const raw = await response.text();
    return { response, ...parseResponseBody(raw) };
  } catch (error) {
    if (error.name === 'AbortError' || error.name === 'TimeoutError') {
      const timeout = new Error('The writing model took too long. Try again.');
      timeout.status = 504;
      timeout.retryable = true;
      throw timeout;
    }
    error.retryable = true;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function remainingBudget(startedAt, budgetMs) {
  return budgetMs - (Date.now() - startedAt);
}

function isNonReasoningModel(model) {
  return /non-reasoning/i.test(String(model || ''));
}

function laterNonReasoningIndex(attempts, currentIndex) {
  for (let index = currentIndex + 1; index < attempts.length; index += 1) {
    if (isNonReasoningModel(attempts[index])) return index;
  }
  return -1;
}

function attachAttemptMeta(error, attemptModels, attemptLatencies, startedAt) {
  if (!error || typeof error !== 'object') return error;
  error.attemptModels = [...attemptModels];
  error.attemptLatencies = [...attemptLatencies];
  error.latencyMs = Date.now() - startedAt;
  return error;
}

function attachTelemetry(result, telemetry) {
  if (!result || typeof result !== 'object') return result;
  Object.defineProperty(result, 'telemetry', {
    value: telemetry,
    enumerable: false,
    configurable: true,
  });
  return result;
}

export function readGrokTelemetry(result) {
  return result && typeof result === 'object' ? result.telemetry || null : null;
}

export async function grokJson({
  system,
  user,
  schemaName,
  schema,
  temperature = 0.2,
  maxTokens = 800,
  fetchImpl = fetch,
  attemptTimeoutMs = GROK_ATTEMPT_TIMEOUT_MS,
  budgetMs = GROK_TIMEOUT_MS,
  models,
}) {
  const apiKey = getXaiApiKey();
  if (!apiKey) {
    const error = new Error(XAI_API_KEY_MISSING);
    error.status = 503;
    throw error;
  }

  const startedAt = Date.now();
  const pinned = Array.isArray(models) ? models.map((item) => String(item || '').trim()).filter(Boolean) : [];
  const chain = pinned.length ? pinned : grokModelChain();
  const attempts = pinned.length ? [...chain] : [...chain, chain[0]];
  let lastError = null;
  let sawCapacity = false;
  let sawRetryable = false;
  const attemptModels = [];
  const attemptLatencies = [];

  for (let index = 0; index < attempts.length; index += 1) {
    const model = attempts[index];
    const left = remainingBudget(startedAt, budgetMs);
    if (left < MIN_ATTEMPT_MS) break;

    let timeoutMs = Math.max(MIN_ATTEMPT_MS, Math.min(attemptTimeoutMs, left));
    const reserveIndex = laterNonReasoningIndex(attempts, index);
    if (reserveIndex >= 0 && !isNonReasoningModel(model)) {
      const reservedLeft = left - NON_REASONING_RESERVE_MS;
      if (reservedLeft < MIN_ATTEMPT_MS) {
        index = reserveIndex - 1;
        continue;
      }
      timeoutMs = Math.max(MIN_ATTEMPT_MS, Math.min(attemptTimeoutMs, reservedLeft));
    }

    const payload = buildGrokPayload({
      system,
      user,
      schemaName,
      schema,
      temperature,
      maxTokens,
      model,
    });
    const attemptStartedAt = Date.now();
    attemptModels.push(model);

    try {
      const { response, payload: body, truncated, text } = await requestGrok({
        apiKey,
        payload,
        timeoutMs,
        fetchImpl,
      });
      attemptLatencies.push(Date.now() - attemptStartedAt);
      const detail = errorText(body?.error?.message || body?.error || text);
      const failure = { status: response.status, bodyText: text, message: detail };

      if (!response.ok) {
        if (isInvalidModelFailure(failure)) {
          lastError = new Error(replaceBrandPunctuation(detail || `Grok request failed (${response.status}).`));
          lastError.status = response.status;
          continue;
        }
        if (isCapacityFailure(failure) || truncated) {
          sawCapacity = sawCapacity || isCapacityFailure(failure);
          sawRetryable = true;
          lastError = busyError();
          continue;
        }
        const error = new Error(
          replaceBrandPunctuation(typeof detail === 'string' && detail ? detail : 'Grok request failed.'),
        );
        error.status = response.status >= 400 && response.status < 600 ? response.status : 502;
        throw attachAttemptMeta(error, attemptModels, attemptLatencies, startedAt);
      }

      if (truncated) {
        sawRetryable = true;
        lastError = busyError();
        continue;
      }

      try {
        const content = readMessageContent(body?.choices?.[0]?.message?.content);
        const parsed = sanitizeModelTree(
          content && typeof content === 'object' ? content : extractJson(content),
        );
        return attachTelemetry(parsed, {
          model,
          reasoningEffort: payload.reasoning_effort || 'none',
          latencyMs: Date.now() - startedAt,
          attemptModels: [...attemptModels],
          attemptLatencies: [...attemptLatencies],
        });
      } catch (error) {
        sawRetryable = true;
        lastError = error;
        continue;
      }
    } catch (error) {
      if (attemptLatencies.length < attemptModels.length) {
        attemptLatencies.push(Date.now() - attemptStartedAt);
      }
      if (error.status === 401 || error.status === 403) {
        throw attachAttemptMeta(error, attemptModels, attemptLatencies, startedAt);
      }
      if (error.retryable || error.status === 504) {
        sawRetryable = true;
        lastError = error;
        continue;
      }
      throw attachAttemptMeta(error, attemptModels, attemptLatencies, startedAt);
    }
  }

  if (pinned.length) {
    if (lastError?.status === 504) {
      const timeout = new Error(lastError.message || 'The writing model took too long. Try again.');
      timeout.status = 504;
      throw attachAttemptMeta(timeout, attemptModels, attemptLatencies, startedAt);
    }
    if (lastError) throw attachAttemptMeta(lastError, attemptModels, attemptLatencies, startedAt);
    throw attachAttemptMeta(busyError(), attemptModels, attemptLatencies, startedAt);
  }

  if (sawCapacity || (sawRetryable && lastError?.capacity)) {
    throw attachAttemptMeta(busyError(), attemptModels, attemptLatencies, startedAt);
  }
  if (lastError?.status === 504) {
    const timeout = new Error('The writing model took too long. Try again.');
    timeout.status = 504;
    throw attachAttemptMeta(timeout, attemptModels, attemptLatencies, startedAt);
  }
  if (sawRetryable) throw attachAttemptMeta(busyError(), attemptModels, attemptLatencies, startedAt);
  if (lastError) throw attachAttemptMeta(lastError, attemptModels, attemptLatencies, startedAt);
  throw attachAttemptMeta(busyError(), attemptModels, attemptLatencies, startedAt);
}

export function logResumeBuilderEvent(event) {
  const safe = { ...event };
  delete safe.password;
  delete safe.apiKey;
  delete safe.authorization;
  console.info(JSON.stringify(safe));
}
