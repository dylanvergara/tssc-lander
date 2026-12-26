import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  FALLBACK_CATCH_ALL_QUESTION,
  INTERVIEW_USER_TURN_CAP,
  ONE_JOB_INTERVIEW_RULE,
  READY_TO_GENERATE_MESSAGE,
  buildInterviewUserPayload,
  fallbackInterviewTurn,
  finalizeInterviewTurn,
  formatInterviewTranscript,
  interviewTurnNeedsRetry,
  questionsRepeat,
  shouldCloseInterview,
} from './interview-flow.js';
import { GENERATE_SYSTEM, INTERVIEW_SYSTEM, REVISE_SYSTEM } from './prompts.js';
import { RESUME_BUILDER_LIMITS } from './limits.js';
import { historyForRole, normalizeHistory } from './roles.js';
import {
  PEER_COUNT_QUESTION,
  PEER_STANDING_QUESTION,
  TENURE_QUESTION,
  TENURE_TRAINING_QUESTION,
  TRAINING_QUESTION,
  discoveryExtraRoundQuestions,
  discoveryMetricAccomplishments,
  remainingEstimateGaps,
  seedInterviewSlots,
  userSaidCannotMeasure,
  userSignaledDone,
} from './interview-state.js';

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
  const content = [lead, questions.join('\n')].filter(Boolean).join('\n\n');
  return { role: 'assistant', content, lead, questions };
}

function coveredSlots() {
  return [1, 2, 3, 4].map((id) => ({
    sourceBullet: `Accomplishment ${id}`,
    metricStatus: 'known',
    big3Status: 'known',
    covered: true,
  }));
}

