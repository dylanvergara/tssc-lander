import assert from 'node:assert/strict';
import test from 'node:test';
import {
  interviewLead,
  normalizeInterviewTurn,
  splitInterviewQuestions,
  stripInterviewQuestionNumbering,
} from './interview-turn.js';
import { GENERATE_SYSTEM, INTERVIEW_SYSTEM, REVISE_SYSTEM } from './prompts.js';

test('leading question numbers are stripped, including doubled prefixes', () => {
  assert.equal(
    stripInterviewQuestionNumbering('1. What were your main day-to-day responsibilities in this role?'),
    'What were your main day-to-day responsibilities in this role?',
  );
  assert.equal(
    stripInterviewQuestionNumbering('1. 1. What were your main day-to-day responsibilities in this role?'),
    'What were your main day-to-day responsibilities in this role?',
  );
  assert.equal(stripInterviewQuestionNumbering('2) Where did you rank?'), 'Where did you rank?');
  assert.equal(stripInterviewQuestionNumbering('3: How was that measured?'), 'How was that measured?');
  assert.deepEqual(
    splitInterviewQuestions([
      '1. 1. What were your main day-to-day responsibilities in this role?',
      '2. 2. What mattered most or was measured most closely in this role?',
    ]),
    [
      'What were your main day-to-day responsibilities in this role?',
      'What mattered most or was measured most closely in this role?',
    ],
  );
});

test('multiple questions split onto separate items', () => {
  const questions = splitInterviewQuestions([
    'What did you sell each week?\n2. Where did you rank last quarter?',
    'How many deals closed, and what was the quota?',
  ]);
  assert.deepEqual(questions, [
    'What did you sell each week?',
    'Where did you rank last quarter?',
    'How many deals closed, and what was the quota?',
  ]);
});

test('a numbered question list inside the message becomes separate questions', () => {
  const turn = normalizeInterviewTurn({
    message: 'A couple details will make this stronger.\n1. Roughly how many calls did you make each week?\n2. About how much revenue did you close each month?',
    questions: [],
    readyToGenerate: false,
  });
  assert.equal(turn.message, 'A couple details will make this stronger.');
  assert.deepEqual(turn.questions, [
    'Roughly how many calls did you make each week?',
    'About how much revenue did you close each month?',
  ]);
});

test('an unnumbered question inside the message is still extracted', () => {
  const turn = normalizeInterviewTurn({
    message: 'One last detail. How many guests did you seat on a busy night?',
    questions: [],
    readyToGenerate: false,
  });
  assert.deepEqual(turn.questions, ['How many guests did you seat on a busy night?']);
});

test('two questions in one sentence land on separate lines', () => {
  assert.deepEqual(splitInterviewQuestions(['What was weekly volume? Where did you rank last quarter?']), [
    'What was weekly volume?',
    'Where did you rank last quarter?',
  ]);
});

test('lead drops a line that repeats the question list', () => {
  const questions = ['What was your weekly volume?', 'Where did you rank?'];
  const lead = interviewLead('What was your weekly volume? Where did you rank?', questions);
  assert.equal(lead, '');
});

test('lead drops a paraphrased duplicate of questions[0]', () => {
  const questions = ['What mattered most or was measured most closely in this role?'];
  const lead = interviewLead('What mattered most or was measured most closely?', questions);
  assert.equal(lead, '');
});

test('interview and bullet prompts frame a top performer and allow ranges', () => {
  for (const prompt of [INTERVIEW_SYSTEM, GENERATE_SYSTEM, REVISE_SYSTEM]) {
    assert.match(prompt, /top performer/);
    assert.match(prompt, /weak|modest/);
    assert.equal(prompt.includes('\u2014'), false);
    assert.equal(prompt.includes('\u00B7'), false);
  }
  assert.match(INTERVIEW_SYSTEM, /own string in the questions array/);
  assert.match(INTERVIEW_SYSTEM, /What mattered most or was measured most closely in this role/);
  assert.match(INTERVIEW_SYSTEM, /Never number the questions/);
  assert.match(GENERATE_SYSTEM, /Implied first-person past tense/);
  assert.match(GENERATE_SYSTEM, /the rep/);
  assert.match(GENERATE_SYSTEM, /75 to 86 characters|75-86/);
  assert.match(INTERVIEW_SYSTEM, /Estimates and ranges are fine/);
  assert.match(INTERVIEW_SYSTEM, /Always push first for quantified detail/);
  assert.match(INTERVIEW_SYSTEM, /Push back ONCE for an estimate/);
  assert.match(INTERVIEW_SYSTEM, /top percentile/);
  assert.match(INTERVIEW_SYSTEM, /paid trainer/);
  assert.match(INTERVIEW_SYSTEM, /NEVER re-ask something the user already said they cannot measure/);
  assert.match(GENERATE_SYSTEM, /Always push first for quantified Big 3 bullets/);
  assert.match(GENERATE_SYSTEM, /NEVER echo casual conversational phrasing/);
  assert.match(GENERATE_SYSTEM, /\$1\.5K-\$2\.5K/);
  assert.match(REVISE_SYSTEM, /Promoted to paid server trainer/);
  assert.match(GENERATE_SYSTEM, /\$30K-\$50K monthly/);
  assert.match(GENERATE_SYSTEM, /10\+ weekly/);
});
