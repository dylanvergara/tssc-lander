export const CLIENT_RETRY_DELAY_MS = 400;
export const CLIENT_RETRYABLE_STATUS = new Set([502, 503, 504]);

const RETRYABLE_PATH = /\/api\/resume-builder\/(?:interview|generate|tighten|parse)(?:\?|$)/;

export function isRetryableResumeBuilderPath(path) {
  return RETRYABLE_PATH.test(String(path || ''));
}

export function isUserAbortError(error) {
  if (!error) return false;
  if (error.name === 'TimeoutError') return false;
  if (error.name !== 'AbortError') return false;
  return error.code !== 23 && !/timed out|timeout/i.test(String(error.message || ''));
}

export function isTransientNetworkError(error) {
  if (!error || isUserAbortError(error)) return false;
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return false;
  if (error.name === 'TypeError') return true;
  return /failed to fetch|networkerror|connection closed|load failed|network request failed/i.test(
    String(error.message || ''),
  );
}

export function shouldRetryClientStatus(status) {
  return CLIENT_RETRYABLE_STATUS.has(Number(status));
}

function wait(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function fetchWithRetry(path, options = {}, retry = {}) {
  const fetchImpl = retry.fetchImpl || fetch;
  const delayMs = Number.isFinite(retry.delayMs) ? retry.delayMs : CLIENT_RETRY_DELAY_MS;
  const retries = isRetryableResumeBuilderPath(path) ? 1 : 0;
  let lastError = null;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetchImpl(path, options);
      if (attempt < retries && shouldRetryClientStatus(response.status)) {
        await wait(delayMs);
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (attempt < retries && isTransientNetworkError(error)) {
        await wait(delayMs);
        continue;
      }
      throw error;
    }
  }

  throw lastError || new Error('Could not reach the server. Try again.');
}
