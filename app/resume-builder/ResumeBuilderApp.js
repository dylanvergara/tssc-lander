'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchWithRetry } from '../../lib/resume-builder/client-fetch.js';
import { stripInterviewQuestionNumbering } from '../../lib/resume-builder/interview-turn.js';
import VoiceMemoButton from './VoiceMemo';

const WIDTH_LIMIT = 555;
const CHAR_BUDGET = 95;
const CLIENT_FETCH_TIMEOUT_MS = 70 * 1000;

function measureClientWidth(text) {
  if (typeof document === 'undefined') return 0;
  const canvas = measureClientWidth.canvas || (measureClientWidth.canvas = document.createElement('canvas'));
  const ctx = canvas.getContext('2d');
  ctx.font = '11pt "Times New Roman", Times, serif';
  return ctx.measureText(String(text || '')).width;
}

function timesNewRomanLoaded() {
  if (typeof document === 'undefined') return false;
  if (typeof timesNewRomanLoaded.cached === 'boolean') return timesNewRomanLoaded.cached;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    timesNewRomanLoaded.cached = false;
    return false;
  }
  const sample = 'mmmmmmmmmmlliWWWW';
  ctx.font = '72px monospace';
  const baseline = ctx.measureText(sample).width;
  ctx.font = '72px "Times New Roman", monospace';
  timesNewRomanLoaded.cached = ctx.measureText(sample).width !== baseline;
  return timesNewRomanLoaded.cached;
}

function clientFits(text) {
  const value = String(text || '').trim();
  return value.length > 0 && value.length <= CHAR_BUDGET && measureClientWidth(value) <= WIDTH_LIMIT;
}

function clientOverflowGate(text) {
  if (!timesNewRomanLoaded()) return false;
  return !clientFits(text);
}

async function api(path, options = {}) {
  const { timeoutMs = CLIENT_FETCH_TIMEOUT_MS, headers, ...rest } = options;
  try {
    const response = await fetchWithRetry(path, {
      credentials: 'include',
      ...rest,
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        ...(rest.body && !(rest.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
        ...(headers || {}),
      },
    });
    const data = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, data };
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    return {
      ok: false,
      status: timedOut ? 504 : 0,
      data: {
        error: timedOut ? 'That request took too long. Try again.' : 'Could not reach the server. Try again.',
      },
    };
  }
}

function copyTextFallback(value) {
  const textarea = document.createElement('textarea');
  textarea.value = String(value || '');
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(textarea);
  if (!ok) throw new Error('Copy failed');
}

async function copyText(value) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
      copyTextFallback(value);
      return;
    }
  }
  copyTextFallback(value);
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function cleanBulletCopyText(bullet) {
  const text = typeof bullet === 'string'
    ? bullet
    : bullet && typeof bullet === 'object'
      ? String(bullet.text || bullet.bullet || '')
      : String(bullet || '');
  return text.replace(/^[•●▪◦\-*]\s+/, '').replace(/\s+/g, ' ').trim();
}

function bulletCopyLines(bullets) {
  return (Array.isArray(bullets) ? bullets : [])
    .map((bullet) => cleanBulletCopyText(bullet))
    .filter(Boolean);
}

function bulletsPlain(bullets) {
  return bulletCopyLines(bullets).map((bullet) => `• ${bullet}`).join('\n');
}

function bulletsHtml(bullets) {
  return `<ul>${bulletCopyLines(bullets).map((bullet) => `<li>${escapeHtml(bullet)}</li>`).join('')}</ul>`;
}

async function copyRichText(plain, html) {
  if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/plain': new Blob([plain], { type: 'text/plain' }),
          'text/html': new Blob([html], { type: 'text/html' }),
        }),
      ]);
      return;
    } catch {
      // Fall through to plain text when rich clipboard writes are blocked.
    }
  }
  await copyText(plain);
}

function roleHeader(role) {
  const title = String(role.title || '').trim() || 'Role';
  const company = String(role.company || '').trim();
  const dates = String(role.dates || '').trim();
  const left = company ? `${company} - ${title}` : title;
  return dates ? `${left} (${dates})` : left;
}

function formatRoleCopy(role) {
  return `${roleHeader(role)}\n${bulletsPlain(role.rewrittenBullets)}`;
}

function formatRoleHtml(role) {
  return `<p>${escapeHtml(roleHeader(role))}</p>${bulletsHtml(role.rewrittenBullets)}`;
}

function roleProgressLabel(role, roleIndex, total) {
  const title = String(role.title || '').trim() || 'Untitled role';
  const company = String(role.company || '').trim();
  return `Role ${roleIndex + 1} of ${total}: ${title}${company ? ` at ${company}` : ''}`;
}

function historyForCurrentRole(history, roleId) {
  const id = String(roleId || '').trim();
  return (Array.isArray(history) ? history : []).filter((turn) => {
    const turnRoleId = String(turn?.roleId || '').trim();
    return !turnRoleId || !id || turnRoleId === id;
  });
}

function emptyRole() {
  return {
    id: `manual-${Date.now()}`,
    company: '',
    title: '',
    dates: '',
    roleType: 'auto',
    originalBullets: [''],
    context: '',
    startedFromScratch: true,
  };
}

