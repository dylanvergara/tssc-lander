import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_GROK_MODEL,
  GROK_MAX_TOKENS,
  GROK_TIMEOUT_MS,
  buildGrokPayload,
  grokModel,
  reasoningEffortFor,
} from './grok.js';

function withModel(model, run) {
  const previous = process.env.XAI_MODEL;
  if (model === undefined) delete process.env.XAI_MODEL;
  else process.env.XAI_MODEL = model;
  try {
    return run();
  } finally {
    if (previous === undefined) delete process.env.XAI_MODEL;
    else process.env.XAI_MODEL = previous;
  }
}

test('default model is grok-4.3 with low reasoning effort', () => {
  withModel(undefined, () => {
    assert.equal(DEFAULT_GROK_MODEL, 'grok-4.3');
    assert.equal(grokModel(), 'grok-4.3');
    assert.equal(reasoningEffortFor(grokModel()), 'low');
  });
});

test('XAI_MODEL still overrides the default', () => {
  withModel('grok-4.7', () => {
    assert.equal(grokModel(), 'grok-4.7');
    assert.equal(reasoningEffortFor(grokModel()), 'low');
  });
});

test('retired non-reasoning slugs do not get a thinking effort', () => {
  assert.equal(reasoningEffortFor('grok-4-fast-non-reasoning'), undefined);
  assert.equal(reasoningEffortFor('grok-3-fast'), undefined);
  assert.equal(reasoningEffortFor('grok-4.20-non-reasoning'), undefined);
});

test('generate payload stays inside the serverless window', () => {
  withModel(undefined, () => {
    const payload = buildGrokPayload({
      system: 'system',
      user: 'user',
      schemaName: 'resume_bullets',
      schema: { type: 'object' },
      maxTokens: GROK_MAX_TOKENS.generate,
    });
    assert.equal(payload.model, 'grok-4.3');
    assert.equal(payload.reasoning_effort, 'low');
    assert.equal(payload.max_tokens, 1800);
    assert.equal(GROK_TIMEOUT_MS, 50000);
    assert.ok(GROK_TIMEOUT_MS < 60 * 1000);
  });
});
