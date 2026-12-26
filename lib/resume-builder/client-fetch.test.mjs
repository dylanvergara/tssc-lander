import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fetchWithRetry,
  isRetryableResumeBuilderPath,
  isTransientNetworkError,
  shouldRetryClientStatus,
} from './client-fetch.js';

function jsonResponse(status) {
  return {
    ok: status >= 200 && status < 300,
    status,
  };
}

test('retry helper covers interview generate tighten and parse, not auth', () => {
  assert.equal(isRetryableResumeBuilderPath('/api/resume-builder/interview'), true);
  assert.equal(isRetryableResumeBuilderPath('/api/resume-builder/generate'), true);
  assert.equal(isRetryableResumeBuilderPath('/api/resume-builder/tighten'), true);
  assert.equal(isRetryableResumeBuilderPath('/api/resume-builder/parse'), true);
  assert.equal(isRetryableResumeBuilderPath('/api/resume-builder/auth'), false);
  assert.equal(shouldRetryClientStatus(503), true);
  assert.equal(shouldRetryClientStatus(400), false);
  assert.equal(shouldRetryClientStatus(401), false);
  assert.equal(shouldRetryClientStatus(429), false);
  assert.equal(isTransientNetworkError(Object.assign(new TypeError('Failed to fetch'), { name: 'TypeError' })), true);
  assert.equal(isTransientNetworkError(Object.assign(new Error('aborted'), { name: 'AbortError' })), false);
});

test('fetchWithRetry retries once on TypeError and 503, never on 400 401 or 429', async () => {
  const calls = [];
  const fetchImpl = async (path) => {
    calls.push(path);
    if (calls.length === 1 && path.includes('network')) {
      throw new TypeError('Failed to fetch');
    }
    if (path.includes('503')) return jsonResponse(calls.filter((item) => item === path).length === 1 ? 503 : 200);
    if (path.includes('400')) return jsonResponse(400);
    if (path.includes('401')) return jsonResponse(401);
    if (path.includes('429')) return jsonResponse(429);
    return jsonResponse(200);
  };

  const network = await fetchWithRetry('/api/resume-builder/interview?case=network', {}, { fetchImpl, delayMs: 1 });
  assert.equal(network.status, 200);
  assert.equal(calls.filter((item) => item.includes('network')).length, 2);

  const unavailable = await fetchWithRetry('/api/resume-builder/generate?case=503', {}, { fetchImpl, delayMs: 1 });
  assert.equal(unavailable.status, 200);
  assert.equal(calls.filter((item) => item.includes('503')).length, 2);

  for (const status of [400, 401, 429]) {
    const before = calls.length;
    const response = await fetchWithRetry(`/api/resume-builder/parse?case=${status}`, {}, { fetchImpl, delayMs: 1 });
    assert.equal(response.status, status);
    assert.equal(calls.length, before + 1);
  }

  const authBefore = calls.length;
  const authFetch = async (path) => {
    calls.push(path);
    throw new TypeError('Failed to fetch');
  };
  await assert.rejects(
    () => fetchWithRetry('/api/resume-builder/auth', {}, { fetchImpl: authFetch, delayMs: 1 }),
    /Failed to fetch/,
  );
  assert.equal(calls.length, authBefore + 1);
});