function assertAskOrGenerate(turn) {
  if (turn.readyToGenerate) {
    assert.deepEqual(turn.questions, []);
    assert.match(turn.message, /Generate 4 bullets/);
    return;
  }
  assert.equal(turn.questions.length >= 1, true);
  for (const question of turn.questions) {
    assert.equal(question.endsWith('?'), true, question);
  }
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
  assert.equal(payload.originalBullets[0], ROLE.originalBullets[0]);
  assert.equal(Array.isArray(payload.slots), true);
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

test('an exact repeated question is dropped after the user already answered', () => {
  const history = normalizeHistory(shortAnswerHistory());
  assert.equal(shouldCloseInterview(history), false);
  const next = finalizeInterviewTurn(
    {
      message: 'Let us pin down the remaining result.',
      questions: [METRIC_QUESTIONS[0], 'How did that wait time compare with a typical night?'],
      readyToGenerate: false,
      slots: seedInterviewSlots(ROLE),
    },
    history,
    { role: ROLE },
  );
  assert.equal(next.questions.includes(METRIC_QUESTIONS[0]), false);
  assert.equal(next.questions.some((question) => /typical night/i.test(question)), true);
  assertAskOrGenerate(next);
});

test('saying I just told you does not auto-close the interview', () => {
  const history = normalizeHistory([
    ...shortAnswerHistory(),
    assistantTurn('One more detail to round out the story.', [
      'How many total guests did you seat on a typical busy weekend night?',
    ]),
    { role: 'user', content: 'I just told you? 50' },
  ]);
  assert.equal(shouldCloseInterview(history), false);
  const next = finalizeInterviewTurn(
    {
      message: 'Thanks, I have the guest count. One more comparison will help.',
      questions: ['How did 50 guests compare with a typical busy night?'],
      readyToGenerate: false,
      slots: seedInterviewSlots(ROLE),
    },
    history,
    { role: ROLE },
  );
  assert.equal(next.readyToGenerate, false);
  assert.equal(next.questions.length >= 1, true);
});

function thinReplyHistory(userReplies) {
  const history = [assistantTurn('Start here.', ['What did you do each shift?'])];
  for (let index = 0; index < userReplies; index += 1) {
    history.push({ role: 'user', content: `Reply ${index + 1}` });
    if (index < userReplies - 1) {
      history.push(assistantTurn('A bit more.', [`What else should we know about shift ${index + 1}?`]));
    }
  }
  return history;
}

test('the interview can continue after 3 user replies when quality detail is still missing', () => {
  const history = normalizeHistory(thinReplyHistory(3));
  assert.equal(shouldCloseInterview(history), false);
  const next = finalizeInterviewTurn(
    {
      message: 'That helps. I still need the result that mattered most.',
      questions: ['What measurable result came from those shifts?'],
      readyToGenerate: false,
      slots: seedInterviewSlots(ROLE),
    },
    history,
  );
  assert.equal(next.readyToGenerate, false);
  assert.deepEqual(next.questions, ['What measurable result came from those shifts?']);
});

test('the interview can finish early when Grok already has enough quality detail', () => {
  const history = normalizeHistory([
    assistantTurn('Start here.', ['Where did you rank, and how did that compare with quota?']),
    {
      role: 'user',
      content:
        'Ranked #1 of 12 reps and hit 135% of quota last quarter. Closed 18 deals a month with a 32% close rate and $40K average deal size.',
    },
  ]);
  assert.equal(shouldCloseInterview(history), false);
  const next = finalizeInterviewTurn(
    {
      message: 'We have enough honest detail to write the four bullets. Generate them when you are ready.',
      questions: [],
      readyToGenerate: true,
      slots: coveredSlots(),
    },
    history,
    { role: { title: 'Account Executive', roleType: 'sales', originalBullets: ['Closed deals'] } },
  );
  assert.equal(next.readyToGenerate, true);
  assert.deepEqual(next.questions, []);
  assert.equal(next.message, READY_TO_GENERATE_MESSAGE);
  assertAskOrGenerate(next);
});

test('the interview closes when the user says they have no more details', () => {
  const history = normalizeHistory([
    ...thinReplyHistory(2),
    assistantTurn('One more detail.', ['What measurable result came from those shifts?']),
    { role: 'user', content: "that's all I have, generate now" },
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

test('the interview closes only at the emergency safety ceiling', () => {
  assert.equal(INTERVIEW_USER_TURN_CAP, 8);
  const history = normalizeHistory(thinReplyHistory(INTERVIEW_USER_TURN_CAP));
  assert.equal(history.filter((turn) => turn.role === 'user').length, INTERVIEW_USER_TURN_CAP);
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

test('history keeps enough turns for the emergency interview ceiling', () => {
  assert.equal(RESUME_BUILDER_LIMITS.maxInterviewTurns >= INTERVIEW_USER_TURN_CAP, true);
  const history = normalizeHistory(thinReplyHistory(INTERVIEW_USER_TURN_CAP));
  assert.equal(history.at(-1).content, `Reply ${INTERVIEW_USER_TURN_CAP}`);
});

test('a bare assistant statement never returns readyToGenerate false with empty questions after retry handling', () => {
  const history = normalizeHistory(shortAnswerHistory());
  const bare = {
    message: 'One last detail to strengthen the bullets.',
    questions: [],
    readyToGenerate: false,
  };
  assert.equal(interviewTurnNeedsRetry(bare, history), true);
  const next = finalizeInterviewTurn(bare, history, { role: ROLE });
  assert.equal(next.readyToGenerate, false);
  assert.equal(next.questions.length >= 1, true);
  assert.equal(next.questions.includes(PEER_COUNT_QUESTION), true);
  assert.equal(next.questions.includes(PEER_STANDING_QUESTION), true);
});

test('pasted-bullet turn 1 reads original bullets and never asks generic responsibilities', () => {
  const payload = buildInterviewUserPayload({
    role: {
      title: 'Roofing Sales Rep',
      roleType: 'sales',
      originalBullets: ['Sold roofs', 'Managed a pipeline of homeowners'],
    },
    history: [],
    discovery: false,
  });
  assert.match(payload.instruction, /Read role.originalBullets/);
  assert.match(payload.instruction, /Never ask "What were your core day-to-day responsibilities\?"/);
  assert.match(payload.instruction, /What mattered most or was measured most closely in this role/);
  assert.deepEqual(payload.originalBullets, ['Sold roofs', 'Managed a pipeline of homeowners']);

  const next = finalizeInterviewTurn(
    {
      message: 'Let us start with the day-to-day work.',
      questions: ['What were your main day-to-day responsibilities in this role?'],
      readyToGenerate: false,
    },
    [],
    { role: { title: 'Roofing Sales Rep', roleType: 'sales', originalBullets: ['Sold roofs'] }, discovery: false },
  );
  assert.equal(
    next.questions.some((question) => /What mattered most or was measured most closely in this role\?/.test(question)),
    true,
  );
  assert.equal(next.questions.some((question) => /day-to-day responsibilities/i.test(question)), false);
  assert.equal(next.questions.every((question) => !/^\d+[\.\)\-:]/.test(question)), true);
});

test('a later job starts with empty history and the same interview depth as a single-job session', () => {
  const firstJobHistory = normalizeHistory([
    assistantTurn('Let us start with this host role.', FIRST_QUESTIONS),
    { role: 'user', content: 'I seated guests and kept the waitlist moving.' },
    assistantTurn('Thanks, that helps.', METRIC_QUESTIONS),
    { role: 'user', content: 'About 50 tables and 10 min waits.' },
  ]);
  const leaked = [
    ...firstJobHistory.map((turn) => ({ ...turn, roleId: ROLE.id })),
    { role: 'user', content: 'This belongs to the first job only.', roleId: ROLE.id },
  ];
  const secondRole = {
    id: 'salesrole2',
    company: 'Summit Roofing',
    title: 'Roofing Sales Rep',
    dates: '2023',
    roleType: 'sales',
    originalBullets: ['Sold residential roofs'],
    context: '',
    startedFromScratch: false,
  };

  const isolated = historyForRole(leaked, secondRole.id);
  assert.deepEqual(isolated, []);
  assert.equal(shouldCloseInterview(isolated), false);

  const firstPayload = buildInterviewUserPayload({
    role: ROLE,
    history: [],
    discovery: false,
    turnRules: 'Ask only for missing facts.',
  });
  const secondPayload = buildInterviewUserPayload({
    role: secondRole,
    history: isolated,
    discovery: false,
    turnRules: 'Ask only for missing facts.',
  });

  assert.equal(firstPayload.userTurns, 0);
  assert.equal(secondPayload.userTurns, 0);
  assert.equal(secondPayload.independentInterview, true);
  assert.equal(secondPayload.history.length, 0);
  assert.equal(secondPayload.transcript, '');
  assert.match(secondPayload.instruction, /Start the interview for this role/);
  assert.match(secondPayload.instruction, /What mattered most or was measured most closely in this role/);
  assert.match(secondPayload.instruction, /same thorough interview depth as a single-job session/);
  assert.match(secondPayload.instruction, /Never shorten, rush, skip discovery, or wrap up early because other jobs may remain/);
  assert.equal(secondPayload.instruction.includes(ONE_JOB_INTERVIEW_RULE), true);
  assert.equal(firstPayload.instruction.includes('same thorough interview depth as a single-job session'), true);
  assert.equal(JSON.stringify(secondPayload).includes('About 50 tables'), false);
  assert.equal(JSON.stringify(secondPayload).includes('first job only'), false);
});

test('interview prompt never shortens a later role when multiple jobs exist', () => {
  assert.match(INTERVIEW_SYSTEM, /Interview only this one role/);
  assert.match(INTERVIEW_SYSTEM, /same interview depth/);
  assert.match(INTERVIEW_SYSTEM, /Never shorten, rush, skip discovery, or set readyToGenerate early because other jobs may exist/);
  assert.match(INTERVIEW_SYSTEM, /Never use facts, answers, messages, or turn counts from any other job/);
  assert.match(INTERVIEW_SYSTEM, /If history is empty, start a brand new interview for this role/);
  assert.equal(INTERVIEW_SYSTEM.includes('\u2014'), false);
  assert.equal(INTERVIEW_SYSTEM.includes('\u00B7'), false);
});

test('the UI finishes one job completely and starts the next job with a fresh interview', () => {
  const app = readFileSync(new URL('../../app/resume-builder/ResumeBuilderApp.js', import.meta.url), 'utf8');
  const interviewRoute = readFileSync(new URL('../../app/api/resume-builder/interview/route.js', import.meta.url), 'utf8');
  assert.match(app, /function historyForCurrentRole/);
  assert.match(app, /function resetCurrentJobUi/);
  assert.match(app, /await askInterview\(nextRole, \[\]\)/);
  assert.match(app, /interviewHistory: \[\]/);
  assert.match(app, /Finish each job completely before the next interview starts/);
  assert.match(app, /This conversation is only about this job/);
  assert.match(app, /The next job\s+gets its own full interview/);
  assert.match(app, /Save this job and start the next interview/);
  assert.match(app, /Finish the 4 bullets for this job before moving on/);
  assert.equal(app.includes('askInterview(roles[nextIndex], history)'), false);
  assert.match(interviewRoute, /historyForRole\(parsed\.body\.history, role\.id\)/);
  assert.match(interviewRoute, /same thorough interview depth as a single-job session/);
  assert.equal(app.includes('\u2014'), false);
  assert.equal(app.includes('\u00B7'), false);
  assert.equal(interviewRoute.includes('\u2014'), false);
  assert.equal(interviewRoute.includes('\u00B7'), false);
});

test('interview prompt tells Grok to map short answers and never re-ask', () => {
  assert.match(INTERVIEW_SYSTEM, /Read the full conversation/);
  assert.match(INTERVIEW_SYSTEM, /Never re-ask a question the user already answered/);
  assert.match(INTERVIEW_SYSTEM, /Keep interviewing until all 4 slots have real substance/);
  assert.match(INTERVIEW_SYSTEM, /Always push first for quantified detail/);
  assert.match(INTERVIEW_SYSTEM, /estimate to the best of their ability/);
  assert.match(INTERVIEW_SYSTEM, /Never send a standalone statement with no question/);
  assert.match(INTERVIEW_SYSTEM, /press Generate 4 bullets below/);
  assert.match(INTERVIEW_SYSTEM, /What mattered most or was measured most closely in this role/);
  assert.match(INTERVIEW_SYSTEM, /Never say "one last question"/);
  assert.equal(INTERVIEW_SYSTEM.includes('2 or 3 user turns'), false);
  assert.equal(INTERVIEW_SYSTEM.includes('3-reply cap') || INTERVIEW_SYSTEM.includes('no 3-reply cap'), true);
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

const DISCOVERY_ROLE = {
  id: 'bondoc1',
  company: 'Bondoc Roofing',
  title: 'Roofing Sales Rep',
  dates: '2023',
  roleType: 'sales',
  originalBullets: [],
  context: '',
  startedFromScratch: true,
};

function discoveryHistory() {
  return normalizeHistory([
    assistantTurn('Let us start with what mattered most.', [
      'What mattered most or was measured most closely in this role?',
    ]),
    { role: 'user', content: 'First-review claims approval mattered most. I hit 85%.' },
    assistantTurn('That approval rate is useful. Next I need the comparison.', [
      'How did your 85% first-review claims approval compare to team averages or industry norms?',
    ]),
    { role: 'user', content: 'Team average was about 70%, and industry norms were closer to 65%.' },
    assistantTurn('Good comparison. I still need another measurable result.', [
      'What other measurable result from inspections or referrals should we capture?',
    ]),
    { role: 'user', content: 'I knocked 60-80 doors daily, booked 12-15 inspections weekly, and generated 14 referrals worth $260K.' },
  ]);
}

test('discovery interview drops a repeated question and a near-duplicate already asked', () => {
  const history = discoveryHistory();
  const next = finalizeInterviewTurn(
    {
      message: 'Let us stay with the approval comparison.',
      questions: [
        'How did your 85% first-review claims approval compare to team averages or industry norms?',
        'How did that 85% first-review claims approval compare with team averages?',
      ],
      readyToGenerate: false,
      slots: seedInterviewSlots(DISCOVERY_ROLE),
    },
    history,
    { role: DISCOVERY_ROLE, discovery: true },
  );
  assert.equal(
    next.questions.some((question) => /85% first-review claims approval compare/i.test(question)),
    false,
  );
});

test('user saying that is everything after factual turns unlocks Generate 4 bullets', () => {
  const history = normalizeHistory([
    ...discoveryHistory(),
    assistantTurn('Understood, that covers the key details for this role.', [
      'What else should we capture about the results that mattered most in this role?',
    ]),
    { role: 'user', content: 'That is everything important for this role.' },
  ]);
  assert.equal(shouldCloseInterview(history), true);
  const closed = finalizeInterviewTurn(
    {
      message: 'Understood, that covers the key details for this role.',
      questions: ['What else should we capture about the results that mattered most in this role?'],
      readyToGenerate: false,
    },
    history,
    { role: DISCOVERY_ROLE, discovery: true },
  );
  assert.equal(closed.readyToGenerate, true);
  assert.deepEqual(closed.questions, []);
  assert.equal(closed.message, 'Press Generate 4 bullets below when you are ready.');
});

test('frustration phrases never auto-close the interview', () => {
  const history = normalizeHistory([
    ...discoveryHistory(),
    { role: 'user', content: 'as I just told you' },
  ]);
  assert.equal(shouldCloseInterview(history), false);
});

test('done signals on the first factual turn do not unlock generate for discovery', () => {
  const history = normalizeHistory([
    assistantTurn('Start here.', ['What mattered most or was measured most closely in this role?']),
    { role: 'user', content: "That's everything." },
  ]);
  assert.equal(shouldCloseInterview(history, { discovery: true }), false);
});

test('pasted done signals can close after the first user turn', () => {
  const history = normalizeHistory([
    assistantTurn('Start here.', ['What mattered most or was measured most closely in this role?']),
    { role: 'user', content: "That's everything, wrap it up" },
  ]);
  assert.equal(shouldCloseInterview(history, { discovery: false }), true);
});

test('discovery coverage of 4 metric accomplishments marks the role ready', () => {
  const history = normalizeHistory([
    ...discoveryHistory(),
    assistantTurn('One more volume detail.', ['How many roofs did you sell each month?']),
    { role: 'user', content: 'I sold 8-10 roofs a month and ranked #1 of 6 reps.' },
  ]);
  const next = finalizeInterviewTurn(
    {
      message: 'I can keep going if you want.',
      questions: ['What else should we capture about the results that mattered most in this role?'],
      readyToGenerate: false,
      slots: seedInterviewSlots(DISCOVERY_ROLE),
    },
    history,
    { role: DISCOVERY_ROLE, discovery: true },
  );
  assert.equal(next.readyToGenerate, true);
  assert.deepEqual(next.questions, []);
  assert.match(next.message, /Generate 4 bullets/);
});

test('duplicate leftover questions with solid discovery coverage ask peer standing instead of filler', () => {
  const history = discoveryHistory();
  const next = finalizeInterviewTurn(
    {
      message: 'Understood, that covers the key details for this role.',
      questions: [
        'How did your 85% first-review claims approval compare to team averages or industry norms?',
        'What else should we capture about the results that mattered most in this role?',
      ],
      readyToGenerate: false,
      slots: seedInterviewSlots(DISCOVERY_ROLE),
    },
    history,
    { role: DISCOVERY_ROLE, discovery: true },
  );
  assert.equal(next.readyToGenerate, false);
  assert.equal(next.questions.includes(PEER_COUNT_QUESTION), true);
  assert.equal(next.questions.includes(PEER_STANDING_QUESTION), true);
  assert.equal(next.questions.includes('What else should we capture about the results that mattered most in this role?'), false);
});

test('duplicate leftover questions close once peer count and standing are already in history', () => {
  const history = normalizeHistory([
    ...discoveryHistory(),
    assistantTurn('That volume helps. I still need the peer comparison.', [
      PEER_COUNT_QUESTION,
      PEER_STANDING_QUESTION,
    ]),
    { role: 'user', content: 'There were 8 reps and I ranked #2.' },
  ]);
  const next = finalizeInterviewTurn(
    {
      message: 'Understood, that covers the key details for this role.',
      questions: [
        'How did your 85% first-review claims approval compare to team averages or industry norms?',
        'What else should we capture about the results that mattered most in this role?',
      ],
      readyToGenerate: false,
      slots: seedInterviewSlots(DISCOVERY_ROLE),
    },
    history,
    { role: DISCOVERY_ROLE, discovery: true },
  );
  assert.equal(next.readyToGenerate, true);
  assert.deepEqual(next.questions, []);
});

const SERVER_ROLE = {
  id: 'serverrole1',
  company: 'Harbor Grill',
  title: 'Server',
  dates: '2021-2024',
  roleType: 'non-sales',
  originalBullets: [],
  context: '',
  startedFromScratch: true,
};

function serverVagueHistory() {
  return normalizeHistory([
    assistantTurn('Let us start with what mattered most.', [
      'What mattered most or was measured most closely in this role?',
    ]),
    { role: 'user', content: 'per shift: $1,500 - $2,500' },
    assistantTurn('That volume is useful. I still need the comparison.', [
      'How many guests did you typically serve on a busy shift?',
    ]),
    { role: 'user', content: 'I was one of the better servers with better sections during busy nights' },
    assistantTurn('Good. Any standout nights?', [
      'What was a typical guest count on those busy nights?',
    ]),
    { role: 'user', content: 'I got a record company tip of $900 on one shift' },
    assistantTurn('A record tip stands out. How consistent were tips?', [
      'How did your tips compare with the rest of the floor?',
    ]),
    { role: 'user', content: 'My tips were in the top percentile always' },
    assistantTurn('That ranking needs a clearer picture. Did the role change over time?', [
      'How long were you in the role?',
    ]),
    { role: 'user', content: 'For 3 years. And yes, I did start training others eventually and would be paid for that' },
  ]);
}

test('vague server answers still need estimate pushback before generate', () => {
  const history = serverVagueHistory();
  const gaps = remainingEstimateGaps(history);
  assert.equal(gaps.includes('rank'), true);
  assert.equal(gaps.includes('achievement'), true);
  assert.equal(gaps.includes('peers'), true);
  const next = finalizeInterviewTurn(
    {
      message: 'We have enough detail to write your four bullets. Press Generate 4 bullets below when you are ready.',
      questions: [],
      readyToGenerate: true,
      slots: coveredSlots(),
    },
    history,
    { role: SERVER_ROLE, discovery: true },
  );
  assert.equal(next.readyToGenerate, false);
  assert.equal(next.questions.includes(PEER_COUNT_QUESTION), true);
  assert.equal(next.questions.includes(PEER_STANDING_QUESTION), true);
});

test('interview prompt asks how many others held the same role and how the user performed amongst them', () => {
  assert.match(INTERVIEW_SYSTEM, /how many other people held the same position/);
  assert.match(INTERVIEW_SYSTEM, /how the user performed or ranked amongst them/);
  assert.match(INTERVIEW_SYSTEM, /BOTH from-scratch discovery and pasted-bullets interviews/);
  assert.match(INTERVIEW_SYSTEM, /solo role/);
  assert.match(INTERVIEW_SYSTEM, /Do NOT repeat the question if they already answered it or said it was a solo role/);
  assert.equal(INTERVIEW_SYSTEM.includes('\u2014'), false);
  assert.equal(INTERVIEW_SYSTEM.includes('\u00B7'), false);
});

function coveredDiscoveryHistoryWithoutPeers() {
  return normalizeHistory([
    ...discoveryHistory(),
    assistantTurn('One more volume detail.', ['How many roofs did you sell each month?']),
    { role: 'user', content: 'I sold 8-10 roofs a month and kept a 32% close rate.' },
  ]);
}

test('coverage helper asks once when peer count and standing are missing', () => {
  const history = coveredDiscoveryHistoryWithoutPeers();
  assert.equal(remainingEstimateGaps(history, DISCOVERY_ROLE).includes('peers'), true);
  const next = finalizeInterviewTurn(
    {
      message: 'We have enough detail to write your four bullets. Press Generate 4 bullets below when you are ready.',
      questions: [],
      readyToGenerate: true,
      slots: coveredSlots(),
    },
    history,
    { role: DISCOVERY_ROLE, discovery: true },
  );
  assert.equal(next.readyToGenerate, false);
  assert.deepEqual(next.questions, [PEER_COUNT_QUESTION, PEER_STANDING_QUESTION]);
});

test('coverage helper allows closing once peer count and standing are answered', () => {
  const history = normalizeHistory([
    ...coveredDiscoveryHistoryWithoutPeers(),
    assistantTurn('One comparison will show how you stood amongst others in the same role.', [
      PEER_COUNT_QUESTION,
      PEER_STANDING_QUESTION,
    ]),
    { role: 'user', content: 'There were 6 reps and I ranked #1.' },
  ]);
  assert.equal(remainingEstimateGaps(history, DISCOVERY_ROLE).includes('peers'), false);
  const next = finalizeInterviewTurn(
    {
      message: 'We have enough detail to write your four bullets. Press Generate 4 bullets below when you are ready.',
      questions: [],
      readyToGenerate: true,
      slots: coveredSlots(),
    },
    history,
    { role: DISCOVERY_ROLE, discovery: true },
  );
  assert.equal(next.readyToGenerate, true);
  assert.deepEqual(next.questions, []);
});

test('coverage helper allows closing once peer standing was already asked', () => {
  const history = normalizeHistory([
    ...coveredDiscoveryHistoryWithoutPeers(),
    assistantTurn('One comparison will show how you stood amongst others in the same role.', [
      PEER_COUNT_QUESTION,
      PEER_STANDING_QUESTION,
    ]),
    { role: 'user', content: 'The close rate stayed around 32%.' },
  ]);
  assert.equal(remainingEstimateGaps(history, DISCOVERY_ROLE).includes('peers'), false);
  const next = finalizeInterviewTurn(
    {
      message: 'We have enough detail to write your four bullets. Press Generate 4 bullets below when you are ready.',
      questions: [],
      readyToGenerate: true,
      slots: coveredSlots(),
    },
    history,
    { role: DISCOVERY_ROLE, discovery: true },
  );
  assert.equal(next.readyToGenerate, true);
  assert.deepEqual(next.questions, []);
});

test('coverage helper allows closing when the user says it was a solo role', () => {
  const history = normalizeHistory([
    ...coveredDiscoveryHistoryWithoutPeers(),
    { role: 'user', content: 'I was the only person in that role.' },
  ]);
  assert.equal(remainingEstimateGaps(history, DISCOVERY_ROLE).includes('peers'), false);
  const next = finalizeInterviewTurn(
    {
      message: 'We have enough detail to write your four bullets. Press Generate 4 bullets below when you are ready.',
      questions: [],
      readyToGenerate: true,
      slots: coveredSlots(),
    },
    history,
    { role: DISCOVERY_ROLE, discovery: true },
  );
  assert.equal(next.readyToGenerate, true);
  assert.deepEqual(next.questions, []);
});

test('coverage helper allows closing when the user cannot estimate peer standing', () => {
  const history = normalizeHistory([
    ...coveredDiscoveryHistoryWithoutPeers(),
    assistantTurn('One comparison will show how you stood amongst others in the same role.', [
      PEER_COUNT_QUESTION,
      PEER_STANDING_QUESTION,
    ]),
    { role: 'user', content: 'I cannot estimate how many others were in that role.' },
  ]);
  assert.deepEqual(remainingEstimateGaps(history, DISCOVERY_ROLE), []);
  const next = finalizeInterviewTurn(
    {
      message: 'We have enough detail to write your four bullets. Press Generate 4 bullets below when you are ready.',
      questions: [],
      readyToGenerate: true,
      slots: coveredSlots(),
    },
    history,
    { role: DISCOVERY_ROLE, discovery: true },
  );
  assert.equal(next.readyToGenerate, true);
  assert.deepEqual(next.questions, []);
});

test('cannot-measure answers clear remaining estimate gaps', () => {
  const history = normalizeHistory([
    ...serverVagueHistory(),
    assistantTurn('One estimate will make the sales number clearer.', [
      'Roughly what did an average server sell per shift?',
    ]),
    { role: 'user', content: 'I cannot estimate those numbers.' },
  ]);
  assert.deepEqual(remainingEstimateGaps(history), []);
});

test('estimate gaps close after the user cannot measure or already estimated', () => {
  const history = normalizeHistory([
    ...serverVagueHistory(),
    assistantTurn('One estimate will make the sales number clearer.', [
      'Roughly what did an average server sell per shift?',
    ]),
    { role: 'user', content: 'Average was about $1,200 per shift. There were about 20 servers and I was usually top 3. I trained about 6 new servers.' },
  ]);
  assert.deepEqual(remainingEstimateGaps(history), []);
});

test('discovery payload tells the model never to repeat questions or use filler catch-alls', () => {
  const payload = buildInterviewUserPayload({
    role: DISCOVERY_ROLE,
    history: discoveryHistory(),
    discovery: true,
  });
  assert.match(payload.instruction, /NEVER repeat any question already asked/);
  assert.match(payload.instruction, /What else should we capture/);
  assert.match(payload.instruction, /readyToGenerate true only after 4 distinct accomplishments have enough benchmarked detail/);
  assert.match(payload.instruction, /how many other people held the same position/);
  assert.equal(payload.askedQuestions.length >= 2, true);
  assert.equal(payload.coveredAccomplishments.length >= 3, true);
  assert.match(INTERVIEW_SYSTEM, /Push back ONCE for an estimate/);
  assert.match(INTERVIEW_SYSTEM, /that's everything/);
  assert.match(INTERVIEW_SYSTEM, /as I just told you/);
  assert.equal(INTERVIEW_SYSTEM.includes('\u2014'), false);
  assert.equal(INTERVIEW_SYSTEM.includes('\u00B7'), false);
});

test('remaining estimate gaps clear after the matching follow-up was asked and answered', () => {
  const history = normalizeHistory([
    assistantTurn('Let us start with volume.', ['What did you sell or serve on a typical shift?']),
    { role: 'user', content: 'per shift: $1,500 - $2,500' },
    assistantTurn('That volume needs a comparison.', [
      'Roughly what did an average server sell per shift?',
    ]),
    { role: 'user', content: 'It depended on the night and the section I was given.' },
    assistantTurn('The ranking is still vague.', [
      'Where did you rank amongst the other servers on the floor?',
    ]),
    { role: 'user', content: 'I was one of the better servers with better sections during busy nights' },
    assistantTurn('Training came up. I need the scope.', [
      'Roughly how many new servers did you train, and for how long?',
    ]),
    { role: 'user', content: 'I did start training others eventually and would be paid for that' },
  ]);
  const gaps = remainingEstimateGaps(history, SERVER_ROLE);
  assert.equal(gaps.includes('benchmark'), false);
  assert.equal(gaps.includes('rank'), false);
  assert.equal(gaps.includes('achievement'), false);
});

test('cannot-measure phrases are recognized', () => {
  for (const phrase of [
    'Nothing that I can measure directly though',
    "I can't think of numbers",
    'no numbers',
    'hard to measure',
    'nothing measurable',
    'cannot think of numbers',
    "don't have exact numbers",
    'no metrics',
    'not tracked',
  ]) {
    assert.equal(userSaidCannotMeasure(phrase), true, phrase);
  }
});

test('natural wrap-up cues count as done signals', () => {
  for (const phrase of ['nothing else really', "that's about it", "that's all", "I think that's it", 'ready']) {
    assert.equal(userSignaledDone(phrase), true, phrase);
  }
  const history = normalizeHistory([
    assistantTurn('Start here.', ['What mattered most or was measured most closely in this role?']),
    { role: 'user', content: 'Safety and keeping jobs on schedule mattered most.' },
    assistantTurn('Good. What else stands out?', ['What other result should we capture from those sites?']),
    { role: 'user', content: 'I coordinated subcontractors and kept inspections moving.' },
    assistantTurn('Understood.', ['Anything else from this role?']),
    { role: 'user', content: "that's about it" },
  ]);
  assert.equal(shouldCloseInterview(history), true);
});

test('asking turns never tell the user to press Generate when not ready', () => {
  const history = normalizeHistory(shortAnswerHistory());
  const next = finalizeInterviewTurn(
    {
      message: 'Press Generate 4 bullets below when you are ready.',
      questions: ['How did that wait time compare with a typical night?'],
      readyToGenerate: false,
      slots: seedInterviewSlots(ROLE),
    },
    history,
    { role: ROLE },
  );
  assert.equal(next.readyToGenerate, false);
  assert.equal(/press generate/i.test(next.message), false);
  assert.equal(next.questions.length >= 1, true);
});

test('fallback never repeats the catch-all and closes instead', () => {
  const history = normalizeHistory([
    ...shortAnswerHistory(),
    assistantTurn('I still need a few concrete facts for this role.', [FALLBACK_CATCH_ALL_QUESTION]),
    { role: 'user', content: 'The guests were happy and the waitlist kept moving.' },
  ]);
  const closed = fallbackInterviewTurn(
    {
      message: 'Press Generate 4 bullets below when you are ready.',
      questions: [],
      readyToGenerate: false,
      slots: seedInterviewSlots(ROLE),
      needsRetry: true,
    },
    history,
    { role: ROLE, discovery: false },
  );
  assert.equal(closed.readyToGenerate, true);
  assert.deepEqual(closed.questions, []);
  assert.match(closed.message, /Generate 4 bullets/);

  const firstFallback = fallbackInterviewTurn(
    {
      message: 'Press Generate 4 bullets below when you are ready.',
      questions: [],
      readyToGenerate: false,
      slots: seedInterviewSlots(ROLE),
      needsRetry: true,
    },
    shortAnswerHistory(),
    { role: ROLE, discovery: false },
  );
  if (!firstFallback.readyToGenerate) {
    assert.equal(firstFallback.questions.includes(FALLBACK_CATCH_ALL_QUESTION) || firstFallback.questions.includes(PEER_COUNT_QUESTION), true);
    assert.equal(/press generate/i.test(firstFallback.message), false);
  }
});

test('qualitative non-sales accomplishments count toward coverage', () => {
  const history = normalizeHistory([
    assistantTurn('Let us start with what mattered most.', [
      'What mattered most or was measured most closely in this role?',
    ]),
    { role: 'user', content: 'Safety oversight mattered most, and we kept a zero-incident record on the site.' },
    assistantTurn('That safety record helps. What else stands out?', [
      'How did you coordinate crews or subcontractors on a typical job?',
    ]),
    { role: 'user', content: 'I coordinated vendor and subcontractor schedules across overlapping trades.' },
    assistantTurn('Good. Any leadership or process wins?', [
      'Were you promoted or asked to train anyone on those sites?',
    ]),
    { role: 'user', content: 'I was promoted to trainer and walked new hires through the site process.' },
    assistantTurn('Training is a strong win. I need the scope, plus peer context.', [
      'Roughly how many new hires did you train, and for how long?',
      PEER_COUNT_QUESTION,
      PEER_STANDING_QUESTION,
    ]),
    { role: 'user', content: 'I trained about 4 new hires. I was the only person in that role on most sites.' },
    assistantTurn('One more accomplishment will round this out.', [
      'What process improvement or inspection result should we capture?',
    ]),
    { role: 'user', content: 'I tightened the inspection checklist and kept punch-list items from stalling turnover.' },
  ]);
  const accomplishments = discoveryMetricAccomplishments(history, {
    title: 'Site Manager',
    company: 'Apex Construction',
    roleType: 'non-sales',
  });
  assert.equal(accomplishments.length >= 4, true);
  const next = finalizeInterviewTurn(
    {
      message: 'I can keep going if you want.',
      questions: ['What else should we capture about the results that mattered most in this role?'],
      readyToGenerate: false,
      slots: seedInterviewSlots({ title: 'Site Manager', roleType: 'non-sales', originalBullets: [] }),
    },
    history,
    {
      role: {
        title: 'Site Manager',
        company: 'Apex Construction',
        roleType: 'non-sales',
        originalBullets: [],
        startedFromScratch: true,
      },
      discovery: true,
    },
  );
  assert.equal(next.readyToGenerate, true);
  assert.deepEqual(next.questions, []);
});

test('Server from scratch with cannot-measure answers reaches generate without looping', () => {
  const history = normalizeHistory([
    assistantTurn('Let us start with what mattered most for this Server role.', [
      'What mattered most or was measured most closely in this role?',
      'On a typical dinner shift, about how many covers or tables did you handle?',
    ]),
    { role: 'user', content: 'Guest experience mattered most. I usually ran a peak dinner section.' },
    assistantTurn('Peak dinner sections are useful. Next I need volume and comparison.', [
      'About how much did you sell per shift, and how did that compare with other servers?',
    ]),
    { role: 'user', content: 'per shift: $1,500 - $2,500' },
    assistantTurn('That sales range is a start. A comparison will show why it is strong.', [
      'Roughly what did an average server sell per shift?',
      'Where did you rank amongst the other servers?',
    ]),
    { role: 'user', content: 'Nothing that I can measure directly though' },
    assistantTurn('Understood. I still need peer context if you have it.', [
      PEER_COUNT_QUESTION,
      PEER_STANDING_QUESTION,
    ]),
    { role: 'user', content: 'There were about 12 servers and I usually got the better sections.' },
    assistantTurn('That helps. Any training or standout nights?', [
      'Did you train new hires, and roughly how many people did you train?',
    ]),
    { role: 'user', content: 'Yes, I trained new servers and guests regularly asked for my section.' },
  ]);
  assert.deepEqual(remainingEstimateGaps(history, SERVER_ROLE).includes('benchmark'), false);
  const next = finalizeInterviewTurn(
    {
      message: 'Press Generate 4 bullets below when you are ready.',
      questions: [FALLBACK_CATCH_ALL_QUESTION],
      readyToGenerate: false,
      slots: seedInterviewSlots(SERVER_ROLE),
    },
    history,
    { role: SERVER_ROLE, discovery: true },
  );
  assert.equal(next.readyToGenerate, true);
  assert.deepEqual(next.questions, []);
  assert.equal(/press generate/i.test(next.message), true);
});

test('Site Manager pasted vague answers close cleanly without looping', () => {
  const role = {
    id: 'sitemgr1',
    company: 'Apex Construction',
    title: 'Site Manager',
    dates: '2022-2024',
    roleType: 'non-sales',
    originalBullets: [
      'Managed commercial job sites',
      'Coordinated subcontractors',
      'Oversaw site safety',
      'Kept projects on schedule',
    ],
    context: '',
    startedFromScratch: false,
  };
  const history = normalizeHistory([
    assistantTurn('Let us start with what mattered most on those sites.', [
      'What mattered most or was measured most closely in this role?',
      'Did you keep a zero-incident streak, finish jobs on schedule, or come in under budget?',
    ]),
    { role: 'user', content: 'Safety and schedule mattered most. We tried to keep jobs moving.' },
    assistantTurn('Safety and schedule are the right angles. I need a bit more scope.', [
      'Roughly how many crew members or subcontractors did you oversee?',
      'How did inspections or punch-list closeout usually go?',
    ]),
    { role: 'user', content: 'I oversaw the crews and subcontractors and handled inspections as they came up.' },
    assistantTurn('That is useful. Peer context will help if you can estimate it.', [
      PEER_COUNT_QUESTION,
      PEER_STANDING_QUESTION,
    ]),
    { role: 'user', content: 'I was the only person in that role on most sites.' },
    assistantTurn('I still need a few concrete facts for this role.', [FALLBACK_CATCH_ALL_QUESTION]),
    { role: 'user', content: 'Nothing else really. Hard to measure beyond keeping the site safe and on track.' },
  ]);
  const next = finalizeInterviewTurn(
    {
      message: 'Press Generate 4 bullets below when you are ready.',
      questions: [FALLBACK_CATCH_ALL_QUESTION],
      readyToGenerate: false,
      slots: seedInterviewSlots(role),
    },
    history,
    { role, discovery: false },
  );
  assert.equal(next.readyToGenerate, true);
  assert.deepEqual(next.questions, []);
});

test('rephrased Site Manager crew and inspection questions are treated as repeats', () => {
  assert.equal(
    questionsRepeat(
      'How many crew members or subcontractors did you typically oversee per site?',
      'What was the typical crew size or number of subcontractors you coordinated per site?',
    ),
    true,
  );
  assert.equal(
    questionsRepeat(
      'What was the typical crew size or number of subcontractors you coordinated per site?',
      'What was the average crew or subcontractor headcount you managed per site?',
    ),
    true,
  );
  assert.equal(
    questionsRepeat(
      'How did inspections passed on time usually go?',
      'What was the first-pass inspection rate on those sites?',
    ),
    true,
  );
});

test('skipped Site Manager topics are not re-asked and the interview closes cleanly', () => {
  const role = {
    id: 'sitemgr2',
    company: 'Apex Construction',
    title: 'Site Manager',
    dates: '2022-2024',
    roleType: 'non-sales',
    originalBullets: [
      'Managed commercial job sites',
      'Coordinated subcontractors',
      'Oversaw site safety',
      'Kept projects on schedule',
    ],
    context: '',
    startedFromScratch: false,
  };
  const history = normalizeHistory([
    assistantTurn('Let us start with what mattered most on those sites.', [
      'What mattered most or was measured most closely in this role?',
      'Did inspections usually pass on time?',
    ]),
    { role: 'user', content: 'Safety and schedule mattered most. We tried to keep jobs moving.' },
    assistantTurn('Safety and schedule are the right angles. I need a bit more scope.', [
      'How many crew members or subcontractors did you typically oversee per site?',
      'How did inspections or punch-list closeout usually go?',
    ]),
    { role: 'user', content: 'I oversaw the crews and subcontractors and handled inspections as they came up.' },
    assistantTurn('Peer context will help if you can estimate it.', [
      PEER_COUNT_QUESTION,
      PEER_STANDING_QUESTION,
    ]),
    { role: 'user', content: 'I was the only person in that role on most sites.' },
  ]);
  const next = finalizeInterviewTurn(
    {
      message: 'A few more site details will help.',
      questions: [
        'What was the typical crew size or number of subcontractors you coordinated per site?',
        'What was the average crew or subcontractor headcount you managed per site?',
        'What was the first-pass inspection rate on those sites?',
      ],
      readyToGenerate: false,
      slots: seedInterviewSlots(role),
    },
    history,
    { role, discovery: false },
  );
  assert.equal(next.questions.some((question) => /crew|headcount|subcontractor/i.test(question)), false);
  assert.equal(next.questions.some((question) => /inspection/i.test(question)), false);
  assert.equal(next.readyToGenerate, true);
  assert.deepEqual(next.questions, []);
  assert.match(next.message, /Generate 4 bullets/);
});

test('a new vague ranking claim can get one estimate pushback without repeating the prior turn', () => {
  const history = normalizeHistory([
    assistantTurn('Let us start with volume.', ['What did you sell or serve on a typical shift?']),
    { role: 'user', content: 'per shift: $1,500 - $2,500' },
    assistantTurn('That volume needs a comparison.', [
      'Roughly what did an average server sell per shift?',
    ]),
    { role: 'user', content: 'I was one of the better servers with better sections during busy nights' },
  ]);
  const next = finalizeInterviewTurn(
    {
      message: 'That ranking needs a clearer picture.',
      questions: ['Where did you rank amongst the other servers on the floor?'],
      readyToGenerate: false,
      slots: seedInterviewSlots(SERVER_ROLE),
    },
    history,
    { role: SERVER_ROLE, discovery: true },
  );
  assert.equal(next.readyToGenerate, false);
  assert.equal(next.questions.some((question) => /rank/i.test(question)), true);
});

test('role-title reasoning and compact-number rules are present in the prompts', () => {
  assert.match(INTERVIEW_SYSTEM, /job title/);
  assert.match(INTERVIEW_SYSTEM, /company name and likely industry/);
  assert.match(INTERVIEW_SYSTEM, /actual work typically performed/);
  assert.match(INTERVIEW_SYSTEM, /Site Manager/);
  assert.match(INTERVIEW_SYSTEM, /Warehouse Associate/);
  assert.match(INTERVIEW_SYSTEM, /Exit Planning Site Lead/);
  assert.match(INTERVIEW_SYSTEM, /zero-incident streak/);
  assert.match(INTERVIEW_SYSTEM, /Never tell the user to press Generate/);
  assert.match(INTERVIEW_SYSTEM, /rephrased versions of earlier assistant questions/);
  assert.match(INTERVIEW_SYSTEM, /do not re-ask the skipped topic/);
  assert.match(GENERATE_SYSTEM, /Never write "number one"/);
  assert.match(GENERATE_SYSTEM, /role title and company type/);
  assert.match(REVISE_SYSTEM, /role title and company type/);
  assert.match(GENERATE_SYSTEM, /BOTH sales and non-sales/);
  assert.match(REVISE_SYSTEM, /BOTH sales and non-sales/);
  assert.match(GENERATE_SYSTEM, /99\.8%/);
  assert.match(GENERATE_SYSTEM, /three/);
  assert.match(REVISE_SYSTEM, /99\.8%/);
  const payload = buildInterviewUserPayload({
    role: {
      title: 'Site Manager',
      company: 'Apex Construction',
      roleType: 'non-sales',
      originalBullets: [],
    },
    history: [],
    discovery: true,
  });
  assert.match(payload.instruction, /silently reason about the job title/);
  assert.match(payload.instruction, /Site Manager/);
  assert.match(INTERVIEW_SYSTEM, /Cap peer or rank asks at 2 total/);
  const files = [
    'lib/resume-builder/interview-state.js',
    'lib/resume-builder/interview-flow.js',
    'lib/resume-builder/prompts.js',
    'lib/resume-builder/generate.js',
    'lib/resume-builder/bullets.js',
    'app/api/resume-builder/interview/route.js',
    'lib/resume-builder/interview-flow.test.mjs',
  ];
  for (const file of files) {
    const text = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
    assert.equal(text.includes('\u2014'), false, file);
    assert.equal(text.includes('\u00B7'), false, file);
  }
});

const SERVER_SCRATCH_NONSALES = {
  id: 'serverscratch1',
  company: 'Chilis',
  title: 'Server',
  dates: '2021-2024',
  roleType: 'non-sales',
  originalBullets: [],
  context: '',
  startedFromScratch: true,
};

function serverScratchNonsalesHistory() {
  return normalizeHistory([
    assistantTurn('Let us start with this Server role at Chilis.', [
      'What mattered most or was measured most closely in this role?',
      'On a typical shift, about how many tables or covers did you handle?',
      'Roughly how many other servers were on staff, and where did you rank among them in performance?',
    ]),
    { role: 'user', content: 'Sales volume, customer satisfaction. Per shift, 15-25 depending on the day' },
    assistantTurn('Customer satisfaction and sales volume are useful. Next I need how those were tracked.', [
      'How was customer satisfaction tracked, such as guest comments, surveys, or repeat requests for your section?',
      'Did you upsell appetizers, drinks, or desserts, and roughly how often on a typical shift?',
    ]),
    {
      role: 'user',
      content:
        'per shift: $1,500 - $2,500\nI was one of the better servers with better sections during busy nights\nI got a record company tip of $900 on one shift',
    },
  ]);
}

test('SERVER-SCRATCH-NONSALES pushes for 1 more round at T2 instead of closing early', () => {
  const history = serverScratchNonsalesHistory();
  const extra = discoveryExtraRoundQuestions(history, SERVER_SCRATCH_NONSALES);
  assert.equal(extra.length >= 1, true);
  assert.equal(extra.length <= 2, true);
  assert.equal(
    extra.some((question) => /how many other people|rank amongst them|where did you rank/i.test(question)),
    true,
  );
  assert.equal(
    extra.some((question) => /15-25 per shift/.test(question) && /tables, guests, or covers/.test(question)),
    true,
  );
  assert.equal(extra.includes(TRAINING_QUESTION), false);
  assert.equal(extra.includes(TENURE_TRAINING_QUESTION), false);
  assert.equal(extra.some((question) => /how long were you/i.test(question)), false);

  const grokClose = {
    message: 'We have enough detail to write your four bullets. Press Generate 4 bullets below when you are ready.',
    questions: [],
    readyToGenerate: true,
    slots: seedInterviewSlots(SERVER_SCRATCH_NONSALES),
  };
  const grokRepeat = {
    message: 'A few more details will help.',
    questions: [
      'How was customer satisfaction tracked, such as guest comments, surveys, or repeat requests for your section?',
      'Did you upsell appetizers, drinks, or desserts, and roughly how often on a typical shift?',
      'Roughly how many other servers were on staff, and where did you rank among them in performance?',
    ],
    readyToGenerate: false,
    slots: seedInterviewSlots(SERVER_SCRATCH_NONSALES),
  };

  assert.equal(interviewTurnNeedsRetry(grokClose, history, { role: SERVER_SCRATCH_NONSALES, discovery: true }), false);
  assert.equal(interviewTurnNeedsRetry(grokRepeat, history, { role: SERVER_SCRATCH_NONSALES, discovery: true }), false);

  for (const draft of [grokClose, grokRepeat]) {
    const next = finalizeInterviewTurn(draft, history, {
      role: SERVER_SCRATCH_NONSALES,
      discovery: true,
    });
    assert.equal(next.readyToGenerate, false);
    assert.equal(next.questions.length >= 1, true);
    assert.equal(next.questions.length <= 2, true);
    assert.equal(
      next.questions.some((question) => /how many other people|rank amongst them|where did you rank/i.test(question)),
      true,
    );
    assert.equal(
      next.questions.some((question) => /15-25 per shift/.test(question) && /tables, guests, or covers/.test(question)),
      true,
    );
    assert.equal(
      next.questions.some((question) => /how long were you/i.test(question)),
      false,
    );
    assert.equal(/press generate/i.test(next.message), false);
    assertAskOrGenerate(next);
  }

  const afterPush = normalizeHistory([
    ...history,
    assistantTurn('A couple of details will show how you stood amongst others and how long you did this work.', extra),
    {
      role: 'user',
      content: '3 years. About 18 servers, top 2. I trained 12 new servers.',
    },
  ]);
  const closed = finalizeInterviewTurn(
    {
      message: 'We have enough detail to write your four bullets. Press Generate 4 bullets below when you are ready.',
      questions: [],
      readyToGenerate: true,
      slots: seedInterviewSlots(SERVER_SCRATCH_NONSALES),
    },
    afterPush,
    { role: SERVER_SCRATCH_NONSALES, discovery: true },
  );
  assert.equal(closed.readyToGenerate, true);
  assert.deepEqual(closed.questions, []);
  assert.match(closed.message, /Generate 4 bullets/);
  assert.equal(interviewTurnNeedsRetry({ questions: [], readyToGenerate: false }, afterPush, {
    role: SERVER_SCRATCH_NONSALES,
    discovery: true,
  }), false);
});

test('SITE-MGR-PASTED-VAGUE drops repeated crew and inspection topics and closes cleanly', () => {
  const role = {
    id: 'sitemgrabcvague',
    company: 'ABC Construction',
    title: 'Site Manager',
    dates: '2022-2024',
    roleType: 'non-sales',
    originalBullets: [
      'Managed commercial job sites',
      'Coordinated subcontractors',
      'Oversaw site safety',
      'Kept projects on schedule',
    ],
    context: '',
    startedFromScratch: false,
  };

  const t0 = finalizeInterviewTurn(
    {
      message: 'Let us start with what mattered most on those sites.',
      questions: [
        'What mattered most or was measured most closely in this role?',
        'Did you keep a zero-incident streak, finish jobs on schedule, or come in under budget?',
      ],
      readyToGenerate: false,
      slots: seedInterviewSlots(role),
    },
    [],
    { role, discovery: false },
  );
  assert.equal(t0.readyToGenerate, false);
  assert.equal(/press generate/i.test(t0.message), false);

  const afterT0 = normalizeHistory([
    assistantTurn(t0.message, t0.questions),
    { role: 'user', content: 'Safety and schedule mattered most. We tried to keep jobs moving.' },
  ]);
  const t1 = finalizeInterviewTurn(
    {
      message: 'Safety and schedule are the right angles. I need a bit more scope.',
      questions: [
        'Roughly how many crew members or subcontractors did you oversee?',
        'How did inspections or punch-list closeout usually go?',
      ],
      readyToGenerate: false,
      slots: seedInterviewSlots(role),
    },
    afterT0,
    { role, discovery: false },
  );
  assert.equal(t1.readyToGenerate, false);
  assert.equal(/press generate/i.test(t1.message), false);

  const afterT1 = normalizeHistory([
    ...afterT0,
    assistantTurn(t1.message, t1.questions),
    { role: 'user', content: 'I oversaw the crews and subcontractors and handled inspections as they came up.' },
  ]);
  const t2 = finalizeInterviewTurn(
    {
      message: 'A few more site details will help.',
      questions: [
        'What was the typical crew size or number of subcontractors you coordinated per site?',
        'What was the first-pass inspection rate on those sites?',
        PEER_COUNT_QUESTION,
      ],
      readyToGenerate: false,
      slots: seedInterviewSlots(role),
    },
    afterT1,
    { role, discovery: false },
  );
  assert.equal(t2.questions.some((question) => /crew|headcount|subcontractor/i.test(question)), false);
  assert.equal(t2.questions.some((question) => /inspection/i.test(question)), false);
  assert.equal(t2.readyToGenerate, false);
  assert.equal(/press generate/i.test(t2.message), false);
  assert.equal(t2.questions.length >= 1, true);

  const afterT2 = normalizeHistory([
    ...afterT1,
    assistantTurn(t2.message, t2.questions),
    { role: 'user', content: 'I was the only person in that role on most sites.' },
  ]);
  const t3 = finalizeInterviewTurn(
    {
      message: 'Press Generate 4 bullets below when you are ready.',
      questions: [
        'What was the average crew or subcontractor headcount you managed per site?',
        'What was the first-pass inspection rate on those sites?',
      ],
      readyToGenerate: false,
      slots: seedInterviewSlots(role),
    },
    afterT2,
    { role, discovery: false },
  );

  const asked = [...t0.questions, ...t1.questions, ...t2.questions, ...(t3.questions || [])];
  const crewAsks = asked.filter((question) => /crew|headcount|subcontractor/i.test(question)).length;
  const inspectionAsks = asked.filter((question) => /inspection/i.test(question)).length;
  const catchAllAsks = asked.filter((question) => question === FALLBACK_CATCH_ALL_QUESTION).length;
  assert.equal(crewAsks, 1);
  assert.equal(inspectionAsks, 1);
  assert.equal(catchAllAsks, 0);
  assert.equal(t3.readyToGenerate, true);
  assert.deepEqual(t3.questions, []);
  assert.match(t3.message, /Generate 4 bullets/);
  assert.equal(/press generate/i.test(t0.message), false);
  assert.equal(/press generate/i.test(t1.message), false);
  assert.equal(/press generate/i.test(t2.message), false);
});

test('dates already known emit only the training extra-round question', () => {
  const role = {
    title: 'Server',
    dates: '2021-2024',
    startedFromScratch: true,
    originalBullets: [],
    roleType: 'non-sales',
  };
  const history = normalizeHistory([
    assistantTurn('Start here.', ['What mattered most or was measured most closely in this role?']),
    { role: 'user', content: 'Guest volume mattered most. Per shift I handled 15-25.' },
    assistantTurn('Volume helps.', ['How did that compare with a typical server?']),
    { role: 'user', content: 'I was one of the better servers with better sections during busy nights.' },
  ]);
  const extra = discoveryExtraRoundQuestions(history, role);
  assert.equal(
    extra.some((question) => /15-25 per shift/.test(question) && /tables, guests, or covers/.test(question)),
    true,
  );
  assert.equal(extra.includes(TENURE_QUESTION), false);
  assert.equal(extra.includes(TENURE_TRAINING_QUESTION), false);
  assert.equal(extra.some((question) => /how long were you/i.test(question)), false);
  assert.equal(extra.length <= 2, true);
});

test('training already mentioned emits only the tenure extra-round question', () => {
  const role = {
    title: 'Server',
    dates: '',
    startedFromScratch: true,
    originalBullets: [],
    roleType: 'non-sales',
  };
  const history = normalizeHistory([
    assistantTurn('Start here.', ['What mattered most or was measured most closely in this role?']),
    { role: 'user', content: 'Guest volume mattered most. I trained 6 new hires.' },
    assistantTurn('Training helps.', ['How did that compare with a typical server?']),
    { role: 'user', content: 'I was one of the better servers with better sections during busy nights.' },
  ]);
  const extra = discoveryExtraRoundQuestions(history, role);
  assert.equal(extra.includes(TENURE_QUESTION), true);
  assert.equal(extra.includes(TRAINING_QUESTION), false);
  assert.equal(extra.includes(TENURE_TRAINING_QUESTION), false);
});

test('SITE-MGR-SCRATCH-NUMERIC still asks peer standing after a T1 catch-all', () => {
  const role = {
    id: 'sitemgrscratch1',
    company: 'ABC Construction',
    title: 'Site Manager',
    dates: '2022-2024',
    roleType: 'non-sales',
    originalBullets: [],
    context: '',
    startedFromScratch: true,
  };
  const history = normalizeHistory([
    assistantTurn('Let us start with what mattered most on those sites.', [
      'What mattered most or was measured most closely in this role?',
      'Did you keep a zero-incident streak, finish jobs on schedule, or come in under budget?',
    ]),
    { role: 'user', content: 'Safety and schedule mattered most. We kept a zero-incident streak.' },
    assistantTurn('I still need a few concrete facts for this role.', [FALLBACK_CATCH_ALL_QUESTION]),
    { role: 'user', content: 'I coordinated subcontractors and kept inspections moving on those sites.' },
  ]);
  const extra = discoveryExtraRoundQuestions(history, role);
  assert.equal(extra.length >= 1, true);
  const next = finalizeInterviewTurn(
    {
      message: 'We have enough detail to write your four bullets. Press Generate 4 bullets below when you are ready.',
      questions: [],
      readyToGenerate: true,
      slots: seedInterviewSlots(role),
    },
    history,
    { role, discovery: true },
  );
  assert.equal(next.readyToGenerate, false);
  assert.equal(
    next.questions.some((question) => /how many other people|rank amongst them|perform or rank/i.test(question)),
    true,
  );
  assert.equal(/press generate/i.test(next.message), false);
  assertAskOrGenerate(next);
});
