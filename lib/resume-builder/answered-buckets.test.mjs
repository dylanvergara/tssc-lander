import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  answeredInterviewBuckets,
  dropAnsweredBucketQuestions,
  pendingEstimateNudge,
  questionReasksAnsweredBucket,
} from './answered-buckets.js';
import { ensureFittedPeriod } from './fit.js';
import { produceFittedBullets } from './generate.js';
import { finalizeInterviewTurn } from './interview-flow.js';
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
  const content = [lead, questions.map((item, index) => `${index + 1}. ${item}`).join('\n')].filter(Boolean).join('\n\n');
  return { role: 'assistant', content, lead, questions };
}

const RANK_AND_QUOTA_HISTORY = [
  assistantTurn('Start with ranking and quota.', [
    'Where did you rank on the team, and over what time period?',
    'What quota or KPI did you hit, and by how much?',
  ]),
  { role: 'user', content: 'I was the top rep of 4 and hit 150% of quota.' },
];

test('top rep of 4 and 150% of quota mark team ranking and quota as answered', () => {
  const answered = answeredInterviewBuckets(ROOFING, RANK_AND_QUOTA_HISTORY);
  assert.equal(answered.has('team_ranking'), true);
  assert.equal(answered.has('quota_or_kpi_attainment'), true);
});

test('reworded team ranking and KPI questions are treated as already answered', () => {
  assert.equal(
    questionReasksAnsweredBucket(
      'How did your performance compare with the rest of the sales team?',
      ROOFING,
      RANK_AND_QUOTA_HISTORY,
    ),
    true,
  );
  assert.equal(
    questionReasksAnsweredBucket('What was your KPI attainment for the year?', ROOFING, RANK_AND_QUOTA_HISTORY),
    true,
  );
  assert.deepEqual(
    dropAnsweredBucketQuestions(
      [
        'How did your performance amongst the team look last year?',
        'How did you do versus quota or KPI attainment?',
        'What was your close rate or conversion rate, and over what time period?',
      ],
      ROOFING,
      RANK_AND_QUOTA_HISTORY,
    ),
    ['What was your close rate or conversion rate, and over what time period?'],
  );
});

test('the interview does not re-ask ranking or quota after those buckets are answered', () => {
  const next = finalizeInterviewTurn(
    {
      message: 'A couple more comparisons.',
      questions: [
        'How did your performance compare with the rest of the team?',
        'What percent of quota or KPI attainment did you finish at?',
      ],
      readyToGenerate: false,
    },
    RANK_AND_QUOTA_HISTORY,
    { role: ROOFING },
  );
  assert.equal(next.readyToGenerate, false);
  assert.equal(next.questions.some((question) => /rank|team|quota|kpi|attainment/i.test(question)), false);
  assert.equal(next.questions.length >= 1, true);
  assert.equal(
    next.questions.some((question) => /close rate|conversion|deal size|revenue|review|referral|volume|train|coach/i.test(question)),
    true,
  );
});

test('readyToGenerate stays false until there is enough material for 4 distinct bullets', () => {
  const next = finalizeInterviewTurn(
    {
      message: 'We have enough detail. Press Generate 4 bullets below.',
      questions: [],
      readyToGenerate: true,
    },
    RANK_AND_QUOTA_HISTORY,
    { role: ROOFING },
  );
  assert.equal(next.readyToGenerate, false);
  assert.equal(next.questions.length >= 1, true);
  assert.equal(next.questions.some((question) => /rank|quota|kpi/i.test(question)), false);
});

