import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGrokPayload, grokModel, reasoningEffortFor } from './grok.js';
import { REVISE_SYSTEM } from './prompts.js';
import { buildRevisionUserPayload, readCurrentBullets, readRevisionFeedback } from './revise.js';
import { normalizeHistory } from './roles.js';

test('revision payload keeps feedback, current bullets, role, and full interview history', () => {
  const history = normalizeHistory([
    {
      role: 'assistant',
      content: "Let's lock in the measurable wins.",
      questions: [
        'How many tables or guests did you typically seat on a busy weekend night?',
        'What was the average wait time you reduced during peak periods?',
      ],
    },
    { role: 'user', content: '50\n10 min' },
  ]);
  const bullets = readCurrentBullets([
    'Seated 50 guests on busy weekend nights and kept the door moving',
    'Cut peak wait times by about 10 min with a tighter waitlist',
    'Earned better shifts by staying on time and owning the floor',
    'Drew stronger reviews by greeting guests and seating them fast',
  ]);
  const feedback = readRevisionFeedback('The wait time drop was 10 min, not 15. Keep the other bullets.');
  const payload = buildRevisionUserPayload({
    role: { title: 'Host', company: 'Harbor Grill', roleType: 'non-sales' },
    history,
    bullets,
    feedback,
  });
  const sent = JSON.stringify(payload);
  assert.equal(bullets.length, 4);
  assert.equal(payload.feedback, feedback);
  assert.equal(sent.includes('How many tables or guests did you typically seat'), true);
  assert.equal(sent.includes('50\\n10 min') || sent.includes('50\n10 min'), true);
  assert.equal(sent.includes('Cut peak wait times'), true);
  assert.match(payload.instruction, /Keep every bullet the user did not ask to change/);
  assert.match(payload.instruction, /Never return the same 4 bullets unchanged/);
});

test('revision readers accept bullet objects and non-string feedback', () => {
  const bullets = readCurrentBullets([
    { text: 'Seated 50 guests on busy weekend nights and kept the door moving.' },
    { text: 'Cut peak wait times by about 10 min with a tighter waitlist.' },
    { bullet: 'Earned better shifts by staying on time and owning the floor.' },
    'Drew stronger reviews by greeting guests and seating them fast.',
  ]);
  assert.equal(bullets.length, 4);
  assert.equal(readRevisionFeedback(12), '12');
});

test('revision prompt applies the correction and keeps the bullet rules', () => {
  assert.match(REVISE_SYSTEM, /Apply the user's correction accurately/);
  assert.match(REVISE_SYSTEM, /Keep bullets the user did not ask to change/);
  assert.match(REVISE_SYSTEM, /top performer/);
  assert.match(REVISE_SYSTEM, /11pt Times New Roman/);
  assert.match(REVISE_SYSTEM, /Never cut off mid-phrase/);
  assert.match(REVISE_SYSTEM, /more than one revision/);
  assert.equal(REVISE_SYSTEM.includes('\u2014'), false);
  assert.equal(REVISE_SYSTEM.includes('\u00B7'), false);
});

test('revision payload keeps prior feedback history with the current role and bullets', () => {
  const payload = buildRevisionUserPayload({
    role: { title: 'Host', company: 'Harbor Grill', roleType: 'non-sales' },
    history: [],
    bullets: [
      'Seated 50 guests on busy weekend nights.',
      'Cut peak wait times by about 10 min.',
      'Earned better shifts by staying on time.',
      'Drew stronger reviews by greeting guests fast.',
    ],
    feedback: 'Wait time drop was 10 min, not 15.',
    feedbackHistory: ['Keep the 50 guest count.'],
  });
  assert.deepEqual(payload.feedbackHistory, ['Keep the 50 guest count.']);
  assert.match(payload.instruction, /Honor prior feedback in feedbackHistory/);
});

test('revision uses grok-4.3 with low reasoning effort', () => {
  const previous = process.env.XAI_MODEL;
  delete process.env.XAI_MODEL;
  try {
    assert.equal(grokModel(), 'grok-4.3');
    assert.equal(reasoningEffortFor('grok-4.3'), 'low');
    const payload = buildGrokPayload({
      system: REVISE_SYSTEM,
      user: 'feedback',
      schemaName: 'resume_bullets',
      schema: { type: 'object' },
      maxTokens: 640,
    });
    assert.equal(payload.model, 'grok-4.3');
    assert.equal(payload.reasoning_effort, 'low');
  } finally {
    if (previous === undefined) delete process.env.XAI_MODEL;
    else process.env.XAI_MODEL = previous;
  }
});
