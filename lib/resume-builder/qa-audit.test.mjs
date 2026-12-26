import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseCookies } from './auth.js';
import {
  compactBulletNumbers,
  expandBannedShorthand,
  hasBannedShorthand,
  hasThirdPersonCandidate,
  repeatedMetricAcrossBullets,
  sanitizeBullet,
} from './bullets.js';
import { extractResumeFile } from './extract.js';
import { PRIMARY_ATTEMPT_TIMEOUT_MS, PRIMARY_CALL_TIMEOUT_MS } from './generate.js';
import {
  INTERVIEW_ATTEMPT_CAP_MS,
  INTERVIEW_MIN_BUDGET_MS,
  INTERVIEW_ROUTE_DEADLINE_MS,
  interviewCallBudget,
} from './interview-deadline.js';
import {
  fallbackInterviewTurn,
  finalizeInterviewTurn,
  shouldCloseInterview,
  shouldShortCircuitDiscoveryExtraRound,
} from './interview-flow.js';
import {
  canCloseFromUserDoneSignal,
  discoveryExtraRoundQuestions,
  discoveryPeerRankStillOpen,
  discoveryTenureTrainingStillOpen,
  assistantAskedPeerStanding,
  peerStandingEstablished,
  userMentionedTenure,
  userSignaledDone,
} from './interview-state.js';
import { inferRoleType } from './roles.js';
import { GENERATE_SYSTEM, INTERVIEW_SYSTEM, REVISE_SYSTEM } from './prompts.js';
import { replaceBrandPunctuation } from './punctuation.js';

function assistantTurn(lead, questions) {
  const content = [lead, questions.join('\n')].filter(Boolean).join('\n\n');
  return { role: 'assistant', content, lead, questions };
}

function fileFromBytes(name, type, bytes) {
  const buffer = bytes instanceof Uint8Array ? bytes : new TextEncoder().encode(String(bytes));
  return {
    name,
    type,
    size: buffer.byteLength,
    async arrayBuffer() {
      return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    },
  };
}

test('interview route deadline helper budgets remaining time and skips late retries', () => {
  const startedAt = 1_000_000;
  const deadline = startedAt + INTERVIEW_ROUTE_DEADLINE_MS;
  const first = interviewCallBudget(deadline, startedAt);
  assert.equal(first.remaining, 52000);
  assert.equal(first.budgetMs, 52000);
  assert.equal(first.attemptTimeoutMs, INTERVIEW_ATTEMPT_CAP_MS);
  assert.equal(first.skipRetry, false);

  const late = interviewCallBudget(deadline, startedAt + 41000);
  assert.equal(late.remaining, 11000);
  assert.equal(late.budgetMs, 11000);
  assert.equal(late.attemptTimeoutMs, 11000);
  assert.equal(late.skipRetry, true);

  const tiny = interviewCallBudget(deadline, startedAt + 50000);
  assert.equal(tiny.remaining, 2000);
  assert.equal(tiny.budgetMs, INTERVIEW_MIN_BUDGET_MS);
  assert.equal(tiny.skipRetry, true);

  const route = readFileSync(new URL('../../app/api/resume-builder/interview/route.js', import.meta.url), 'utf8');
  assert.match(route, /deadline = startedAt \+ INTERVIEW_ROUTE_DEADLINE_MS/);
  assert.match(route, /interviewCallBudget\(deadline\)/);
  assert.match(route, /skipRetry/);
  assert.match(route, /latencyMs: Date.now\(\) - startedAt/);
  assert.match(route, /callLatencyMs: \[\]/);
  assert.match(route, /shouldShortCircuitDiscoveryExtraRound/);
  assert.match(route, /attemptModels/);
  assert.equal(INTERVIEW_ATTEMPT_CAP_MS, 16 * 1000);
});