function emptyScratchRole() {
  return {
    id: `scratch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    company: '',
    title: '',
    dates: '',
    roleType: 'auto',
    originalBullets: [],
    context: '',
    startedFromScratch: true,
  };
}

function ThinkingDots() {
  return (
    <span className="rb-thinking__dots" aria-hidden="true">
      <span className="rb-thinking__dot" />
      <span className="rb-thinking__dot" />
      <span className="rb-thinking__dot" />
    </span>
  );
}

function ThinkingStatus({ label = 'Thinking...', className = '' }) {
  return (
    <div className={`rb-thinking ${className}`.trim()} role="status" aria-live="polite">
      <span>{label}</span>
      <ThinkingDots />
    </div>
  );
}

function ThinkingBubble({ bubbleRef, label = 'Thinking...' }) {
  return (
    <div ref={bubbleRef} className="rb-bubble rb-bubble--ai rb-thinking rb-thinking--bubble" role="status" aria-live="polite">
      <span>{label}</span>
      <ThinkingDots />
    </div>
  );
}

function bulletStrings(list) {
  return (Array.isArray(list) ? list : [])
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      if (item && typeof item === 'object') return String(item.text || item.bullet || '').trim();
      return String(item || '').trim();
    })
    .filter(Boolean);
}

function combinedSpokenText(typed, interim) {
  const base = String(typed || '').trim();
  const extra = String(interim || '').trim();
  if (!extra) return base;
  if (!base) return extra;
  if (base.endsWith(extra)) return base;
  return `${base} ${extra}`;
}

function chatTurnPlainText(turn) {
  const questions = Array.isArray(turn?.questions)
    ? turn.questions.map((item) => stripInterviewQuestionNumbering(item)).filter(Boolean)
    : [];
  if (turn?.role === 'assistant' && questions.length) {
    return [turn.lead, ...questions].filter(Boolean).join('\n');
  }
  return String(turn?.content || '');
}

function ChatTurn({ turn, condensed, expanded, onToggle }) {
  const questions = Array.isArray(turn.questions)
    ? turn.questions.map((item) => stripInterviewQuestionNumbering(item)).filter(Boolean)
    : [];
  const body =
    turn.role === 'assistant' && questions.length ? (
      <div className="rb-bubble rb-bubble--ai">
        {turn.lead ? <p className="rb-bubble__lead">{turn.lead}</p> : null}
        <ul className={turn.lead ? 'rb-questions' : 'rb-questions rb-questions--solo'}>
          {questions.map((question, index) => (
            <li key={`${index}-${question}`}>{question}</li>
          ))}
        </ul>
      </div>
    ) : (
      <div className={`rb-bubble rb-bubble--${turn.role === 'assistant' ? 'ai' : 'user'}`}>{turn.content}</div>
    );

  if (!condensed) return body;
  return (
    <div className={`rb-turn${expanded ? ' is-expanded' : ' is-condensed'}`}>
      {expanded ? body : <p className="rb-turn__preview">{chatTurnPlainText(turn)}</p>}
      <button type="button" className="rb-turn__toggle" onClick={onToggle}>
        {expanded ? 'Collapse' : 'Expand'}
      </button>
    </div>
  );
}

function CopyDebugButton({ onCopy, copied }) {
  return (
    <button type="button" className="rb-debug" onClick={onCopy}>
      {copied ? 'Copied debug log' : 'Copy debug log'}
    </button>
  );
}

function bulletFitLabel(text) {
  const value = String(text || '').trim();
  const width = Math.round(measureClientWidth(value));
  const fits = clientFits(value);
  const period = value.endsWith('.');
  return {
    width,
    fits,
    period,
    fitText: fits ? 'Fits 1 line' : 'Over 1 line',
    periodText: period ? 'Ends with a period' : 'Missing trailing period',
  };
}

function RoleTypeToggle({ value, onChange }) {
  return (
    <div className="rb-toggle">
      {[
        ['auto', 'Auto'],
        ['sales', 'Sales'],
        ['non-sales', 'Non-Sales'],
      ].map(([id, label]) => (
        <button key={id} type="button" className={value === id ? 'is-on' : ''} onClick={() => onChange(id)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export default function ResumeBuilderApp() {
  const [booting, setBooting] = useState(true);
  const [configured, setConfigured] = useState(true);
  const [configError, setConfigError] = useState('');
  const [authed, setAuthed] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [intakeMode, setIntakeMode] = useState('paste');
  const [paste, setPaste] = useState('');
  const [pasteTitle, setPasteTitle] = useState('');
  const [scratchRoles, setScratchRoles] = useState([emptyScratchRole()]);
  const [dragOver, setDragOver] = useState(false);
  const [roles, setRoles] = useState([]);
  const [step, setStep] = useState('input');
  const [roleIndex, setRoleIndex] = useState(0);
  const [history, setHistory] = useState([]);
  const [draftAnswer, setDraftAnswer] = useState('');
  const [readyToGenerate, setReadyToGenerate] = useState(false);
  const [bulletFeedback, setBulletFeedback] = useState('');
  const [feedbackInterim, setFeedbackInterim] = useState('');
  const [reviseNotice, setReviseNotice] = useState('');
  const [editingBullets, setEditingBullets] = useState(false);
  const [completed, setCompleted] = useState([]);
  const [copied, setCopied] = useState('');
  const [interviewInterim, setInterviewInterim] = useState('');
  const [expandedTurns, setExpandedTurns] = useState({});
  const fileRef = useRef(null);
  const thinkingRef = useRef(null);

  useEffect(() => {
    if (!busy) return;
    thinkingRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [busy, history.length, step]);

  const currentRole = roles[roleIndex] || null;

  useEffect(() => {
    let cancelled = false;
    api('/api/resume-builder/session')
      .then(({ status, data }) => {
        if (cancelled) return;
        if (status === 503) {
          setConfigured(false);
          setConfigError(data.error || 'Work experience rewriter is not configured.');
        }
        setAuthed(Boolean(data.authenticated));
      })
      .catch(() => {
        if (!cancelled) setError('Could not check access. Refresh and try again.');
      })
      .finally(() => {
        if (!cancelled) setBooting(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function handleUnauthorized(status) {
    if (status === 401) {
      setAuthed(false);
      setError('Session expired. Enter the password again.');
      return true;
    }
    return false;
  }

  async function login(event) {
    event.preventDefault();
    setError('');
    setBusy('login');
    const { ok, data } = await api('/api/resume-builder/auth', {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
    setBusy('');
    if (!ok) {
      setError(data.error || 'That password did not work.');
      return;
    }
    setPassword('');
    setShowPassword(false);
    setAuthed(true);
  }

  async function logout() {
    await api('/api/resume-builder/logout', { method: 'POST' });
    setAuthed(false);
    setStep('input');
    setRoles([]);
    setCompleted([]);
    setHistory([]);
    setScratchRoles([emptyScratchRole()]);
    setPaste('');
    setPasteTitle('');
  }

  function applyTitleOverride(parsedRoles) {
    const title = pasteTitle.trim();
    if (!title || parsedRoles.length !== 1) return parsedRoles;
    return parsedRoles.map((role) => ({ ...role, title }));
  }

  async function parseText(text) {
    setBusy('parse');
    setError('');
    const { ok, status, data } = await api('/api/resume-builder/parse', {
      method: 'POST',
      body: JSON.stringify({ text, title: pasteTitle.trim() }),
    });
    setBusy('');
    if (handleUnauthorized(status)) return;
    if (!ok) {
      setError(data.error || 'Could not find past work experience.');
      return;
    }
    setRoles(applyTitleOverride(data.roles || []));
    setStep('review');
  }

  async function submitPaste(event) {
    event.preventDefault();
    setBusy('extract');
    setError('');
    const extracted = await api('/api/resume-builder/extract', {
      method: 'POST',
      body: JSON.stringify({ text: paste }),
    });
    setBusy('');
    if (handleUnauthorized(extracted.status)) return;
    if (!extracted.ok) {
      setError(extracted.data.error || 'Could not read that work experience.');
      return;
    }
    await parseText(extracted.data.text);
  }

  async function submitFile(file) {
    if (!file) return;
    setBusy('extract');
    setError('');
    const form = new FormData();
    form.append('file', file);
    const extracted = await api('/api/resume-builder/extract', { method: 'POST', body: form });
    setBusy('');
    if (handleUnauthorized(extracted.status)) return;
    if (!extracted.ok) {
      setError(extracted.data.error || 'Could not read that file.');
      return;
    }
    setPaste(extracted.data.text || '');
    await parseText(extracted.data.text);
  }

  function updateRole(id, patch) {
    setRoles((list) => list.map((role) => (role.id === id ? { ...role, ...patch } : role)));
  }

  function updateScratchRole(id, patch) {
    setScratchRoles((list) => list.map((role) => (role.id === id ? { ...role, ...patch } : role)));
  }

  function cleanedRoles(list) {
    return list
      .map((role) => ({
        ...role,
        company: String(role.company || '').trim(),
        title: String(role.title || '').trim(),
        dates: String(role.dates || '').trim(),
        context: String(role.context || '').trim(),
        originalBullets: (role.originalBullets || []).map((item) => item.trim()).filter(Boolean),
        startedFromScratch: Boolean(role.startedFromScratch) || !(role.originalBullets || []).some((item) => String(item || '').trim()),
      }))
      .filter((role) => role.title);
  }

  async function beginInterview(nextRoles) {
    const cleaned = cleanedRoles(nextRoles);
    if (!cleaned.length) {
      setError('Add a Job Position Title for at least one role.');
      return;
    }
    setRoles(cleaned.map((role) => ({
      ...role,
      interviewHistory: [],
      rewrittenBullets: [],
      interviewSlots: [],
      feedbackHistory: [],
    })));
    setRoleIndex(0);
    setCompleted([]);
    resetCurrentJobUi();
    setStep('interview');
    await askInterview(cleaned[0], []);
  }

  function resetCurrentJobUi() {
    setHistory([]);
    setReadyToGenerate(false);
    setDraftAnswer('');
    setBulletFeedback('');
    setFeedbackInterim('');
    setReviseNotice('');
    setError('');
    setEditingBullets(false);
    setCopied('');
    setInterviewInterim('');
    setExpandedTurns({});
  }

  async function startInterview() {
    await beginInterview(roles);
  }

  async function startScratchInterview() {
    await beginInterview(scratchRoles);
  }

  async function askInterview(role, nextHistory) {
    const scopedHistory = historyForCurrentRole(nextHistory, role?.id);
    setBusy('interview');
    setError('');
    const { ok, status, data } = await api('/api/resume-builder/interview', {
      method: 'POST',
      body: JSON.stringify({
        role,
        roleId: role?.id,
        history: scopedHistory,
        slots: role?.interviewSlots || [],
      }),
    });
    setBusy('');
    if (handleUnauthorized(status)) return false;
    if (!ok) {
      setError(data.error || 'Could not start the interview.');
      return false;
    }
    const questions = (Array.isArray(data.questions) ? data.questions : [])
      .map((item) => stripInterviewQuestionNumbering(item))
      .filter(Boolean);
    const lead = String(data.message || '').trim();
    const content = [lead, questions.join('\n')].filter(Boolean).join('\n\n');
    const updatedHistory = [...scopedHistory, { role: 'assistant', content, lead, questions, roleId: role.id }];
    setHistory(updatedHistory);
    setReadyToGenerate(Boolean(data.readyToGenerate));
    setRoles((list) =>
      list.map((item) =>
        item.id === role.id
          ? {
              ...item,
              interviewHistory: updatedHistory,
              interviewReady: Boolean(data.readyToGenerate),
              interviewSlots: Array.isArray(data.slots) ? data.slots : item.interviewSlots || [],
            }
          : item,
      ),
    );
    return true;
  }

  async function sendAnswer(event) {
    event.preventDefault();
    const typed = String(document.getElementById('rb-interview-answer')?.value || draftAnswer || '');
    const answer = combinedSpokenText(typed, interviewInterim);
    if (!answer || !currentRole) return;
    const previousHistory = historyForCurrentRole(history, currentRole.id);
    const nextHistory = [...previousHistory, { role: 'user', content: answer, roleId: currentRole.id }];
    setHistory(nextHistory);
    setDraftAnswer('');
    setInterviewInterim('');
    const ok = await askInterview(currentRole, nextHistory);
    if (!ok) {
      setHistory(previousHistory);
      setDraftAnswer(answer);
    }
  }

  async function verifyAndTighten(bullets, role, serverOverflow = false) {
    const needsClientCheck = timesNewRomanLoaded() && bullets.some((text) => clientOverflowGate(text));
    if (!serverOverflow && !needsClientCheck) return { bullets, overflow: false };
    const { ok, status, data } = await api('/api/resume-builder/tighten', {
      method: 'POST',
      body: JSON.stringify({
        bullets,
        role,
        history: historyForCurrentRole(history, role?.id),
        feedback: bulletFeedback,
        feedbackHistory: role?.feedbackHistory || [],
      }),
    });
    if (handleUnauthorized(status)) return { bullets, overflow: true };
    if (!ok) return { bullets, overflow: true, error: data.error || 'Could not tighten that bullet.' };
    const next = data.bullets || bullets;
    const overflow = Boolean(data.overflow) || (timesNewRomanLoaded() && next.some((text) => clientOverflowGate(text)));
    return { bullets: next, overflow, meta: data.meta || [] };
  }

  function backToInterview() {
    setError('');
    setEditingBullets(false);
    setHistory(historyForCurrentRole(currentRole?.interviewHistory || history, currentRole?.id));
    setReadyToGenerate(Boolean(currentRole?.interviewReady));
    setStep('interview');
  }

  function backToBullets() {
    if (!(currentRole?.rewrittenBullets || []).length) return;
    setError('');
    setStep('edit');
  }

  async function generateBullets() {
    if (!currentRole) return;
    if (!readyToGenerate) return;
    setBusy('generate');
    setError('');
    const { ok, status, data } = await api('/api/resume-builder/generate', {
      method: 'POST',
      body: JSON.stringify({
        role: currentRole,
        roleId: currentRole.id,
        history: historyForCurrentRole(history, currentRole.id),
      }),
    });
    if (handleUnauthorized(status)) {
      setBusy('');
      return;
    }
    if (!ok) {
      setBusy('');
      setError(data.error || 'Could not generate bullets.');
      return;
    }
    const fitted = await verifyAndTighten(bulletStrings(data.bullets), currentRole, Boolean(data.overflow));
    const tightened = bulletStrings(fitted.bullets);
    setBusy('');
    if (data.overflow || fitted.overflow) {
      setError('One or more bullets are still over 555px. Edit them or try Generate again.');
    }
    setRoles((list) =>
      list.map((role, index) =>
        index === roleIndex ? { ...role, rewrittenBullets: tightened, bulletMeta: data.meta || [] } : role,
      ),
    );
    setBulletFeedback('');
    setFeedbackInterim('');
    setReviseNotice('');
    setEditingBullets(false);
    setStep('edit');
  }

  async function submitBulletFeedback(event) {
    event.preventDefault();
    const typed = String(document.getElementById('rb-bullet-feedback')?.value || bulletFeedback || '');
    const feedback = combinedSpokenText(typed, feedbackInterim);
    if (!feedback || !currentRole) return;
    const currentBullets = bulletStrings(currentRole.rewrittenBullets);
    if (currentBullets.length !== 4) {
      setError('The current 4 bullets are required to apply feedback.');
      return;
    }
    setBusy('revise');
    setError('');
    setReviseNotice('');
    const { ok, status, data } = await api('/api/resume-builder/generate', {
      method: 'POST',
      body: JSON.stringify({
        role: currentRole,
        roleId: currentRole.id,
        history: historyForCurrentRole(history, currentRole.id),
        bullets: currentBullets,
        feedback,
        feedbackHistory: currentRole.feedbackHistory || [],
      }),
    });
    if (handleUnauthorized(status)) {
      setBusy('');
      setError('Session expired. Enter the password again.');
      return;
    }
    if (!ok) {
      setBusy('');
      setError(data.error || 'Could not update the bullets.');
      return;
    }
    const revised = bulletStrings(data.bullets);
    if (revised.length !== 4) {
      setBusy('');
      setError('The updated bullets did not come back. Try again.');
      return;
    }
    const fitted = await verifyAndTighten(revised, currentRole, Boolean(data.overflow));
    const tightened = bulletStrings(fitted.bullets);
    if (tightened.length !== 4) {
      setBusy('');
      setError('Could not update the bullets.');
      return;
    }
    if (Boolean(data.overflow) || fitted.overflow) {
      setBusy('');
      setError('One or more bullets are still over 555px. Edit them or send a shorter correction.');
      return;
    }
    const unchanged = tightened.every(
      (bullet, index) => bullet.replace(/[.]+$/, '') === currentBullets[index].replace(/[.]+$/, ''),
    );
    setBusy('');
    if (unchanged) {
      setError('The bullets did not change. Add a more specific correction and try again.');
      return;
    }
    setRoles((list) =>
      list.map((role, index) =>
        index === roleIndex
          ? {
              ...role,
              rewrittenBullets: tightened,
              bulletMeta: fitted.meta || data.meta || [],
              feedbackHistory: [...(role.feedbackHistory || []), feedback],
            }
          : role,
      ),
    );
    setBulletFeedback('');
    setFeedbackInterim('');
    setReviseNotice('Bullets updated');
  }

  function buildDebugLog() {
    const role = currentRole || {};
    const transcript = historyForCurrentRole(history, role.id).map((turn) => ({
      role: turn.role,
      content: chatTurnPlainText(turn),
    }));
    const bullets = bulletStrings(role.rewrittenBullets).map((text) => ({
      text,
      widthPx: Math.round(measureClientWidth(text) * 10) / 10,
    }));
    return JSON.stringify(
      {
        roleTitle: role.title || '',
        mode: role.startedFromScratch || !(role.originalBullets || []).length ? 'scratch' : 'pasted',
        originalBullets: role.originalBullets || [],
        transcript,
        generatedBullets: bullets,
        feedbackTurns: role.feedbackHistory || [],
      },
      null,
      2,
    );
  }

  async function copyDebugLog() {
    await markCopied('debug', buildDebugLog());
  }

  async function saveRoleAndContinue() {
    if (!currentRole) return;
    const bullets = bulletStrings(currentRole.rewrittenBullets);
    if (bullets.length !== 4) {
      setError('Finish the 4 bullets for this job before moving on.');
      return;
    }
    const finished = {
      ...currentRole,
      rewrittenBullets: bullets,
      interviewHistory: historyForCurrentRole(history, currentRole.id),
    };
    const nextCompleted = [...completed.filter((role) => role.id !== finished.id), finished];
    setCompleted(nextCompleted);
    if (roleIndex + 1 >= roles.length) {
      setStep('done');
      return;
    }
    const nextIndex = roleIndex + 1;
    const nextRole = {
      ...roles[nextIndex],
      interviewHistory: [],
      interviewReady: false,
      rewrittenBullets: [],
      interviewSlots: [],
      feedbackHistory: [],
    };
    setRoles((list) => list.map((role, index) => (index === nextIndex ? nextRole : role)));
    setRoleIndex(nextIndex);
    resetCurrentJobUi();
    setStep('interview');
    await askInterview(nextRole, []);
  }

  async function markCopied(label, value, html) {
    try {
      if (html) await copyRichText(value, html);
      else await copyText(value);
      setCopied(label);
      setTimeout(() => setCopied(''), 2000);
    } catch {
      setError('Copy failed. Select the text and copy it manually.');
    }
  }

  const allCopy = useMemo(
    () => completed.map(formatRoleCopy).join('\n\n'),
    [completed],
  );

  if (booting) {
    return (
      <div className="rb rb-step-boot">
        <div className="rb-wrap">
          <p className="rb-muted">Checking access…</p>
        </div>
      </div>
    );
  }

  return (
    <div className={`rb rb-step-${step}${busy ? ' is-busy' : ''}`}>
      <header className="rb-nav">
        <img src="/images/logo-white-bg.png" alt="The Serial Sales Community" className="rb-nav__logo" />
        <p className="rb-nav__title">Work Experience Bullet Rewriter</p>
        {authed ? (
          <button type="button" className="rb-nav__lock" onClick={logout}>
            Lock
          </button>
        ) : null}
      </header>

      <div className="rb-wrap">
        {!configured ? (
          <div className="rb-card rb-gate">
            <p className="rb-eyebrow">Server setup</p>
            <h1 className="rb-h1">Work experience rewriter unavailable</h1>
            <p className="rb-error">{configError}</p>
          </div>
        ) : null}

        {configured && !authed ? (
          <form className="rb-card rb-gate" onSubmit={login}>
            <p className="rb-eyebrow">Private tool</p>
            <h1 className="rb-h1">Enter the password</h1>
            <p className="rb-lead" style={{ marginBottom: 16 }}>
              This TSSC work experience bullet rewriter is password gated.
            </p>
            {error ? <p className="rb-error">{error}</p> : null}
            <label className="rb-label" htmlFor="rb-password">
              Password
            </label>
            <div className="rb-password">
              <input
                id="rb-password"
                className="rb-input"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              <button
                type="button"
                className="rb-password__toggle"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
              >
                {showPassword ? 'Hide password' : 'Show password'}
              </button>
            </div>
            <div style={{ height: 12 }} />
            <button className="rb-btn rb-btn--brand" type="submit" disabled={busy === 'login'}>
              {busy === 'login' ? 'Checking…' : 'Unlock'}
            </button>
          </form>
        ) : null}

        {configured && authed ? (
          <>
            {step === 'input' || step === 'review' || step === 'done' ? (
              <div className="rb-hero">
                <p className="rb-eyebrow">TSSC member tool</p>
                <h1 className="rb-h1">Rewrite Work Experience bullets for past jobs.</h1>
                <p className="rb-lead">
                  Work Experience bullets only. Paste, upload, or start from scratch, then copy four quantified bullets
                  sized for Google Docs.
                </p>
              </div>
            ) : null}

            {error ? <p className="rb-error">{error}</p> : null}

            <div className="rb-grid">
              <section className="rb-card rb-card--main">
                {step === 'input' ? (
                  <div>
                    <h2>1. Add past work experience</h2>
                    <p className="rb-muted">
                      Work Experience bullets only. Summary, header, education, and skills are ignored.
                    </p>
                    <div className="rb-modes" role="tablist" aria-label="How to add past jobs">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={intakeMode === 'paste'}
                        className={intakeMode === 'paste' ? 'is-on' : ''}
                        onClick={() => setIntakeMode('paste')}
                      >
                        Paste past work experience
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={intakeMode === 'upload'}
                        className={intakeMode === 'upload' ? 'is-on' : ''}
                        onClick={() => setIntakeMode('upload')}
                      >
                        Upload a file
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={intakeMode === 'scratch'}
                        className={intakeMode === 'scratch' ? 'is-on' : ''}
                        onClick={() => setIntakeMode('scratch')}
                      >
                        Start from scratch
                      </button>
                    </div>

                    {intakeMode === 'paste' ? (
                      <form onSubmit={submitPaste}>
                        <label className="rb-label" htmlFor="rb-paste-title">
                          Job Position Title
                        </label>
                        <input
                          id="rb-paste-title"
                          className="rb-input"
                          value={pasteTitle}
                          onChange={(event) => setPasteTitle(event.target.value)}
                          placeholder="Account Executive, High-Ticket Closer, Operations Manager"
                        />
                        <p className="rb-hint">Optional override if you are pasting a single job.</p>
                        <label className="rb-label" htmlFor="rb-paste">
                          Paste past work experience
                        </label>
                        <textarea
                          id="rb-paste"
                          className="rb-textarea"
                          value={paste}
                          onChange={(event) => setPaste(event.target.value)}
                          placeholder="Paste your past jobs or your full resume. We only extract and rewrite your Work Experience bullet points."
                        />
                        <VoiceMemoButton value={paste} onChange={setPaste} disabled={Boolean(busy)} />
                        <p className="rb-hint">
                          Paste your past jobs or your full resume. We only extract and rewrite your Work Experience
                          bullet points.
                        </p>
                        <button className="rb-btn rb-btn--brand" type="submit" disabled={Boolean(busy)}>
                          {busy ? 'Reading work experience...' : 'Rewrite my experience'}
                        </button>
                        {busy === 'extract' || busy === 'parse' ? (
                          <div ref={thinkingRef}>
                            <ThinkingStatus className="rb-thinking--inline" />
                          </div>
                        ) : null}
                      </form>
                    ) : null}

                    {intakeMode === 'upload' ? (
                      <div>
                        <label className="rb-label" htmlFor="rb-upload-title">
                          Job Position Title
                        </label>
                        <input
                          id="rb-upload-title"
                          className="rb-input"
                          value={pasteTitle}
                          onChange={(event) => setPasteTitle(event.target.value)}
                          placeholder="Account Executive, High-Ticket Closer, Operations Manager"
                        />
                        <p className="rb-hint">Optional override if the file has a single job.</p>
                        <div
                          className={`rb-drop${dragOver ? ' is-over' : ''}`}
                          onDragOver={(event) => {
                            event.preventDefault();
                            setDragOver(true);
                          }}
                          onDragLeave={() => setDragOver(false)}
                          onDrop={(event) => {
                            event.preventDefault();
                            setDragOver(false);
                            submitFile(event.dataTransfer.files?.[0]);
                          }}
                        >
                          <p className="rb-muted">Drop a .pdf or .docx of past jobs or a full resume. 5 MB max.</p>
                          <p className="rb-hint">We only extract and rewrite Work Experience bullet points.</p>
                          <div style={{ height: 10 }} />
                          <button type="button" className="rb-btn rb-btn--ghost" onClick={() => fileRef.current?.click()}>
                            Choose file
                          </button>
                          <input
                            ref={fileRef}
                            type="file"
                            accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                            hidden
                            onChange={(event) => submitFile(event.target.files?.[0])}
                          />
                        </div>
                        {busy ? (
                          <div ref={thinkingRef}>
                            <ThinkingStatus className="rb-thinking--inline" />
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {intakeMode === 'scratch' ? (
                      <div>
                        <p className="rb-muted">
                          No resume or bullet points needed. Enter the job title, then type or speak what you did.
                        </p>
                        <div style={{ height: 12 }} />
                        {scratchRoles.map((role, index) => (
                          <div className="rb-role rb-role--scratch" key={role.id}>
                            <div className="rb-role__top">
                              <p className="rb-label" style={{ margin: 0 }}>
                                Role {index + 1}
                              </p>
                              {scratchRoles.length > 1 ? (
                                <button
                                  type="button"
                                  className="rb-btn rb-btn--ghost rb-btn--small"
                                  onClick={() => setScratchRoles((list) => list.filter((item) => item.id !== role.id))}
                                >
                                  Remove
                                </button>
                              ) : null}
                            </div>
                            <label className="rb-label" htmlFor={`rb-scratch-title-${role.id}`}>
                              Job Position Title <span className="rb-required">required</span>
                            </label>
                            <input
                              id={`rb-scratch-title-${role.id}`}
                              className="rb-input"
                              value={role.title}
                              onChange={(event) => updateScratchRole(role.id, { title: event.target.value })}
                              placeholder="Account Executive, High-Ticket Closer, Operations Manager"
                              required
                            />
                            <div className="rb-scratch-grid">
                              <div>
                                <label className="rb-label" htmlFor={`rb-scratch-company-${role.id}`}>
                                  Company
                                </label>
                                <input
                                  id={`rb-scratch-company-${role.id}`}
                                  className="rb-input"
                                  value={role.company}
                                  onChange={(event) => updateScratchRole(role.id, { company: event.target.value })}
                                  placeholder="Optional"
                                />
                              </div>
                              <div>
                                <label className="rb-label" htmlFor={`rb-scratch-dates-${role.id}`}>
                                  Dates
                                </label>
                                <input
                                  id={`rb-scratch-dates-${role.id}`}
                                  className="rb-input"
                                  value={role.dates}
                                  onChange={(event) => updateScratchRole(role.id, { dates: event.target.value })}
                                  placeholder="Optional"
                                />
                              </div>
                            </div>
                            <p className="rb-label">Role type</p>
                            <RoleTypeToggle
                              value={role.roleType}
                              onChange={(roleType) => updateScratchRole(role.id, { roleType })}
                            />
                            <label className="rb-label" htmlFor={`rb-scratch-context-${role.id}`}>
                              What did you do?
                            </label>
                            <textarea
                              id={`rb-scratch-context-${role.id}`}
                              className="rb-textarea"
                              value={role.context}
                              onChange={(event) => updateScratchRole(role.id, { context: event.target.value })}
                              placeholder="Optional brain dump. Type or use Voice memo. No existing bullets required."
                            />
                            <VoiceMemoButton
                              value={role.context}
                              onChange={(context) => updateScratchRole(role.id, { context })}
                              disabled={Boolean(busy)}
                            />
                          </div>
                        ))}
                        <div className="rb-row">
                          <button
                            type="button"
                            className="rb-btn rb-btn--ghost"
                            onClick={() => setScratchRoles((list) => [...list, emptyScratchRole()])}
                          >
                            Add another role
                          </button>
                          <button
                            type="button"
                            className="rb-btn rb-btn--brand"
                            onClick={startScratchInterview}
                            disabled={Boolean(busy)}
                          >
                            Rewrite my experience
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {step === 'review' ? (
                  <div>
                    <h2>2. Review past jobs</h2>
                    <p className="rb-muted">
                      Confirm each Job Position Title, toggle Auto / Sales / Non-Sales, remove a job, or add one that was
                      missed. Only Work Experience bullets are rewritten. We interview, write, review, and finalize one
                      job at a time. Finish each job completely before the next interview starts.
                    </p>
                    <div style={{ height: 12 }} />
                    {roles.map((role) => (
                      <div className="rb-role" key={role.id}>
                        <div className="rb-role__top">
                          <RoleTypeToggle
                            value={role.roleType || 'auto'}
                            onChange={(roleType) => updateRole(role.id, { roleType })}
                          />
                          <button
                            type="button"
                            className="rb-btn rb-btn--ghost rb-btn--small"
                            onClick={() => setRoles((list) => list.filter((item) => item.id !== role.id))}
                          >
                            Remove
                          </button>
                        </div>
                        <div style={{ height: 10 }} />
                        <label className="rb-label" htmlFor={`rb-role-title-${role.id}`}>
                          Job Position Title
                        </label>
                        <input
                          id={`rb-role-title-${role.id}`}
                          className="rb-input"
                          value={role.title}
                          onChange={(event) => updateRole(role.id, { title: event.target.value })}
                          placeholder="Account Executive, High-Ticket Closer, Operations Manager"
                        />
                        <div style={{ height: 8 }} />
                        <input
                          className="rb-input"
                          value={role.company}
                          onChange={(event) => updateRole(role.id, { company: event.target.value })}
                          placeholder="Company"
                        />
                        <div style={{ height: 8 }} />
                        <input
                          className="rb-input"
                          value={role.dates}
                          onChange={(event) => updateRole(role.id, { dates: event.target.value })}
                          placeholder="Dates"
                        />
                        <div style={{ height: 8 }} />
                        <label className="rb-label" htmlFor={`rb-role-bullets-${role.id}`}>
                          Original work experience bullets
                        </label>
                        <textarea
                          id={`rb-role-bullets-${role.id}`}
                          className="rb-textarea"
                          style={{ minHeight: 90 }}
                          value={(role.originalBullets || []).join('\n')}
                          onChange={(event) =>
                            updateRole(role.id, { originalBullets: event.target.value.split('\n') })
                          }
                          placeholder="One bullet per line. Optional if you will describe the job in the interview."
                        />
                        <VoiceMemoButton
                          value={(role.originalBullets || []).join('\n')}
                          onChange={(text) => updateRole(role.id, { originalBullets: text.split('\n') })}
                          disabled={Boolean(busy)}
                        />
                      </div>
                    ))}
                    <div className="rb-row">
                      <button type="button" className="rb-btn rb-btn--ghost" onClick={() => setRoles((list) => [...list, emptyRole()])}>
                        Add a missed job
                      </button>
                      <button type="button" className="rb-btn rb-btn--brand" onClick={startInterview} disabled={Boolean(busy)}>
                        Start interviews
                      </button>
                    </div>
                  </div>
                ) : null}

                {step === 'interview' && currentRole ? (
                  <div className="rb-interview">
                    <div className="rb-interview__head">
                      <p className="rb-progress">{roleProgressLabel(currentRole, roleIndex, roles.length)}</p>
                      <CopyDebugButton onCopy={copyDebugLog} copied={copied === 'debug'} />
                    </div>
                    <h2>3. Fill in the missing details</h2>
                    <p className="rb-muted">
                      This conversation is only about this job. Answer thoroughly. We will finish this job, including the
                      4 bullets and any revisions, before starting the next job.
                    </p>
                    <label className="rb-label" htmlFor="rb-interview-title">
                      Job Position Title
                    </label>
                    <input
                      id="rb-interview-title"
                      className="rb-input"
                      value={currentRole.title}
                      onChange={(event) => updateRole(currentRole.id, { title: event.target.value })}
                      placeholder="Account Executive, High-Ticket Closer, Operations Manager"
                    />
                    {(currentRole.originalBullets || []).length ? (
                      <ul className="rb-original">
                        {(currentRole.originalBullets || []).map((bullet, index) => (
                          <li key={`${currentRole.id}-orig-${index}`}>{bullet}</li>
                        ))}
                      </ul>
                    ) : null}
                    <div className="rb-chat">
                      {history.map((turn, index) => {
                        const exchanges = Math.ceil(history.length / 2);
                        const condensed = exchanges > 2 && index < history.length - 2;
                        return (
                          <ChatTurn
                            key={`${turn.role}-${index}`}
                            turn={turn}
                            condensed={condensed}
                            expanded={Boolean(expandedTurns[index])}
                            onToggle={() =>
                              setExpandedTurns((current) => ({ ...current, [index]: !current[index] }))
                            }
                          />
                        );
                      })}
                      {busy === 'interview' ? <ThinkingBubble bubbleRef={thinkingRef} label="Thinking..." /> : null}
                    </div>
                    {busy === 'generate' ? (
                      <div ref={thinkingRef} className="rb-generate-wait">
                        <p className="rb-label">Writing your 4 bullets...</p>
                        <ThinkingStatus label="Writing your 4 bullets..." />
                      </div>
                    ) : null}
                    <form className="rb-interview__composer" onSubmit={sendAnswer}>
                      <textarea
                        id="rb-interview-answer"
                        className="rb-textarea"
                        value={draftAnswer}
                        onChange={(event) => setDraftAnswer(event.target.value)}
                        placeholder="Answer with honest numbers, estimates, or ranges."
                      />
                      <VoiceMemoButton
                        key={`chat-voice-${history.length}`}
                        value={draftAnswer}
                        onChange={setDraftAnswer}
                        onInterimChange={setInterviewInterim}
                        disabled={Boolean(busy)}
                      />
                      <div className="rb-row" style={{ marginTop: 10 }}>
                        <button
                          className="rb-btn rb-btn--brand"
                          type="submit"
                          disabled={Boolean(busy) || !combinedSpokenText(draftAnswer, interviewInterim)}
                        >
                          {busy === 'interview' ? 'Thinking...' : 'Send answer'}
                        </button>
                        {readyToGenerate ? (
                          <button className="rb-btn rb-btn--ghost" type="button" onClick={() => generateBullets()} disabled={Boolean(busy)}>
                            {busy === 'generate' ? 'Writing your 4 bullets...' : 'Generate 4 bullets'}
                          </button>
                        ) : null}
                        {(currentRole.rewrittenBullets || []).length ? (
                          <button className="rb-btn rb-btn--ghost" type="button" onClick={backToBullets} disabled={Boolean(busy)}>
                            Back to bullets
                          </button>
                        ) : null}
                        {busy === 'interview' ? <ThinkingStatus className="rb-thinking--inline" label="Thinking..." /> : null}
                        {busy === 'generate' ? (
                          <ThinkingStatus className="rb-thinking--inline" label="Writing your 4 bullets..." />
                        ) : null}
                      </div>
                    </form>
                  </div>
                ) : null}

                {step === 'edit' && currentRole ? (
                  <div className="rb-review">
                    <div className="rb-interview__head">
                      <p className="rb-progress">{roleProgressLabel(currentRole, roleIndex, roles.length)}</p>
                      <CopyDebugButton onCopy={copyDebugLog} copied={copied === 'debug'} />
                    </div>
                    <h2>4. Copy your 1-line Work Experience bullets</h2>
                    <p className="rb-muted">
                      These 4 bullets are ready to paste under this job in Google Docs. Copy them in one click. Review and
                      revise these 4 bullets until they are right. Save this job only after you are done. The next job
                      gets its own full interview.
                    </p>
                    {busy === 'revise' ? (
                      <div ref={thinkingRef} className="rb-generate-wait">
                        <ThinkingStatus label="Updating bullets..." />
                      </div>
                    ) : null}
                    <div className="rb-bullet-block">
                      <ul>
                        {bulletCopyLines(currentRole.rewrittenBullets).map((bullet, index) => (
                          <li key={`${currentRole.id}-${index}`}>• {bullet}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="rb-row rb-copy-row">
                      <button
                        type="button"
                        className="rb-btn rb-btn--brand"
                        onClick={() =>
                          markCopied(
                            'four',
                            bulletsPlain(currentRole.rewrittenBullets),
                            bulletsHtml(currentRole.rewrittenBullets),
                          )
                        }
                      >
                        {copied === 'four' ? 'Copied!' : 'Copy all 4 bullets'}
                      </button>
                      <button
                        type="button"
                        className="rb-btn rb-btn--ghost"
                        onClick={() => setEditingBullets((value) => !value)}
                      >
                        {editingBullets ? 'Hide manual edits' : 'Edit manually'}
                      </button>
                      <button
                        type="button"
                        className="rb-btn rb-btn--ghost"
                        onClick={backToInterview}
                        disabled={Boolean(busy)}
                      >
                        Back to interview
                      </button>
                    </div>
                    {editingBullets ? (
                      <div className="rb-manual-edit">
                        {(currentRole.rewrittenBullets || []).map((bullet, index) => {
                          const fit = bulletFitLabel(bullet);
                          return (
                            <label className="rb-label" key={`${currentRole.id}-edit-${index}`} htmlFor={`rb-bullet-edit-${index}`}>
                              Bullet {index + 1}
                              <textarea
                                id={`rb-bullet-edit-${index}`}
                                className="rb-textarea"
                                style={{ minHeight: 64, marginTop: 6 }}
                                value={bullet}
                                onChange={(event) => {
                                  const next = [...currentRole.rewrittenBullets];
                                  next[index] = event.target.value.replace(/\u00B7/g, '|').replace(/[\u2014\u2013]/g, '-');
                                  updateRole(currentRole.id, { rewrittenBullets: next });
                                }}
                              />
                              <span className={`rb-fit ${fit.fits ? 'is-fit' : 'is-over'}`}>
                                {fit.fitText} ({fit.width}px) | {fit.periodText}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    ) : null}
                    <form className="rb-feedback" onSubmit={submitBulletFeedback}>
                      <label className="rb-label" htmlFor="rb-bullet-feedback">
                        Feedback or clarification
                      </label>
                      <textarea
                        id="rb-bullet-feedback"
                        className="rb-textarea"
                        style={{ minHeight: 90 }}
                        value={bulletFeedback}
                        onChange={(event) => {
                          setBulletFeedback(event.target.value);
                          setReviseNotice('');
                        }}
                        placeholder="Spot something inaccurate or want a tweak? Tell us what to change..."
                      />
                      <VoiceMemoButton
                        key={`bullet-feedback-${roleIndex}`}
                        value={bulletFeedback}
                        onChange={setBulletFeedback}
                        onInterimChange={setFeedbackInterim}
                        disabled={Boolean(busy)}
                      />
                      {error && step === 'edit' ? <p className="rb-error">{error}</p> : null}
                      {reviseNotice ? <p className="rb-ok">{reviseNotice}</p> : null}
                      <div className="rb-row" style={{ marginTop: 10 }}>
                        <button
                          className="rb-btn rb-btn--brand"
                          type="submit"
                          disabled={Boolean(busy) || !combinedSpokenText(bulletFeedback, feedbackInterim)}
                        >
                          {busy === 'revise' ? 'Updating bullets...' : 'Update bullets'}
                        </button>
                        {busy === 'revise' ? (
                          <ThinkingStatus className="rb-thinking--inline" label="Updating bullets..." />
                        ) : null}
                      </div>
                    </form>
                    <div className="rb-row">
                      <button type="button" className="rb-btn rb-btn--brand" onClick={saveRoleAndContinue} disabled={Boolean(busy)}>
                        {roleIndex + 1 >= roles.length ? 'Finish this job' : 'Save this job and start the next interview'}
                      </button>
                    </div>
                  </div>
                ) : null}

                {step === 'done' ? (
                  <div>
                    <h2>Rewritten Work Experience bullets are ready</h2>
                    <p className="rb-muted">Copy the bullets and paste them into Google Docs. No file export is needed.</p>
                    <div style={{ height: 12 }} />
                    <button
                      type="button"
                      className="rb-btn rb-btn--brand"
                      onClick={() =>
                        markCopied(
                          'all',
                          allCopy,
                          completed.map((role) => formatRoleHtml(role)).join(''),
                        )
                      }
                    >
                      {copied === 'all' ? 'Copied!' : 'Copy all roles'}
                    </button>
                    {copied ? <p className="rb-ok">Copied!</p> : null}
                  </div>
                ) : null}
              </section>

              <aside className="rb-card rb-card--side">
                <h2>Rewritten Work Experience</h2>
                {completed.length === 0 ? (
                  <p className="rb-muted">Finished jobs will land here with their 4 Work Experience bullets.</p>
                ) : (
                  completed.map((role) => (
                    <div className="rb-summary-role" key={role.id}>
                      <h3>{roleHeader(role)}</h3>
                      {(role.rewrittenBullets || []).map((bullet, index) => (
                        <p key={`${role.id}-sum-${index}`}>• {cleanBulletCopyText(bullet)}</p>
                      ))}
                      <button
                        type="button"
                        className="rb-btn rb-btn--ghost rb-btn--small"
                        onClick={() => markCopied(role.id, formatRoleCopy(role), formatRoleHtml(role))}
                      >
                        {copied === role.id ? 'Copied!' : 'Copy 4 bullets'}
                      </button>
                    </div>
                  ))
                )}
                {completed.length ? (
                  <button
                    type="button"
                    className="rb-btn rb-btn--brand"
                    onClick={() =>
                      markCopied(
                        'all-side',
                        allCopy,
                        completed.map((role) => formatRoleHtml(role)).join(''),
                      )
                    }
                  >
                    {copied === 'all-side' ? 'Copied!' : 'Copy all roles'}
                  </button>
                ) : null}
                {copied ? <p className="rb-ok">Copied!</p> : null}
              </aside>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