test('an unsure answer gets an immediate estimate nudge on the next turn', () => {
  const history = [
    assistantTurn('One metric.', ['What was your close rate or conversion rate, and over what time period?']),
    { role: 'user', content: 'I am not sure' },
  ];
  const nudge = pendingEstimateNudge(ROOFING, history);
  assert.equal(nudge.length, 1);
  assert.match(nudge[0], /best honest estimate or range/);
  const next = finalizeInterviewTurn(
    {
      message: 'What was monthly revenue?',
      questions: ['What was your average deal size or monthly revenue, and over what time period?'],
      readyToGenerate: false,
    },
    history,
    { role: ROOFING },
  );
  assert.equal(next.questions.some((question) => /best honest estimate or range/i.test(question)), true);

  const afterNudge = [
    ...history,
    assistantTurn('Estimates and ranges are totally fine.', nudge),
    { role: 'user', content: 'Around 30%' },
  ];
  assert.deepEqual(pendingEstimateNudge(ROOFING, afterNudge), []);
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
  const fitted = await produceFittedBullets({
    role: ROOFING,
    history: RANK_AND_QUOTA_HISTORY,
    grok,
  });
  assert.equal(fitted.length, 4);
  for (const bullet of fitted) {
    assert.equal(bullet.text.endsWith('.'), true, bullet.text);
    assert.equal(bulletFitsOneLine(bullet.text), true, `${Math.round(measureBulletWidthPx(bullet.text))}px ${bullet.text}`);
    assert.equal(measureBulletWidthPx(bullet.text) <= 555, true, bullet.text);
  }
  assert.equal(ensureFittedPeriod('Hit 150% of quota').endsWith('.'), true);
});

test('a process improvement answer marks coaching or leadership as answered', () => {
  const history = [
    ...RANK_AND_QUOTA_HISTORY,
    assistantTurn('What changed in how you ran the week?', [
      'What did you change about appointments or follow-up work?',
    ]),
    {
      role: 'user',
      content:
        'implemented streamlined processes, including no appts on Friday strictly for pipeline management and closing follow ups',
    },
  ];
  const answered = answeredInterviewBuckets(ROOFING, history);
  assert.equal(answered.has('coaching_or_leadership'), true);
  assert.equal(
    questionReasksAnsweredBucket(
      'What specific process improvements or training did you implement to boost results?',
      ROOFING,
      history,
    ),
    true,
  );
  assert.deepEqual(
    dropAnsweredBucketQuestions(
      [
        'What specific process improvements or training did you implement to boost results?',
        'What was your close rate or conversion rate, and over what time period?',
      ],
      ROOFING,
      history,
    ),
    ['What was your close rate or conversion rate, and over what time period?'],
  );
});

test('the interview does not re-ask process improvements after that bucket is answered', () => {
  const history = [
    ...RANK_AND_QUOTA_HISTORY,
    assistantTurn('What changed in how you ran the week?', [
      'What did you change about appointments or follow-up work?',
    ]),
    {
      role: 'user',
      content:
        'implemented streamlined processes, including no appts on Friday strictly for pipeline management and closing follow ups',
    },
  ];
  const next = finalizeInterviewTurn(
    {
      message: 'One more process detail.',
      questions: ['What specific process improvements or training did you implement to boost results?'],
      readyToGenerate: false,
    },
    history,
    { role: ROOFING },
  );
  assert.equal(
    next.questions.some((question) => /process improvements or training did you implement/i.test(question)),
    false,
  );
  assert.equal(next.questions.some((question) => /train|coach|process/i.test(question)), false);
});

test('interview prompt forbids re-asking answered ranking and quota buckets', () => {
  assert.match(INTERVIEW_SYSTEM, /NEVER ask another variation of team ranking/);
  assert.match(INTERVIEW_SYSTEM, /NEVER ask another variation of quota or KPI attainment/);
  assert.match(INTERVIEW_SYSTEM, /NEVER ask another variation of process improvements, training, or coaching/);
  assert.match(INTERVIEW_SYSTEM, /close rate or conversion rate/);
  assert.match(INTERVIEW_SYSTEM, /On the next turn, prompt them once/);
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
  assert.match(app, /setStep\('interview'\)/);
  assert.equal(app.includes('\u2014'), false);
  assert.equal(app.includes('\u00B7'), false);
});
