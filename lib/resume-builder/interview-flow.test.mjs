import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  INTERVIEW_USER_TURN_CAP,
  ONE_JOB_INTERVIEW_RULE,
  READY_TO_GENERATE_MESSAGE,
  buildInterviewUserPayload,
  finalizeInterviewTurn,
  formatInterviewTranscript,
  interviewTurnNeedsRetry,
  shouldCloseInterview,
} from './interview-flow.js';
import { INTERVIEW_SYSTEM } from './prompts.js';
import { RESUME_BUILDER_LIMITS } from './limits.js';
import { historyForRole, normalizeHistory } from './roles.js';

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
    { role: ROLE },
  );
  assert.equal(
    next.questions.some((question) => /guests did you seat/i.test(question)),
    false,
  );
  assertAskOrGenerate(next);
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
  assertAskOrGenerate(closed);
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
      message: 'One more detail will make these bullets stronger.',
      questions: ['What measurable result came from those shifts?'],
      readyToGenerate: false,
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
    },
    history,
    { role: { title: 'Account Executive', roleType: 'sales', originalBullets: ['Closed deals'] } },
  );
  assert.equal(next.readyToGenerate, true);
  assert.deepEqual(next.questions, []);
  assert.equal(next.message, READY_TO_GENERATE_MESSAGE);
  assertAskOrGenerate(next);
});

test('the interview closes when the user asks to generate now', () => {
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
  assert.equal(INTERVIEW_USER_TURN_CAP, 15);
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

test('a bare assistant statement never returns readyToGenerate false with empty questions', () => {
  const history = normalizeHistory(shortAnswerHistory());
  const bare = {
    message: 'One last detail to strengthen the bullets.',
    questions: [],
    readyToGenerate: false,
  };
  assert.equal(interviewTurnNeedsRetry(bare, history), true);
  const next = finalizeInterviewTurn(bare, history, { role: ROLE });
  assert.equal(next.readyToGenerate === false && next.questions.length === 0, false);
  assert.notEqual(next.message, 'One last detail to strengthen the bullets.');
  assertAskOrGenerate(next);
});

test('filtered duplicate questions never leave a bare statement with no follow-up', () => {
  const history = normalizeHistory(shortAnswerHistory());
  const next = finalizeInterviewTurn(
    {
      message: 'One last detail to strengthen the bullets.',
      questions: METRIC_QUESTIONS,
      readyToGenerate: false,
    },
    history,
    { role: ROLE },
  );
  assert.equal(next.readyToGenerate === false && next.questions.length === 0, false);
  assert.notEqual(next.message, 'One last detail to strengthen the bullets.');
  assertAskOrGenerate(next);
});

test('robotic lead-ins are replaced and fallback leads never promise one more question', () => {
  const history = normalizeHistory(shortAnswerHistory());
  const next = finalizeInterviewTurn(
    {
      message: 'One more detail to strengthen the bullets.',
      questions: ['What measurable result came from those shifts?'],
      readyToGenerate: false,
    },
    history,
    { role: ROLE },
  );
  assert.equal(next.readyToGenerate, false);
  assert.equal(/one more detail|one last question|a few concrete details will make these bullets stronger/i.test(next.message), false);
  assert.equal(next.message.length > 0, true);

  const fallback = finalizeInterviewTurn(
    {
      message: 'A few concrete details will make these bullets stronger.',
      questions: [],
      readyToGenerate: false,
    },
    history,
    { role: ROLE },
  );
  assert.equal(/one more detail|one last question|a few concrete details will make these bullets stronger/i.test(fallback.message), false);
  if (!fallback.readyToGenerate) assert.equal(fallback.questions.length >= 1, true);
});

test('the opening interview asks what mattered most or was measured most closely', () => {
  const next = finalizeInterviewTurn(
    {
      message: 'Let us start with the day-to-day work.',
      questions: ['What were your main day-to-day responsibilities in this role?'],
      readyToGenerate: false,
    },
    [],
    { role: { title: 'Roofing Sales Rep', roleType: 'sales', originalBullets: ['Sold roofs'] } },
  );
  assert.equal(
    next.questions.some((question) => /What mattered most or was measured most closely in this role\?/.test(question)),
    true,
  );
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

  const opening = finalizeInterviewTurn(
    {
      message: 'Let us start with the sales work.',
      questions: ['What were your main day-to-day responsibilities in this role?'],
      readyToGenerate: false,
    },
    isolated,
    { role: secondRole },
  );
  assert.equal(opening.readyToGenerate, false);
  assert.equal(
    opening.questions.some((question) => /What mattered most or was measured most closely in this role\?/.test(question)),
    true,
  );
});

test('interview prompt never shortens a later role when multiple jobs exist', () => {
  assert.match(INTERVIEW_SYSTEM, /Interview only this one role/);
  assert.match(INTERVIEW_SYSTEM, /same thorough interview depth/);
  assert.match(INTERVIEW_SYSTEM, /Never shorten, rush, skip discovery, lower the quality bar, or set readyToGenerate early because other jobs may exist/);
  assert.match(INTERVIEW_SYSTEM, /Never use facts, answers, messages, or turn counts from any other job/);
  assert.match(INTERVIEW_SYSTEM, /If the conversation history is empty, start a brand new interview for this role/);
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
  assert.match(INTERVIEW_SYSTEM, /Read the entire conversation history carefully/);
  assert.match(INTERVIEW_SYSTEM, /NEVER re-ask a question the user already answered/);
  assert.match(INTERVIEW_SYSTEM, /enough strong, concrete detail to write 4 distinct, resume-worthy bullets/);
  assert.match(INTERVIEW_SYSTEM, /Always push first for quantified, Big 3 contextualized detail/);
  assert.match(INTERVIEW_SYSTEM, /Roughly what would your best honest estimate or range be/);
  assert.match(INTERVIEW_SYSTEM, /Never send a standalone statement with no question/);
  assert.match(INTERVIEW_SYSTEM, /press Generate 4 bullets below/);
  assert.match(INTERVIEW_SYSTEM, /What mattered most or was measured most closely in this role/);
  assert.match(INTERVIEW_SYSTEM, /Never say "One more detail"/);
  assert.equal(INTERVIEW_SYSTEM.includes('2 or 3 user turns'), false);
  assert.equal(INTERVIEW_SYSTEM.includes('3-reply'), false);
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