test('sparse no-numbers and wrap-up phrases close without the catch-all dead-end', () => {
  for (const phrase of [
    'Nothing else I can add.',
    'nothing else to share',
    "That's everything, wrap it up",
    "that's it",
    'good to go',
    'ready to generate',
  ]) {
    assert.equal(userSignaledDone(phrase), true, phrase);
  }

  const scratchHistory = [
    assistantTurn('Start here.', ['What mattered most or was measured most closely in this role?']),
    {
      role: 'user',
      content: "I don't know any numbers. I just onboarded new software clients and answered support escalations.",
    },
    assistantTurn('Understood.', ['What other result should we capture?']),
    { role: 'user', content: 'Nothing else I can add.' },
  ];
  assert.equal(canCloseFromUserDoneSignal(scratchHistory, { discovery: true }), true);
  assert.equal(shouldCloseInterview(scratchHistory, { discovery: true }), true);
  const closed = finalizeInterviewTurn(
    {
      message: 'One more.',
      questions: ['What measurable result from this role is still missing a number or comparison?'],
      readyToGenerate: false,
    },
    scratchHistory,
    { discovery: true, role: { title: 'Customer Success Manager', startedFromScratch: true, originalBullets: [] } },
  );
  assert.equal(closed.readyToGenerate, true);
  assert.deepEqual(closed.questions, []);

  const pastedHistory = [
    assistantTurn('Start here.', ['What mattered most or was measured most closely in this role?']),
    { role: 'user', content: "That's everything, wrap it up" },
  ];
  assert.equal(canCloseFromUserDoneSignal(pastedHistory, { discovery: false }), true);
  const pastedClosed = fallbackInterviewTurn(
    { questions: [], slots: [] },
    pastedHistory,
    { discovery: false, role: { title: 'Retail Store Manager', originalBullets: ['Ran the floor'] } },
  );
  assert.equal(pastedClosed.readyToGenerate, true);
});

test('HR stays HR while duration hr still expands', () => {
  assert.equal(
    expandBannedShorthand('Partnered with HR to onboard 12 new hires across 3 regional offices.'),
    'Partnered with HR to onboard 12 new hires across 3 regional offices.',
  );
  assert.equal(expandBannedShorthand('HR department'), 'HR department');
  assert.equal(hasBannedShorthand('Partnered with HR to onboard 12 new hires.'), false);
  assert.equal(expandBannedShorthand('Worked 40hr/wk on the floor.'), 'Worked 40 hours/wk on the floor.');
  assert.equal(expandBannedShorthand('Covered a 2 hr shift.'), 'Covered a 2-hour shift.');
  assert.equal(sanitizeBullet('Partnered with HR to onboard 12 new hires across 3 regional offices.'), 'Partnered with HR to onboard 12 new hires across 3 regional offices.');
});

test('bartender rank and Site Manager peer asks are recognized without re-asking', () => {
  const bartenderHistory = [
    assistantTurn('Start here.', ['What mattered most or was measured most closely in this role?']),
    { role: 'user', content: 'I was top 1 of 10 bartenders on weekend nights.' },
  ];
  assert.equal(peerStandingEstablished(bartenderHistory, { title: 'Bartender' }), true);

  const siteAskHistory = [
    assistantTurn('Start here.', [
      'What mattered most or was measured most closely in this role?',
      'Roughly how many other Site Managers were on those jobs, and how did you rank amongst them?',
    ]),
    { role: 'user', content: 'Safety and schedule mattered most.' },
    assistantTurn('Thanks.', ['Did you keep a zero-incident streak?']),
    { role: 'user', content: 'We kept jobs moving and passed inspections.' },
  ];
  assert.equal(assistantAskedPeerStanding(siteAskHistory), true);
  const afterAsk = siteAskHistory.slice(0, 2);
  const next = finalizeInterviewTurn(
    {
      message: 'Safety is useful. I still need the peer comparison.',
      questions: [
        'Roughly how many other Site Managers were on those jobs?',
        'How did you perform or rank amongst them?',
      ],
      readyToGenerate: false,
    },
    afterAsk,
    { discovery: true, role: { title: 'Site Manager', startedFromScratch: true, originalBullets: [] } },
  );
  assert.equal(next.questions.some((question) => /how many other Site Managers/i.test(question)), false);
});

test('generate primary attempt timeout stays below the 46s budget', () => {
  assert.equal(PRIMARY_ATTEMPT_TIMEOUT_MS, 21 * 1000);
  assert.equal(PRIMARY_CALL_TIMEOUT_MS, 46 * 1000);
  assert.equal(PRIMARY_ATTEMPT_TIMEOUT_MS < PRIMARY_CALL_TIMEOUT_MS, true);
});

test('corrupt PDF and DOCX uploads return a 400-class damaged-file error', async () => {
  const pdf = await extractResumeFile(fileFromBytes('broken.pdf', 'application/pdf', '%PDF-1.4\nthis is not a real pdf'));
  assert.equal(typeof pdf.error, 'string');
  assert.match(pdf.error, /damaged or unreadable|not a valid PDF|scanned image|Paste/);
  if (/damaged or unreadable/.test(pdf.error)) {
    assert.equal(pdf.error, 'That file appears damaged or unreadable. Export a fresh PDF or DOCX, or paste the text.');
  }

  const docxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01, 0x02, 0x03]);
  const docx = await extractResumeFile(fileFromBytes('broken.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', docxBytes));
  assert.equal(docx.error, 'That file appears damaged or unreadable. Export a fresh PDF or DOCX, or paste the text.');
});

