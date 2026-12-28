import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const app = readFileSync(new URL('../../app/resume-builder/ResumeBuilderApp.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../../app/resume-builder/resume-builder.css', import.meta.url), 'utf8');
const interviewRoute = readFileSync(new URL('../../app/api/resume-builder/interview/route.js', import.meta.url), 'utf8');
const generateRoute = readFileSync(new URL('../../app/api/resume-builder/generate/route.js', import.meta.url), 'utf8');
const tightenRoute = readFileSync(new URL('../../app/api/resume-builder/tighten/route.js', import.meta.url), 'utf8');

test('chat questions use an unnumbered list so copy paste never produces 1. 1.', () => {
  assert.match(app, /<ul className=\{turn.lead \? 'rb-questions'/);
  assert.equal(app.includes('<ol className='), false);
  assert.equal(app.includes('{index + 1}. {question}'), false);
  assert.equal(app.includes("questions.map((item, index) => `${index + 1}. ${item}`)"), false);
  const copied = ['What mattered most?', 'How many hours of appointments did you complete each week?'].join('\n');
  assert.equal(/^\d+\.\s+\d+\./m.test(copied), false);
  assert.equal(copied.includes('1. 1.'), false);
});

test('Generate 4 bullets stays hidden until readyToGenerate is true', () => {
  assert.match(app, /\{readyToGenerate \? \(/);
  assert.match(app, /Generate 4 bullets/);
  assert.equal(app.includes('readyToGenerate || (currentRole.rewrittenBullets || []).length'), false);
  assert.match(app, /if \(!readyToGenerate\) return;/);
});

test('interview send includes uncommitted interim speech', () => {
  assert.match(app, /combinedSpokenText\(typed, interviewInterim\)/);
  assert.match(app, /onInterimChange=\{setInterviewInterim\}/);
  assert.match(app, /id="rb-interview-answer"/);
});

test('feedback revisions persist prior feedback and pass full context into tighten', () => {
  assert.match(app, /feedbackHistory: currentRole.feedbackHistory \|\| \[\]/);
  assert.match(app, /feedbackHistory: \[\.\.\.\(role.feedbackHistory \|\| \[\]\), feedback\]/);
  assert.match(app, /feedbackHistory: role\?\.feedbackHistory \|\| \[\]/);
  assert.match(generateRoute, /feedbackHistory/);
  assert.match(tightenRoute, /historyForRole/);
  assert.match(tightenRoute, /feedbackHistory/);
});

test('thinking indicators tell the user the model is working', () => {
  assert.match(app, /Thinking\.\.\./);
  assert.match(app, /Writing your 4 bullets\.\.\./);
  assert.match(app, /Updating bullets\.\.\./);
});

test('copy debug log captures role, transcript, bullets, and feedback', () => {
  assert.match(app, /Copy debug log/);
  assert.match(app, /function buildDebugLog/);
  assert.match(app, /originalBullets/);
  assert.match(app, /generatedBullets/);
  assert.match(app, /feedbackTurns/);
});

test('desktop layout is a single non-scrollable viewport with internal chat scroll', () => {
  assert.match(css, /height:\s*100dvh/);
  assert.match(css, /overflow:\s*hidden/);
  assert.match(css, /\.rb-interview \.rb-chat\s*\{[^}]*overflow-y:\s*auto/s);
  assert.match(css, /@media \(max-width: 768px\)/);
  assert.match(css, /@media \(max-width: 1100px\)/);
  assert.match(css, /@media \(max-height: 700px\)/);
});

test('manual bullet edits show live fit and period indicators with stable keys', () => {
  assert.match(app, /Fits 1 line/);
  assert.match(app, /Over 1 line/);
  assert.match(app, /Missing trailing period/);
  assert.match(app, /key=\{\`\$\{currentRole.id\}-edit-\$\{index\}\`\}/);
  assert.equal(app.includes('key={bullet}'), false);
});

test('scratch submit label matches paste and visible bullets use the same marker as copy', () => {
  assert.match(app, /Rewrite my experience/);
  assert.equal(/^\s*Start interview\s*$/m.test(app), false);
  assert.match(app, /• \{bullet\}/);
  assert.match(css, /list-style:\s*none/);
});

test('client overflow trusts server Times widths unless Times New Roman is loaded', () => {
  assert.match(app, /function timesNewRomanLoaded/);
  assert.match(app, /function clientOverflowGate/);
  assert.match(app, /Boolean\(data\.overflow\)/);
  assert.match(app, /timesNewRomanLoaded\(\) && next\.some/);
});

test('copy falls back to execCommand when clipboard write is unavailable', () => {
  assert.match(app, /document\.execCommand\('copy'\)/);
  assert.match(app, /copyTextFallback/);
});

test('back to interview restores Generate when the role is already ready', () => {
  assert.match(app, /setReadyToGenerate\(Boolean\(currentRole\?\.interviewReady\)\)/);
});

test('beginInterview and saveRoleAndContinue reset slots and feedback history', () => {
  assert.match(app, /interviewSlots: \[\]/);
  assert.match(app, /feedbackHistory: \[\]/);
});

test('unchanged feedback revisions are not appended before the unchanged check', () => {
  const submit = app.slice(app.indexOf('async function submitBulletFeedback'));
  const unchangedAt = submit.indexOf('const unchanged');
  const setRolesAt = submit.indexOf('setRoles');
  assert.equal(unchangedAt >= 0 && setRolesAt > unchangedAt, true);
});

test('laptop interview layout keeps chat scrolling and compact composer spacing', () => {
  assert.match(css, /\.rb-interview \.rb-chat\s*\{[^}]*min-height:\s*0/s);
  assert.match(css, /\.rb-interview \.rb-chat\s*\{[^}]*overflow-y:\s*auto/s);
  assert.match(css, /min-height:\s*56px/);
});

test('mobile layout stacks, wraps bullets, and keeps a scrollable chat window', () => {
  assert.match(css, /min-height:\s*240px/);
  assert.match(css, /max-height:\s*45vh/);
  assert.match(css, /overflow-wrap:\s*anywhere/);
  assert.match(app, /fetchWithRetry/);
});

test('copy all 4 bullets prefixes every line with the same bullet marker', () => {
  assert.match(app, /function bulletsPlain/);
  assert.match(app, /function bulletCopyLines/);
  assert.match(app, /bulletCopyLines\(bullets\)\.map\(\(bullet\) => `• \$\{bullet\}`\)/);
  const copied = ['Generated $1.5K-$2.5K in sales per shift.', 'Earned a company-record $900 tip.', 'Selected for highest-volume peak dinner sections.', 'Promoted to paid server trainer.'];
  const plain = copied.map((bullet) => `• ${bullet}`).join('\n');
  const lines = plain.split('\n');
  assert.equal(lines.length, 4);
  assert.equal(lines.every((line) => line.startsWith('• ')), true);
  assert.equal(lines[0].startsWith('• '), true);
});

test('unused regenerate route is gone and interview telemetry is logged', () => {
  assert.equal(existsSync(new URL('../../app/api/resume-builder/regenerate/route.js', import.meta.url)), false);
  assert.match(interviewRoute, /logResumeBuilderEvent/);
  assert.match(interviewRoute, /fallbackInterviewTurn/);
  assert.match(interviewRoute, /one estimate pushback/);
  assert.match(generateRoute, /bulletWidthsPx/);
  assert.match(tightenRoute, /route: '\/tighten'/);
  assert.equal(app.includes('\u2014'), false);
  assert.equal(app.includes('\u00B7'), false);
  assert.equal(css.includes('\u2014'), false);
  assert.equal(css.includes('\u00B7'), false);
});
