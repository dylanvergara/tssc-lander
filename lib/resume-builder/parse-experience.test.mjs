import assert from 'node:assert/strict';
import test from 'node:test';
import { buildParseUserMessage, resolveParsedRoles } from './parse-experience.js';
import { normalizeRole } from './roles.js';

const SCREENSHOT = `Set 10 appointments a week with cold calls.
Use numbers, percentages, rankings to show how you had impressive output (sales, savings, efficiency, etc)
Describe it all as if you're explaining to a child how this was impressive (use data for reference)
Compare your results to the results of others, your quota, and company records.`;

const SCREENSHOT_BULLETS = [
  'Set 10 appointments a week with cold calls.',
  'Use numbers, percentages, rankings to show how you had impressive output (sales, savings, efficiency, etc)',
  "Describe it all as if you're explaining to a child how this was impressive (use data for reference)",
  'Compare your results to the results of others, your quota, and company records.',
];

test('screenshot paste with a job title becomes one sales role when Grok returns nothing', () => {
  const roles = resolveParsedRoles({
    grokRoles: [],
    text: SCREENSHOT,
    titleHint: 'Business Development Rep',
  });
  assert.equal(roles.length, 1);
  assert.equal(roles[0].title, 'Business Development Rep');
  assert.equal(roles[0].company, '');
  assert.equal(roles[0].dates, '');
  assert.equal(roles[0].roleType, 'sales');
  assert.equal(roles[0].startedFromScratch, false);
  assert.deepEqual(roles[0].originalBullets, SCREENSHOT_BULLETS);
});

test('bare bullets with no title stay one editable role instead of an empty parse', () => {
  const roles = resolveParsedRoles({
    grokRoles: [],
    text: SCREENSHOT,
    titleHint: '',
  });
  assert.equal(roles.length, 1);
  assert.equal(roles[0].title, '');
  assert.equal(roles[0].roleType, 'sales');
  assert.deepEqual(roles[0].originalBullets, SCREENSHOT_BULLETS);
});

test('a leading title line is inferred when the job title field is blank', () => {
  const roles = resolveParsedRoles({
    grokRoles: [],
    text: `Account Executive
Closed 120% of quota with outbound calls.
Ranked 2 of 15 reps on the team.`,
    titleHint: '',
  });
  assert.equal(roles.length, 1);
  assert.equal(roles[0].title, 'Account Executive');
  assert.deepEqual(roles[0].originalBullets, [
    'Closed 120% of quota with outbound calls.',
    'Ranked 2 of 15 reps on the team.',
  ]);
});

test('bullet markers are stripped and a repeated title line is not kept as a bullet', () => {
  const roles = resolveParsedRoles({
    grokRoles: [],
    text: `Business Development Rep
• Set 10 appointments a week with cold calls.
- Compare your results to the results of others, your quota, and company records.`,
    titleHint: 'Business Development Rep',
  });
  assert.deepEqual(roles[0].originalBullets, [
    'Set 10 appointments a week with cold calls.',
    'Compare your results to the results of others, your quota, and company records.',
  ]);
});

test('a single job title overrides only when Grok found one role', () => {
  const roles = resolveParsedRoles({
    grokRoles: [
      {
        company: '',
        title: '',
        dates: '',
        roleType: 'sales',
        originalBullets: SCREENSHOT_BULLETS,
      },
    ],
    text: SCREENSHOT,
    titleHint: 'Business Development Rep',
  });
  assert.equal(roles.length, 1);
  assert.equal(roles[0].title, 'Business Development Rep');
  assert.deepEqual(roles[0].originalBullets, SCREENSHOT_BULLETS);
});

test('multi-job resumes keep each parsed job and ignore the single-job title', () => {
  const roles = resolveParsedRoles({
    grokRoles: [
      {
        company: 'Acme',
        title: 'Account Executive',
        dates: '2022-2024',
        roleType: 'sales',
        originalBullets: ['Closed 120% of quota.'],
      },
      {
        company: 'Northwind',
        title: 'Operations Manager',
        dates: '2020-2022',
        roleType: 'non-sales',
        originalBullets: ['Cut onboarding time by 30%.'],
      },
    ],
    text: 'Acme Account Executive 2022-2024 Closed 120% of quota. Northwind Operations Manager 2020-2022 Cut onboarding time by 30%.',
    titleHint: 'Business Development Rep',
  });
  assert.equal(roles.length, 2);
  assert.equal(roles[0].title, 'Account Executive');
  assert.equal(roles[0].company, 'Acme');
  assert.deepEqual(roles[0].originalBullets, ['Closed 120% of quota.']);
  assert.equal(roles[1].title, 'Operations Manager');
  assert.equal(roles[1].company, 'Northwind');
  assert.equal(roles[1].roleType, 'non-sales');
});

test('a single parsed job with no bullets gets the pasted lines back', () => {
  const roles = resolveParsedRoles({
    grokRoles: [
      {
        company: 'Acme',
        title: 'Account Executive',
        dates: '2021-2023',
        roleType: 'sales',
        originalBullets: [],
      },
    ],
    text: SCREENSHOT,
    titleHint: '',
  });
  assert.equal(roles.length, 1);
  assert.equal(roles[0].title, 'Account Executive');
  assert.equal(roles[0].company, 'Acme');
  assert.equal(roles[0].dates, '2021-2023');
  assert.equal(roles[0].startedFromScratch, false);
  assert.deepEqual(roles[0].originalBullets, SCREENSHOT_BULLETS);
});

test('section headers alone are still rejected when no job title was supplied', () => {
  const roles = resolveParsedRoles({
    grokRoles: [],
    text: 'Education\nSkills\nSummary\nAwards\nProjects',
    titleHint: '',
  });
  assert.deepEqual(roles, []);
});

test('normalizeRole keeps a bullet-only job and drops an empty one', () => {
  const kept = normalizeRole({
    company: '',
    title: '',
    originalBullets: ['Closed 40 deals a month.'],
  });
  assert.ok(kept);
  assert.equal(kept.title, '');
  assert.deepEqual(kept.originalBullets, ['Closed 40 deals a month.']);
  assert.equal(normalizeRole({ company: '', title: '', originalBullets: [] }), null);
});

test('the parse prompt tells Grok the supplied title applies to a single job only', () => {
  const message = buildParseUserMessage(SCREENSHOT, 'Business Development Rep');
  assert.match(message, /^Job Position Title: Business Development Rep/);
  assert.match(message, /multiple distinct jobs/);
  assert.match(message, /Set 10 appointments a week/);
  assert.equal(buildParseUserMessage(SCREENSHOT, '   '), SCREENSHOT);
});
