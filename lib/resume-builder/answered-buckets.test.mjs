import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ensureFittedPeriod } from './fit.js';
import { produceFittedBullets } from './generate.js';
import { finalizeInterviewTurn } from './interview-flow.js';
import { seedInterviewSlots, slotsReadyToGenerate } from './interview-state.js';
import { bulletFitsOneLine, measureBulletWidthPx } from './measure.js';
import { INTERVIEW_SYSTEM } from './prompts.js';

const ROOFING = {
  title: 'Roofing Sales Rep',
  company: 'Summit Roofing',
  roleType: 'sales',
  originalBullets: ['Sold roof replacements', 'Managed the sales pipeline'],
  context: '',
  startedFromScratch: false,
};

function assistantTurn(lead, questions) {
  const content = [lead, questions.join('\n')].filter(Boolean).join('\n\n');
  return { role: 'assistant', content, lead, questions };
}

const RANK_AND_QUOTA_HISTORY = [
  assistantTurn('Start with ranking and quota.', [
    'Where did you rank on the team, and over what time period?',
    'What quota or KPI did you hit, and by how much?',
  ]),
  { role: 'user', content: 'I was the top rep of 4 and hit 150% of quota.' },
];

function coveredSlots() {
  return [1, 2, 3, 4].map((id) => ({
    sourceBullet: `Accomplishment ${id}`,
    metricStatus: 'known',
    big3Status: 'known',
    covered: true,
  }));
}

test('structured slots start uncovered from pasted bullets', () => {
  const slots = seedInterviewSlots(ROOFING);
  assert.equal(slots.length, 4);
  assert.equal(slots[0].sourceBullet, 'Sold roof replacements');
  assert.equal(slots[0].metricStatus, 'missing');
  assert.equal(slotsReadyToGenerate(slots), false);
});

test('the interview keeps Grok follow-up questions instead of regex bucket deletion', () => {
  const next = finalizeInterviewTurn(
    {
      message: 'Ranking and quota are clear. Close rate is still open.',
      questions: ['What was your close rate or conversion rate, and over what time period?'],
      readyToGenerate: false,
      slots: seedInterviewSlots(ROOFING),
    },
    RANK_AND_QUOTA_HISTORY,
    { role: ROOFING },
  );
  assert.equal(next.readyToGenerate, false);
  assert.deepEqual(next.questions, ['What was your close rate or conversion rate, and over what time period?']);
});

test('readyToGenerate stays false until slots have real substance', () => {
  const next = finalizeInterviewTurn(
    {
      message: 'We have enough detail. Press Generate 4 bullets below.',
      questions: [],
      readyToGenerate: true,
      slots: seedInterviewSlots(ROOFING),
    },
    RANK_AND_QUOTA_HISTORY,
    { role: ROOFING },
  );
  assert.equal(next.readyToGenerate, false);
  assert.equal(next.needsRetry, true);
});

test('readyToGenerate is allowed when all 4 slots are covered', () => {
  const next = finalizeInterviewTurn(
    {
      message: 'We have enough detail. Press Generate 4 bullets below.',
      questions: [],
      readyToGenerate: true,
      slots: coveredSlots(),
    },
    RANK_AND_QUOTA_HISTORY,
    { role: ROOFING },
  );
  assert.equal(next.readyToGenerate, true);
  assert.deepEqual(next.questions, []);
});

test('generated bullets consistently end with a period and fit 555px', async () => {
  const grok = async () => ({
    bullets: [
      'Ranked top rep of 4 and hit 150% of quota on roofing sales',
      'Closed 18 replacements a month with a 32% close rate',
      'Averaged $14K per roof replacement across the territory',
      'Earned 22 five-star reviews and 9 customer referrals',
    ],
  });
  const produced = await produceFittedBullets({
    role: ROOFING,
    history: RANK_AND_QUOTA_HISTORY,
    grok,
  });
  const fitted = produced.bullets;
  assert.equal(fitted.length, 4);
  for (const bullet of fitted) {
    assert.equal(bullet.text.endsWith('.'), true, bullet.text);
    assert.equal(bulletFitsOneLine(bullet.text), true, `${Math.round(measureBulletWidthPx(bullet.text))}px ${bullet.text}`);
    assert.equal(measureBulletWidthPx(bullet.text) <= 555, true, bullet.text);
    assert.equal(bullet.fits, true);
    assert.equal(bullet.overflow, false);
  }
  assert.equal(ensureFittedPeriod('Hit 150% of quota').endsWith('.'), true);
});

test('interview prompt forbids re-asking answered questions and keeps pasted bullets in view', () => {
  assert.match(INTERVIEW_SYSTEM, /Never re-ask a question the user already answered/);
  assert.match(INTERVIEW_SYSTEM, /read role.originalBullets/);
  assert.match(INTERVIEW_SYSTEM, /Never ask "What were your core day-to-day responsibilities\?"/);
  assert.match(INTERVIEW_SYSTEM, /metricStatus/);
  assert.match(INTERVIEW_SYSTEM, /big3Status/);
  assert.match(INTERVIEW_SYSTEM, /how many other people held the same position/);
  assert.match(INTERVIEW_SYSTEM, /ranked amongst them/);
  assert.equal(INTERVIEW_SYSTEM.includes('\u2014'), false);
  assert.equal(INTERVIEW_SYSTEM.includes('\u00B7'), false);
});

test('step 4 can return to the interview and step 3 can jump back to bullets', () => {
  const app = readFileSync(new URL('../../app/resume-builder/ResumeBuilderApp.js', import.meta.url), 'utf8');
  assert.match(app, /Back to interview/);
  assert.match(app, /Back to bullets/);
  assert.match(app, /stripInterviewQuestionNumbering/);
  assert.match(app, /Bullets updated/);
  assert.match(app, /submitBulletFeedback/);
  assert.match(app, /function backToInterview/);
  assert.match(app, /setReadyToGenerate\(false\)/);
  assert.match(app, /setStep\('interview'\)/);
  assert.equal(app.includes('\u2014'), false);
  assert.equal(app.includes('\u00B7'), false);
});
