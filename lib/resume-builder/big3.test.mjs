import assert from 'node:assert/strict';
import test from 'node:test';
import {
  hasAmbiguousTimePeriod,
  hasBig3Context,
  preservesComparativeContext,
  preservesMeasurementUnits,
} from './big3.js';
import { GENERATE_SYSTEM, INTERVIEW_SYSTEM, REVISE_SYSTEM } from './prompts.js';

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

test('hours of appointments cannot be rewritten as service appointments', () => {
  assert.equal(
    preservesMeasurementUnits(
      'Completed 100+ hours of appointments each week',
      'Completed 100+ hours of appointments each week.',
    ),
    true,
  );
  assert.equal(
    preservesMeasurementUnits(
      'Completed 100+ hours of appointments each week',
      'Completed 100+ service appts each week.',
    ),
    false,
  );
});

test('interview and generate prompts encode Big 3, estimate-once, and the descriptive fallback', () => {
  for (const prompt of [INTERVIEW_SYSTEM, GENERATE_SYSTEM, REVISE_SYSTEM]) {
    assert.match(prompt, /Always push first for quantified/);
    assert.match(prompt, /ONLY default to descriptive or limited-detail|Only fall back to limited detail/);
    assert.match(prompt, /weak/);
    assert.match(prompt, /no creative way to quantify/);
    assert.equal(prompt.includes('\u2014'), false);
    assert.equal(prompt.includes('\u00B7'), false);
  }
  assert.match(INTERVIEW_SYSTEM, /estimate to the best of their ability/);
  assert.match(INTERVIEW_SYSTEM, /Never invent metrics/);
  assert.match(INTERVIEW_SYSTEM, /Never ask a restaurant host what they sold/);
  assert.match(GENERATE_SYSTEM, /100\+ hours of appointments/);
  assert.match(GENERATE_SYSTEM, /Never mix targets with actuals/);
});
