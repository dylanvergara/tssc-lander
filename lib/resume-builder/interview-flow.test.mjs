import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  buildInterviewUserPayload,
  finalizeInterviewTurn,
  formatInterviewTranscript,
  shouldCloseInterview,
} from './interview-flow.js';
import { INTERVIEW_SYSTEM } from './prompts.js';
import { normalizeHistory } from './roles.js';

const ROLE = {
  id: 'hostrole1',
  company: 'Harbor Grill',
  title: 'Host',
  dates: '2024',
  roleType: 'non-sales',
  originalBullets: ['Seated guests and managed the waitlist'],
  context: '',
  startedFromScratch: false,
};

const FIRST_QUESTIONS = [
  'What specific actions led to the good online reviews?',
  'How did you earn the better shifts from your manager?',
];

const METRIC_QUESTIONS = [
  'How many tables or guests did you typically seat on a busy weekend night?',
  'What was the average wait time you reduced during peak periods?',
];

function assistantTurn(lead, questions) {
  const content = [lead, questions.map((item, index) => `${index + 1}. ${item}`).join('\n')].filter(Boolean).join('\n\n');
  return { role: 'assistant', content, lead, questions };
}

function shortAnswerHistory() {
  return [
    assistantTurn("Let's capture the results side.", FIRST_QUESTIONS),
    { role: 'user', content: 'Great service\nGreat service as well, being on time and accountable' },
    assistantTurn("Let's lock in the measurable wins.", METRIC_QUESTIONS),
    { role: 'user', content: '50\n10 min' },
  ];
}

test('assistant questions stay in the history sent to Grok after short answers', () => {
  const history = normalizeHistory(shortAnswerHistory());
  const payload = buildInterviewUserPayload({
    role: ROLE,
    history,
    discovery: false,
    turnRules: 'Ask only for missing facts.',
  });
  const sent = JSON.stringify(payload);

  for (const question of METRIC_QUESTIONS) {
    assert.equal(history[2].content.includes(question), true, question);
    assert.equal(sent.includes(question), true, question);
  }
  assert.equal(sent.includes('50'), true);
  assert.equal(sent.includes('10 min'), true);
  assert.match(payload.transcript, /How many tables or guests did you typically seat/);
  assert.match(payload.transcript, /User turn 4:\n50\n10 min/);
  assert.match(payload.instruction, /Never re-ask/);
  assert.equal(payload.instruction.includes('Ask 2-3 new questions'), false);
});

test('questions stored beside a lead-only assistant turn are folded into history', () => {
  const history = normalizeHistory([
    {
      role: 'assistant',
      content: "Let's lock in the measurable wins.",
      lead: "Let's lock in the measurable wins.",
      questions: METRIC_QUESTIONS,
    },
    { role: 'user', content: '50\n10 min' },
  ]);
  assert.equal(history[0].content.includes(METRIC_QUESTIONS[0]), true);
  assert.equal(history[0].content.includes(METRIC_QUESTIONS[1]), true);
  const transcript = formatInterviewTranscript(history);
  assert.equal(transcript.includes(METRIC_QUESTIONS[0]), true);
  assert.equal(transcript.includes('50\n10 min'), true);
});

test('a repeated guest-count question is dropped after the user already answered', () => {
  const history = normalizeHistory(shortAnswerHistory());
  assert.equal(shouldCloseInterview(history), false);
  const next = finalizeInterviewTurn(
    {
      message: 'One more detail to round out the story.',
      questions: ['How many total guests did you seat on a typical busy weekend night?'],
      readyToGenerate: false,
    },
    history,
  );
  assert.deepEqual(next.questions, []);
  assert.equal(next.readyToGenerate, true);
});

test('the interview closes when the user says they already answered', () => {
  const history = normalizeHistory([
    ...shortAnswerHistory(),
    assistantTurn('One more detail to round out the story.', [
      'How many total guests did you seat on a typical busy weekend night?',
    ]),
    { role: 'user', content: 'I just told you? 50' },
  ]);
  assert.equal(shouldCloseInterview(history), true);
  const closed = finalizeInterviewTurn(
    {
      message: "Let's wrap up the impact details.",
      questions: METRIC_QUESTIONS,
      readyToGenerate: false,
    },
    history,
  );
  assert.equal(closed.readyToGenerate, true);
  assert.deepEqual(closed.questions, []);
});

test('the interview never continues past 3 user replies', () => {
  const history = normalizeHistory([
    assistantTurn('Start here.', ['What did you do each shift?']),
    { role: 'user', content: 'Seated guests' },
    assistantTurn('A bit more.', ['How many guests on a busy night?']),
    { role: 'user', content: 'About 50' },
    assistantTurn('Last detail.', ['Any wait time you cut?']),
    { role: 'user', content: 'About 10 min' },
  ]);
  assert.equal(shouldCloseInterview(history), true);
  const closed = finalizeInterviewTurn(
    {
      message: 'One more.',
      questions: ['How many total guests did you seat?'],
      readyToGenerate: false,
    },
    history,
  );
  assert.equal(closed.readyToGenerate, true);
  assert.deepEqual(closed.questions, []);
});

test('interview prompt tells Grok to map short answers and never re-ask', () => {
  assert.match(INTERVIEW_SYSTEM, /Read the entire conversation history carefully/);
  assert.match(INTERVIEW_SYSTEM, /NEVER re-ask a question the user already answered/);
  assert.match(INTERVIEW_SYSTEM, /2 or 3 user turns/);
  assert.equal(INTERVIEW_SYSTEM.includes('\u2014'), false);
  assert.equal(INTERVIEW_SYSTEM.includes('\u00B7'), false);
});

test('user chat bubbles wrap inside the container', () => {
  const css = readFileSync(new URL('../../app/resume-builder/resume-builder.css', import.meta.url), 'utf8');
  assert.match(css, /\.rb-bubble\s*\{[^}]*overflow-wrap:\s*anywhere/s);
  assert.match(css, /\.rb-bubble\s*\{[^}]*min-width:\s*0/s);
  assert.match(css, /\.rb-bubble--user\s*\{[^}]*margin-left:\s*auto/s);
  assert.match(css, /\.rb-chat\s*\{[^}]*min-width:\s*0/s);
});
