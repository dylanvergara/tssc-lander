import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  fallbackInterviewTurn,
  finalizeInterviewTurn,
  shouldCloseInterview,
} from './interview-flow.js';
import {
  bareCountClarificationQuestion,
  canCloseFromUserDoneSignal,
  findBareCountMention,
  userSignaledDone,
} from './interview-state.js';
import { INTERVIEW_ATTEMPT_CAP_MS } from './interview-deadline.js';
import { INTERVIEW_SYSTEM } from './prompts.js';

function assistantTurn(lead, questions) {
  const content = [lead, questions.join('\n')].filter(Boolean).join('\n\n');
  return { role: 'assistant', content, lead, questions };
}

const SERVER_ROLE = {
  id: 'serverscratch1',
  company: 'Chilis',
  title: 'Server',
  dates: '',
  roleType: 'non-sales',
  originalBullets: [],
  context: '',
  startedFromScratch: true,
};

test('userSignaledDone matches mixed facts plus wrap it up and ignores casual lines', () => {
  assert.equal(
    userSignaledDone(
      'I helped customers on the floor, ran the register, and trained 3 new hires. There were 6 associates and I ranked #1. That is everything, wrap it up.',
    ),
    true,
  );
  assert.equal(userSignaledDone('I did everything on the floor'), false);
  assert.equal(userSignaledDone('I am not sure about the exact number, maybe 15'), false);
  assert.equal(userSignaledDone('not sure about exact numbers'), false);
});

test('mixed wrap-up closes immediately and keeps the user facts in history', () => {
  const history = [
    assistantTurn('Start here.', ['What mattered most or was measured most closely in this role?']),
    {
      role: 'user',
      content:
        'I helped customers on the floor, ran the register, and trained 3 new hires. There were 6 associates and I ranked #1. That is everything, wrap it up.',
    },
  ];
  assert.equal(canCloseFromUserDoneSignal(history, { discovery: true }), true);
  assert.equal(shouldCloseInterview(history, { discovery: true, role: SERVER_ROLE }), true);
  const closed = finalizeInterviewTurn(
    {
      message: 'One more.',
      questions: ['How long did you work in the role, from when to when?'],
      readyToGenerate: false,
    },
    history,
    { discovery: true, role: SERVER_ROLE },
  );
  assert.equal(closed.readyToGenerate, true);
  assert.deepEqual(closed.questions, []);
  const fallback = fallbackInterviewTurn({ questions: [], slots: [] }, history, {
    discovery: true,
    role: SERVER_ROLE,
  });
  assert.equal(fallback.readyToGenerate, true);
});

test('bareCountClarificationQuestion detects a unitless per-shift range', () => {
  const history = [
    assistantTurn('Start here.', ['What mattered most or was measured most closely in this role?']),
    { role: 'user', content: 'Sales volume, customer satisfaction. Per shift, 15-25 depending on the day' },
  ];
  assert.deepEqual(findBareCountMention(history[1].content), {
    count: '15-25',
    cadence: 'per shift',
    window: 'Per shift, 15-25',
  });
  assert.match(
    bareCountClarificationQuestion(history, SERVER_ROLE),
    /When you mentioned 15-25 per shift, was that tables, guests, or covers\?/,
  );

  const named = [
    history[0],
    { role: 'user', content: '15-25 tables per shift' },
  ];
  assert.equal(bareCountClarificationQuestion(named, SERVER_ROLE), '');

  const asked = [
    ...history,
    assistantTurn('Quick unit check.', [
      'When you mentioned 15-25 per shift, was that tables, guests, or covers?',
    ]),
    { role: 'user', content: 'Not sure, skip that.' },
  ];
  assert.equal(bareCountClarificationQuestion(asked, SERVER_ROLE), '');

  const done = [
    history[0],
    {
      role: 'user',
      content: 'Per shift, 15-25 depending on the day. That is everything, wrap it up.',
    },
  ];
  assert.equal(bareCountClarificationQuestion(done, SERVER_ROLE), '');
});

test('open interviews ask the bare count unit before generating', () => {
  const history = [
    assistantTurn('Start here.', ['What mattered most or was measured most closely in this role?']),
    { role: 'user', content: 'Sales volume, customer satisfaction. Per shift, 15-25 depending on the day' },
    assistantTurn('Volume helps.', ['How did that compare with a typical server?']),
    { role: 'user', content: 'I was one of the better servers with better sections during busy nights.' },
  ];
  const next = finalizeInterviewTurn(
    {
      message: 'We have enough detail to write your four bullets. Press Generate 4 bullets below when you are ready.',
      questions: [],
      readyToGenerate: true,
    },
    history,
    { discovery: true, role: SERVER_ROLE },
  );
  assert.equal(next.readyToGenerate, false);
  assert.equal(next.questions.length <= 2, true);
  assert.equal(
    next.questions.some((question) => /15-25 per shift/.test(question) && /tables, guests, or covers/.test(question)),
    true,
  );
});

test('interview prompt and timeout stay aligned with wrap-up and fallback reserve', () => {
  assert.match(INTERVIEW_SYSTEM, /bare count or range with no unit noun/);
  assert.match(INTERVIEW_SYSTEM, /wrap it up/);
  assert.equal(INTERVIEW_ATTEMPT_CAP_MS, 16 * 1000);
  const route = readFileSync(new URL('../../app/api/resume-builder/interview/route.js', import.meta.url), 'utf8');
  assert.match(route, /attemptModels/);
  assert.match(route, /attemptLatencies/);
  assert.match(route, /callLatencyMs: \[\]/);
});

test('changed polish files contain no em dash, en dash, or interpunct', () => {
  const files = [
    'lib/resume-builder/interview-state.js',
    'lib/resume-builder/interview-flow.js',
    'lib/resume-builder/prompts.js',
    'lib/resume-builder/client-fetch.js',
    'lib/resume-builder/interview-deadline.js',
    'app/api/resume-builder/interview/route.js',
    'app/resume-builder/ResumeBuilderApp.js',
    'app/resume-builder/resume-builder.css',
    'lib/resume-builder/interview-polish.test.mjs',
    'lib/resume-builder/client-fetch.test.mjs',
  ];
  for (const file of files) {
    const text = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
    assert.equal(text.includes('\u2014'), false, file);
    assert.equal(text.includes('\u2013'), false, file);
    assert.equal(text.includes('\u00B7'), false, file);
  }
});