test('malformed percent cookies do not throw in parseCookies', () => {
  const cookies = parseCookies('theme=%; tssc_rb_session=abc123; other=ok');
  assert.equal(cookies.theme, '%');
  assert.equal(cookies.tssc_rb_session, 'abc123');
  assert.equal(cookies.other, 'ok');
});

test('role dates count as tenure and a casual earlier not sure does not kill the T2 extra round', () => {
  const role = {
    title: 'Server',
    dates: '2021-2024',
    startedFromScratch: true,
    originalBullets: [],
  };
  const history = [
    assistantTurn('Start here.', ['What mattered most or was measured most closely in this role?']),
    { role: 'user', content: 'Not sure, maybe guest volume. Per shift I handled 15-25 tables.' },
    assistantTurn('Volume helps.', ['How did that compare with a typical server?']),
    { role: 'user', content: 'I was one of the better servers with better sections during busy nights.' },
  ];
  assert.equal(userMentionedTenure(history, role), true);
  assert.equal(discoveryTenureTrainingStillOpen(history, role), true);
  assert.equal(discoveryPeerRankStillOpen(history, role), true);
  const extra = discoveryExtraRoundQuestions(history, role);
  assert.equal(extra.length >= 1, true);
});

test('T2 discovery extra round short-circuits before another Grok call', () => {
  const role = {
    title: 'Server',
    dates: '',
    startedFromScratch: true,
    originalBullets: [],
    roleType: 'non-sales',
  };
  const history = [
    assistantTurn('Start here.', [
      'What mattered most or was measured most closely in this role?',
      'On a typical shift, about how many tables or covers did you handle?',
    ]),
    { role: 'user', content: 'Sales volume, customer satisfaction. Per shift, 15-25 depending on the day' },
    assistantTurn('Next I need how those were tracked.', [
      'How was customer satisfaction tracked?',
      'Did you upsell appetizers, drinks, or desserts?',
    ]),
    {
      role: 'user',
      content:
        'per shift: $1,500 - $2,500\nI was one of the better servers with better sections during busy nights\nI got a record company tip of $900 on one shift',
    },
  ];
  assert.equal(shouldShortCircuitDiscoveryExtraRound(history, { discovery: true, role }), true);
  const next = finalizeInterviewTurn(
    { message: '', questions: [], readyToGenerate: false, slots: [] },
    history,
    { discovery: true, role },
  );
  assert.equal(next.readyToGenerate, false);
  assert.equal(next.questions.length >= 1, true);
  assert.equal(next.questions.length <= 2, true);
});

test('Service Manager appointments and Store Manager revenue stay non-sales', () => {
  assert.equal(inferRoleType('Service Manager', ['Completed 100+ hours of appointments each month.']), 'non-sales');
  assert.equal(inferRoleType('Store Manager', ['Grew store revenue by improving conversion.']), 'non-sales');
  assert.equal(inferRoleType('Account Executive', ['Closed 12 deals.']), 'sales');
});

test('proper-noun spelled numbers, third-person nouns, and en dashes stay intact', () => {
  assert.equal(compactBulletNumbers('Four Seasons'), 'Four Seasons');
  assert.equal(compactBulletNumbers('Five Guys'), 'Five Guys');
  assert.equal(hasThirdPersonCandidate('Led closing duties as the supervisor'), true);
  assert.equal(hasThirdPersonCandidate('Trained the technician on the new POS'), true);
  assert.equal(replaceBrandPunctuation('Handled 15\u201325 covers'), 'Handled 15-25 covers');
  assert.equal(sanitizeBullet('Handled 15\u201325 covers on peak nights.'), 'Handled 15-25 covers on peak nights.');
});

test('generation prompts keep distinct metrics and avoid guessed labels', () => {
  for (const prompt of [GENERATE_SYSTEM, REVISE_SYSTEM]) {
    assert.match(prompt, /Never repeat the same figure/);
    assert.match(prompt, /Do not add unstated qualifiers/);
    assert.match(prompt, /guessing "sales"/);
  }
  assert.match(INTERVIEW_SYSTEM, /nothing else I can add/);
  assert.match(INTERVIEW_SYSTEM, /wrap it up/);
  assert.deepEqual(
    repeatedMetricAcrossBullets([
      'Grew weekly sales to $1.8K.',
      'Held $1.8K in weekly sales.',
      'Averaged $1.8K each week.',
      'Trained 4 new servers.',
    ]),
    ['$1.8K'],
  );
});
