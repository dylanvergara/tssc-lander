import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGrokPayload, grokModel, reasoningEffortFor } from './grok.js';
import { REVISE_SYSTEM } from './prompts.js';
import {
  buildRevisionUserPayload,
  droppedPriorRevisionFacts,
  fitRevisedBullets,
  readCurrentBullets,
  readRevisionFeedback,
} from './revise.js';
import { fitGeneratedBullets } from './fit.js';
import { measureBulletWidthPx } from './measure.js';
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
  assert.match(payload.instruction, /NEVER echo casual chat phrasing/);
  assert.match(payload.instruction, /\$1\.5K-\$2\.5K/);
  assert.match(payload.instruction, /tight is at most 78 characters and at most 520px/);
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

test('revision payload treats current bullets and ordered feedback history as preserve constraints', () => {
  const payload = buildRevisionUserPayload({
    role: { title: 'Service Manager', company: 'VW', roleType: 'non-sales' },
    history: [],
    bullets: [
      'Grew monthly gross profit from $180K to $245K.',
      'Held 92% retention across the service drive.',
      'Hit 115% efficiency on billed hours.',
      'Led 18 technicians to 92% retention and 115% efficiency.',
    ],
    feedback: 'Emphasize that we ranked #1 across all 4 dealerships in customer satisfaction.',
    feedbackHistory: ['Change 16 technicians to 18 technicians'],
  });
  assert.deepEqual(payload.feedbackHistory, ['Change 16 technicians to 18 technicians']);
  assert.equal(payload.currentBullets[3].includes('18 technicians'), true);
  assert.match(payload.instruction, /non-negotiable constraints/);
  assert.match(payload.instruction, /Strictly preserve every fact and edit established in earlier feedback rounds/);
  assert.match(payload.instruction, /WITHOUT deleting an earlier user correction/);
  assert.match(REVISE_SYSTEM, /strictly preserving every fact and edit established in earlier feedback rounds/);
  assert.match(REVISE_SYSTEM, /WITHOUT deleting an earlier user correction/);
});

test('dropping a prior round correction is detected so the revision can retry', () => {
  const previous = [
    'Grew monthly gross profit from $180K to $245K.',
    'Held 92% retention across the service drive.',
    'Hit 115% efficiency on billed hours.',
    'Led 18 technicians to 92% retention and 115% efficiency.',
  ];
  const dropped = [
    'Grew monthly gross profit from $180K to $245K.',
    'Held 92% retention across the service drive.',
    'Hit 115% efficiency on billed hours.',
    'Ranked #1 customer satisfaction out of 4 dealerships.',
  ];
  assert.deepEqual(
    droppedPriorRevisionFacts(previous, dropped, 'Emphasize that we ranked #1 across all 4 dealerships in customer satisfaction.'),
    ['18'],
  );
  assert.deepEqual(
    droppedPriorRevisionFacts(previous, previous, 'Emphasize that we ranked #1 across all 4 dealerships in customer satisfaction.'),
    [],
  );
});

test('revise.js runs the same fitGeneratedBullets loop on over-limit revised bullets', async () => {
  const over = 'Grew monthly gross profit from $180K to $245K at 92% retention & 115% efficiency across 18 technicians.';
  assert.equal(measureBulletWidthPx(over) > 555, true);
  const grok = async (opts) => {
    const payload = JSON.parse(opts.user);
    assert.equal(opts.schemaName, 'ultra_compact_fit_candidates');
    assert.match(payload.instruction, /progressively shorter complete-sentence/);
    assert.equal(payload.hardLimitPx, 555);
    assert.deepEqual(opts.models, ['grok-4-1-fast-non-reasoning']);
    return {
      items: (payload.bullets || []).map((entry, index) => ({
        index: entry.index ?? index,
        full: 'Grew monthly gross profit from $180K to $245K at 92% retention across 18 technicians.',
        balanced: 'Grew monthly gross profit from $180K to $245K with 92% retention.',
        tight: 'Grew monthly gross profit from $180K to $245K.',
      })),
    };
  };
  const viaRevise = await fitRevisedBullets(
    [over, 'Held 92% retention.', 'Hit 115% efficiency.', 'Ranked top shop of 4 dealerships.'],
    { grok, allowModel: true },
  );
  const viaFit = await fitGeneratedBullets(
    [over, 'Held 92% retention.', 'Hit 115% efficiency.', 'Ranked top shop of 4 dealerships.'],
    {
      grok: async (opts) => {
        const payload = JSON.parse(opts.user);
        return {
          items: (payload.bullets || []).map((entry, index) => ({
            index: entry.index ?? index,
            full: 'Grew monthly gross profit from $180K to $245K at 92% retention across 18 technicians.',
            balanced: 'Grew monthly gross profit from $180K to $245K with 92% retention.',
            tight: 'Grew monthly gross profit from $180K to $245K.',
          })),
        };
      },
      allowModel: true,
    },
  );
  assert.equal(viaRevise[0].widthPx <= 555, true, viaRevise[0].text);
  assert.equal(viaRevise[0].text.includes('18'), true);
  assert.equal(viaFit[0].widthPx <= 555, true, viaFit[0].text);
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
