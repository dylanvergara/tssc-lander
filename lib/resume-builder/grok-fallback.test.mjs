import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GROK_ATTEMPT_TIMEOUT_MS,
  GROK_BUSY_MESSAGE,
  GROK_FALLBACK_MODELS,
  GROK_TIMEOUT_MS,
  grokJson,
  grokModelChain,
  isCapacityFailure,
  isInvalidModelFailure,
  readGrokTelemetry,
} from './grok.js';

function withEnv(vars, run) {
  const previous = {};
  for (const [key, value] of Object.entries(vars)) {
    previous[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return Promise.resolve()
    .then(run)
    .finally(() => {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });
}

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  };
}

function successBody(content) {
  return {
    choices: [{ message: { content: JSON.stringify(content) } }],
  };
}

const CALL = {
  system: 'system',
  user: 'user',
  schemaName: 'resume_interview',
  schema: { type: 'object' },
};

test('capacity detection covers status codes and xAI wording', () => {
  assert.equal(isCapacityFailure({ status: 429 }), true);
  assert.equal(isCapacityFailure({ status: 502 }), true);
  assert.equal(isCapacityFailure({ status: 503 }), true);
  assert.equal(isCapacityFailure({ status: 529 }), true);
  assert.equal(
    isCapacityFailure({
      status: 400,
      message: 'The model is currently at capacity due to high demand. See priority processing.',
    }),
    true,
  );
  assert.equal(isCapacityFailure({ status: 400, message: 'bad schema' }), false);
  assert.equal(isInvalidModelFailure({ status: 404 }), true);
  assert.equal(isInvalidModelFailure({ status: 400, message: 'invalid model grok-nope' }), true);
});

test('fallback chain starts with the live default and skips duplicate names', async () => {
  await withEnv({ XAI_MODEL: undefined }, () => {
    assert.deepEqual(grokModelChain(), ['grok-4.3', ...GROK_FALLBACK_MODELS]);
    assert.ok(GROK_TIMEOUT_MS < 60 * 1000);
    assert.ok(GROK_ATTEMPT_TIMEOUT_MS <= 22 * 1000);
  });
});

test('capacity on the primary model falls back to the next fast model', async () => {
  const models = [];
  await withEnv({ XAI_API_KEY: 'test-key', XAI_MODEL: undefined }, async () => {
    const result = await grokJson({
      ...CALL,
      fetchImpl: async (_url, options) => {
        const payload = JSON.parse(options.body);
        models.push(payload.model);
        if (payload.model === 'grok-4.3') {
          return jsonResponse(503, {
            error: {
              message:
                'The model is currently at capacity due to high demand. Visit https://console.x.ai for priority processing.',
            },
          });
        }
        return jsonResponse(200, successBody({ message: 'ok', questions: ['What changed?'] }));
      },
    });
    assert.equal(result.message, 'ok');
    assert.deepEqual(models, ['grok-4.3', 'grok-4-1-fast-reasoning']);
  });
});

test('invalid fallback models are skipped without breaking the chain', async () => {
  const models = [];
  await withEnv({ XAI_API_KEY: 'test-key', XAI_MODEL: undefined }, async () => {
    const result = await grokJson({
      ...CALL,
      fetchImpl: async (_url, options) => {
        const payload = JSON.parse(options.body);
        models.push(payload.model);
        if (payload.model === 'grok-4.3') {
          return jsonResponse(429, { error: { message: 'rate limit' } });
        }
        if (payload.model === 'grok-4-1-fast-reasoning') {
          return jsonResponse(404, { error: { message: 'model not found' } });
        }
        return jsonResponse(200, successBody({ bullets: ['one'] }));
      },
    });
    assert.deepEqual(result.bullets, ['one']);
    assert.deepEqual(models, [
      'grok-4.3',
      'grok-4-1-fast-reasoning',
      'grok-4-1-fast-non-reasoning',
    ]);
  });
});

test('truncated JSON falls through to the next model', async () => {
  const models = [];
  await withEnv({ XAI_API_KEY: 'test-key', XAI_MODEL: undefined }, async () => {
    const result = await grokJson({
      ...CALL,
      fetchImpl: async (_url, options) => {
        const payload = JSON.parse(options.body);
        models.push(payload.model);
        if (payload.model === 'grok-4.3') {
          return jsonResponse(200, '{"choices":[{"message":{"content":"{\\"ok\\":"}}');
        }
        return jsonResponse(200, successBody({ ok: true }));
      },
    });
    assert.equal(result.ok, true);
    assert.equal(models[0], 'grok-4.3');
    assert.equal(models[1], 'grok-4-1-fast-reasoning');
  });
});

test('exhausted capacity returns a user-friendly busy message', async () => {
  await withEnv({ XAI_API_KEY: 'test-key', XAI_MODEL: undefined }, async () => {
    await assert.rejects(
      () =>
        grokJson({
          ...CALL,
          fetchImpl: async () =>
            jsonResponse(503, {
              error: {
                message:
                  'The model is currently at capacity due to high demand. https://console.x.ai/priority',
              },
            }),
        }),
      (error) => {
        assert.equal(error.message, GROK_BUSY_MESSAGE);
        assert.equal(error.status, 503);
        assert.equal(error.message.includes('console.x.ai'), false);
        assert.equal(error.message.includes('\u2014'), false);
        assert.equal(error.message.includes('\u00B7'), false);
        return true;
      },
    );
  });
});

function hangUntilAbort(signal) {
  return new Promise((_, reject) => {
    const fail = () => {
      const error = new Error('aborted');
      error.name = 'AbortError';
      reject(error);
    };
    if (signal?.aborted) {
      fail();
      return;
    }
    signal?.addEventListener('abort', fail, { once: true });
  });
}

test('grokJson reserves budget so grok-4-1-fast-non-reasoning still runs after reasoning hangs', async () => {
  const models = [];
  await withEnv({ XAI_API_KEY: 'test-key', XAI_MODEL: undefined }, async () => {
    const result = await grokJson({
      ...CALL,
      budgetMs: 20 * 1000,
      attemptTimeoutMs: 10 * 1000,
      fetchImpl: async (_url, options) => {
        const payload = JSON.parse(options.body);
        models.push(payload.model);
        if (payload.model !== 'grok-4-1-fast-non-reasoning') {
          await hangUntilAbort(options.signal);
        }
        return jsonResponse(200, successBody({ ok: true }));
      },
    });
    assert.equal(result.ok, true);
    assert.deepEqual(models, [
      'grok-4.3',
      'grok-4-1-fast-reasoning',
      'grok-4-1-fast-non-reasoning',
    ]);
    const telemetry = readGrokTelemetry(result);
    assert.deepEqual(telemetry.attemptModels, models);
    assert.equal(telemetry.attemptLatencies.length, 3);
    assert.equal(telemetry.attemptLatencies.every((value) => value >= 0), true);
  });
});

test('non-capacity client errors still surface without walking the chain', async () => {
  const models = [];
  await withEnv({ XAI_API_KEY: 'test-key', XAI_MODEL: undefined }, async () => {
    await assert.rejects(
      () =>
        grokJson({
          ...CALL,
          fetchImpl: async (_url, options) => {
            models.push(JSON.parse(options.body).model);
            return jsonResponse(400, { error: { message: 'schema is invalid' } });
          },
        }),
      (error) => {
        assert.equal(error.status, 400);
        assert.match(error.message, /schema is invalid/);
        return true;
      },
    );
    assert.deepEqual(models, ['grok-4.3']);
  });
});
