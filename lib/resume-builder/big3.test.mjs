import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canSkipMissingBenchmark,
  hasAmbiguousTimePeriod,
  hasBig3Context,
  missingInterviewGaps,
  preservesComparativeContext,
  roleAwareFallbackQuestions,
  shouldAskForEstimate,
} from './big3.js';
import { fallbackInterviewQuestions, finalizeInterviewTurn } from './interview-flow.js';
import { GENERATE_SYSTEM, INTERVIEW_SYSTEM, REVISE_SYSTEM } from './prompts.js';

const HOST = {
  title: 'Host',
  company: 'Harbor Grill',
  roleType: 'non-sales',
  originalBullets: ['Seated guests and managed the waitlist'],
  context: '',
  startedFromScratch: false,
};

test('ambiguous hours without a cadence are flagged', () => {
  assert.equal(hasAmbiguousTimePeriod('I did 100+ hours of scheduled work'), true);
  assert.equal(hasAmbiguousTimePeriod('I did 100+ hours of scheduled work each week'), false);
});

test('Big 3 context is detected from rank, quota, or industry comparisons', () => {
  assert.equal(hasBig3Context('Ranked #1 of 12 reps'), true);
  assert.equal(hasBig3Context('Hit 135% of quota'), true);
  assert.equal(hasBig3Context('Did 2x industry average'), true);
  assert.equal(hasBig3Context('Seated guests on busy nights'), false);
});

test('a host fallback never asks what they sold, built, or managed', () => {
  const questions = roleAwareFallbackQuestions(HOST, true);
  assert.equal(questions.some((question) => /sold, build, or manage/i.test(question)), false);
  assert.equal(questions.some((question) => /guests|hosts|restaurant/i.test(question)), true);
});

test('missing Big 3 context blocks an early readyToGenerate turn', () => {
  const history = [
    {
      role: 'assistant',
      content: 'What did you do each shift?\n\n1. What did you do each shift?',
    },
    { role: 'user', content: 'Seated guests and kept the waitlist moving.' },
  ];
  const next = finalizeInterviewTurn(
    {
      message: 'We have enough detail. Press Generate 4 bullets below.',
      questions: [],
      readyToGenerate: true,
    },
    history,
    { role: HOST },
  );
  assert.equal(next.readyToGenerate, false);
  assert.equal(next.questions.length >= 1, true);
  assert.equal(next.questions.some((question) => /sold, build, or manage/i.test(question)), false);
});

test('unknown numbers get one estimate prompt before the interview gives up', () => {
  const history = [
    {
      role: 'assistant',
      content: 'Where did you rank on the team?\n\n1. Where did you rank on the team?',
    },
    { role: 'user', content: "I don't know" },
  ];
  assert.equal(shouldAskForEstimate(history), true);
  const gaps = missingInterviewGaps({ title: 'Account Executive', roleType: 'sales' }, history);
  assert.equal(gaps.some((question) => /best honest estimate or range/i.test(question)), true);

  const afterEstimateAsk = [
    ...history,
    {
      role: 'assistant',
      content:
        'Estimates are fine.\n\n1. Roughly what would your best honest estimate or range be for that ranking, target, or comparison?',
    },
    { role: 'user', content: 'I have no way to estimate that' },
  ];
  assert.equal(shouldAskForEstimate(afterEstimateAsk), false);
  assert.equal(canSkipMissingBenchmark(afterEstimateAsk), true);
});

test('comparative review share is preserved when a rewrite keeps the numbers', () => {
  assert.equal(
    preservesComparativeContext(
      'Earned 50 named 5-star Google reviews of the company total of 300',
      'Earned 50 named 5-star Google reviews, 50 of 300 total dealership reviews',
    ),
    true,
  );
  assert.equal(
    preservesComparativeContext(
      'Earned 50 of 300 total dealership 5-star reviews',
      'Earned named 5-star Google reviews by greeting every guest',
    ),
    false,
  );
});

test('interview and generate prompts encode Big 3, estimate-once, and the descriptive fallback', () => {
  for (const prompt of [INTERVIEW_SYSTEM, GENERATE_SYSTEM, REVISE_SYSTEM]) {
    assert.match(prompt, /Always push first for quantified, Big 3 contextualized/);
    assert.match(prompt, /ONLY default to descriptive or limited-detail/);
    assert.match(prompt, /numbers tell a weak/);
    assert.match(prompt, /genuinely no creative way to quantify/);
    assert.equal(prompt.includes('\u2014'), false);
    assert.equal(prompt.includes('\u00B7'), false);
  }
  assert.match(INTERVIEW_SYSTEM, /Roughly what would your best honest estimate or range be/);
  assert.match(INTERVIEW_SYSTEM, /do NOT immediately give up and skip it/);
  assert.match(INTERVIEW_SYSTEM, /100\+ hours of scheduled work/);
  assert.match(INTERVIEW_SYSTEM, /coached reps/);
  assert.match(INTERVIEW_SYSTEM, /Never ask a restaurant host/);
  assert.equal(fallbackInterviewQuestions([], HOST, true).some((question) => /sold, build, or manage/i.test(question)), false);
});
