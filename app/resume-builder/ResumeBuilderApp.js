'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

const WIDTH_LIMIT = 555;
const CHAR_BUDGET = 95;

function measureClientWidth(text) {
  if (typeof document === 'undefined') return 0;
  const canvas = measureClientWidth.canvas || (measureClientWidth.canvas = document.createElement('canvas'));
  const ctx = canvas.getContext('2d');
  ctx.font = '11pt "Times New Roman", Times, serif';
  return ctx.measureText(String(text || '')).width;
}

function clientFits(text) {
  const value = String(text || '').trim();
  return value.length > 0 && value.length <= CHAR_BUDGET && measureClientWidth(value) <= WIDTH_LIMIT;
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: 'include',
    ...options,
    headers: {
      ...(options.body && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}

function copyText(value) {
  return navigator.clipboard.writeText(value);
}

function formatRoleCopy(role) {
  const header = `${role.company} - ${role.title}${role.dates ? ` (${role.dates})` : ''}`;
  const bullets = (role.rewrittenBullets || []).map((bullet) => `• ${bullet}`).join('\n');
  return `${header}\n${bullets}`;
}

function emptyRole() {
  return {
    id: `manual-${Date.now()}`,
    company: '',
    title: '',
    dates: '',
    roleType: 'sales',
    originalBullets: [''],
  };
}

export default function ResumeBuilderApp() {
  const [booting, setBooting] = useState(true);
  const [configured, setConfigured] = useState(true);
  const [configError, setConfigError] = useState('');
  const [authed, setAuthed] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [paste, setPaste] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [roles, setRoles] = useState([]);
  const [step, setStep] = useState('input');
  const [roleIndex, setRoleIndex] = useState(0);
  const [history, setHistory] = useState([]);
  const [draftAnswer, setDraftAnswer] = useState('');
  const [readyToGenerate, setReadyToGenerate] = useState(false);
  const [completed, setCompleted] = useState([]);
  const [copied, setCopied] = useState('');
  const fileRef = useRef(null);

  const currentRole = roles[roleIndex] || null;

  useEffect(() => {
    let cancelled = false;
    api('/api/resume-builder/session')
      .then(({ status, data }) => {
        if (cancelled) return;
        if (status === 503) {
          setConfigured(false);
          setConfigError(data.error || 'Resume builder is not configured.');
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
    setAuthed(true);
  }

  async function logout() {
    await api('/api/resume-builder/logout', { method: 'POST' });
    setAuthed(false);
    setStep('input');
    setRoles([]);
    setCompleted([]);
    setHistory([]);
  }

  async function parseText(text) {
    setBusy('parse');
    setError('');
    const { ok, status, data } = await api('/api/resume-builder/parse', {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
    setBusy('');
    if (handleUnauthorized(status)) return;
    if (!ok) {
      setError(data.error || 'Could not parse work experience.');
      return;
    }
    setRoles(data.roles || []);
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
      setError(extracted.data.error || 'Could not read that resume.');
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

  async function startInterview() {
    const cleaned = roles
      .map((role) => ({
        ...role,
        company: role.company.trim(),
        title: role.title.trim(),
        originalBullets: (role.originalBullets || []).map((item) => item.trim()).filter(Boolean),
      }))
      .filter((role) => role.company && role.title);
    if (!cleaned.length) {
      setError('Keep at least one role with a company and title.');
      return;
    }
    setRoles(cleaned);
    setRoleIndex(0);
    setCompleted([]);
    setStep('interview');
    await askInterview(cleaned[0], []);
  }

  async function askInterview(role, nextHistory) {
    setBusy('interview');
    setError('');
    const { ok, status, data } = await api('/api/resume-builder/interview', {
      method: 'POST',
      body: JSON.stringify({ role, history: nextHistory }),
    });
    setBusy('');
    if (handleUnauthorized(status)) return;
    if (!ok) {
      setError(data.error || 'Could not start the interview.');
      return;
    }
    const questions = (data.questions || []).map((item, index) => `${index + 1}. ${item}`).join('\n');
    const message = [data.message, questions].filter(Boolean).join('\n\n');
    setHistory([...nextHistory, { role: 'assistant', content: message }]);
    setReadyToGenerate(Boolean(data.readyToGenerate));
  }

  async function sendAnswer(event) {
    event.preventDefault();
    const answer = draftAnswer.trim();
    if (!answer || !currentRole) return;
    const nextHistory = [...history, { role: 'user', content: answer }];
    setHistory(nextHistory);
    setDraftAnswer('');
    await askInterview(currentRole, nextHistory);
  }

  async function verifyAndTighten(bullets, role) {
    const measured = bullets.map((text) => ({ text, fits: clientFits(text) }));
    if (measured.every((item) => item.fits)) return bullets;
    const { ok, status, data } = await api('/api/resume-builder/tighten', {
      method: 'POST',
      body: JSON.stringify({ bullets }),
    });
    if (handleUnauthorized(status)) return bullets;
    if (!ok) return bullets;
    return data.bullets || bullets;
  }

  async function generateBullets(skipInterview) {
    if (!currentRole) return;
    setBusy('generate');
    setError('');
    const { ok, status, data } = await api('/api/resume-builder/generate', {
      method: 'POST',
      body: JSON.stringify({ role: currentRole, history, skipInterview }),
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
    const tightened = await verifyAndTighten(data.bullets || [], currentRole);
    setBusy('');
    setRoles((list) =>
      list.map((role, index) => (index === roleIndex ? { ...role, rewrittenBullets: tightened } : role)),
    );
    setStep('edit');
  }

  async function tightenOne(index) {
    const bullets = currentRole?.rewrittenBullets || [];
    setBusy(`tighten-${index}`);
    const { ok, status, data } = await api('/api/resume-builder/tighten', {
      method: 'POST',
      body: JSON.stringify({ bullet: bullets[index] }),
    });
    setBusy('');
    if (handleUnauthorized(status)) return;
    if (!ok) {
      setError(data.error || 'Could not tighten that bullet.');
      return;
    }
    const next = [...bullets];
    next[index] = data.bullets?.[0] || next[index];
    updateRole(currentRole.id, { rewrittenBullets: next });
  }

  async function regenerateOne(index) {
    const bullets = currentRole?.rewrittenBullets || [];
    setBusy(`regen-${index}`);
    const { ok, status, data } = await api('/api/resume-builder/regenerate', {
      method: 'POST',
      body: JSON.stringify({ role: currentRole, history, bullet: bullets[index], index }),
    });
    setBusy('');
    if (handleUnauthorized(status)) return;
    if (!ok) {
      setError(data.error || 'Could not regenerate that bullet.');
      return;
    }
    let nextBullet = data.bullet;
    if (!clientFits(nextBullet)) {
      const tightened = await verifyAndTighten([nextBullet], currentRole);
      nextBullet = tightened[0] || nextBullet;
    }
    const next = [...bullets];
    next[index] = nextBullet;
    updateRole(currentRole.id, { rewrittenBullets: next });
  }

  async function saveRoleAndContinue() {
    const finished = {
      ...currentRole,
      rewrittenBullets: currentRole.rewrittenBullets || [],
    };
    const nextCompleted = [...completed.filter((role) => role.id !== finished.id), finished];
    setCompleted(nextCompleted);
    if (roleIndex + 1 >= roles.length) {
      setStep('done');
      return;
    }
    const nextIndex = roleIndex + 1;
    setRoleIndex(nextIndex);
    setHistory([]);
    setReadyToGenerate(false);
    setStep('interview');
    await askInterview(roles[nextIndex], []);
  }

  async function markCopied(label, value) {
    try {
      await copyText(value);
      setCopied(label);
      setTimeout(() => setCopied(''), 1600);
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
      <div className="rb">
        <div className="rb-wrap">
          <p className="rb-muted">Checking access…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="rb">
      <header className="rb-nav">
        <img src="/images/logo-white-bg.png" alt="The Serial Sales Community" className="rb-nav__logo" />
        <p className="rb-nav__title">Resume Bullet Rewriter</p>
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
            <h1 className="rb-h1">Resume builder unavailable</h1>
            <p className="rb-error">{configError}</p>
          </div>
        ) : null}

        {configured && !authed ? (
          <form className="rb-card rb-gate" onSubmit={login}>
            <p className="rb-eyebrow">Private tool</p>
            <h1 className="rb-h1">Enter the password</h1>
            <p className="rb-lead" style={{ marginBottom: 16 }}>
              This TSSC resume rewriter is password gated.
            </p>
            {error ? <p className="rb-error">{error}</p> : null}
            <label className="rb-label" htmlFor="rb-password">
              Password
            </label>
            <input
              id="rb-password"
              className="rb-input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <div style={{ height: 12 }} />
            <button className="rb-btn rb-btn--brand" type="submit" disabled={busy === 'login'}>
              {busy === 'login' ? 'Checking…' : 'Unlock'}
            </button>
          </form>
        ) : null}

        {configured && authed ? (
          <>
            <div className="rb-hero">
              <p className="rb-eyebrow">TSSC member tool</p>
              <h1 className="rb-h1">Rewrite experience bullets that fit one line.</h1>
              <p className="rb-lead">
                Paste or upload a resume, confirm each job, answer a short interview, then copy four quantified bullets
                sized for Google Docs.
              </p>
            </div>

            {error ? <p className="rb-error">{error}</p> : null}

            <div className="rb-grid">
              <section className="rb-card">
                {step === 'input' ? (
                  <form onSubmit={submitPaste}>
                    <h2>1. Add your resume</h2>
                    <label className="rb-label" htmlFor="rb-paste">
                      Paste resume text
                    </label>
                    <textarea
                      id="rb-paste"
                      className="rb-textarea"
                      value={paste}
                      onChange={(event) => setPaste(event.target.value)}
                      placeholder="Paste the full resume, including past work experience."
                    />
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
                      <p className="rb-muted">Or drop a .pdf or .docx here. 5 MB max.</p>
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
                    <button className="rb-btn rb-btn--brand" type="submit" disabled={Boolean(busy)}>
                      {busy ? 'Reading resume…' : 'Find work experience'}
                    </button>
                  </form>
                ) : null}

                {step === 'review' ? (
                  <div>
                    <h2>2. Review detected roles</h2>
                    <p className="rb-muted">Toggle Sales vs Non-Sales, remove a job, or add one that was missed.</p>
                    <div style={{ height: 12 }} />
                    {roles.map((role) => (
                      <div className="rb-role" key={role.id}>
                        <div className="rb-role__top">
                          <div className="rb-toggle">
                            <button
                              type="button"
                              className={role.roleType === 'sales' ? 'is-on' : ''}
                              onClick={() => updateRole(role.id, { roleType: 'sales' })}
                            >
                              Sales
                            </button>
                            <button
                              type="button"
                              className={role.roleType === 'non-sales' ? 'is-on' : ''}
                              onClick={() => updateRole(role.id, { roleType: 'non-sales' })}
                            >
                              Non-Sales
                            </button>
                          </div>
                          <button
                            type="button"
                            className="rb-btn rb-btn--ghost rb-btn--small"
                            onClick={() => setRoles((list) => list.filter((item) => item.id !== role.id))}
                          >
                            Remove
                          </button>
                        </div>
                        <div style={{ height: 10 }} />
                        <input
                          className="rb-input"
                          value={role.title}
                          onChange={(event) => updateRole(role.id, { title: event.target.value })}
                          placeholder="Title"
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
                        <textarea
                          className="rb-textarea"
                          style={{ minHeight: 90 }}
                          value={(role.originalBullets || []).join('\n')}
                          onChange={(event) =>
                            updateRole(role.id, { originalBullets: event.target.value.split('\n') })
                          }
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
                  <div>
                    <p className="rb-progress">
                      Role {roleIndex + 1} of {roles.length}: {currentRole.title} at {currentRole.company}
                    </p>
                    <h2>3. Fill in the missing numbers</h2>
                    <p className="rb-muted">
                      {currentRole.roleType === 'sales'
                        ? 'Sales roles: ranking, quota or KPI attainment, and results vs team or industry norms.'
                        : 'Non-sales roles: unique value, team results, time or money saved, volume, and recognition.'}
                    </p>
                    <ul className="rb-original">
                      {(currentRole.originalBullets || []).map((bullet) => (
                        <li key={bullet}>{bullet}</li>
                      ))}
                    </ul>
                    <div className="rb-chat">
                      {history.map((turn, index) => (
                        <div key={`${turn.role}-${index}`} className={`rb-bubble rb-bubble--${turn.role === 'assistant' ? 'ai' : 'user'}`}>
                          {turn.content}
                        </div>
                      ))}
                    </div>
                    <form onSubmit={sendAnswer}>
                      <textarea
                        className="rb-textarea"
                        style={{ minHeight: 90 }}
                        value={draftAnswer}
                        onChange={(event) => setDraftAnswer(event.target.value)}
                        placeholder="Answer with honest numbers or ranges. Do not guess fake precision."
                      />
                      <div className="rb-row" style={{ marginTop: 10 }}>
                        <button className="rb-btn rb-btn--brand" type="submit" disabled={Boolean(busy) || !draftAnswer.trim()}>
                          {busy === 'interview' ? 'Asking…' : 'Send answer'}
                        </button>
                        <button
                          className="rb-btn rb-btn--ghost"
                          type="button"
                          onClick={() => generateBullets(true)}
                          disabled={Boolean(busy)}
                        >
                          Skip & Generate 4 Bullets Now
                        </button>
                        {readyToGenerate ? (
                          <button className="rb-btn rb-btn--ghost" type="button" onClick={() => generateBullets(false)} disabled={Boolean(busy)}>
                            Generate 4 bullets
                          </button>
                        ) : null}
                      </div>
                    </form>
                  </div>
                ) : null}

                {step === 'edit' && currentRole ? (
                  <div>
                    <p className="rb-progress">
                      Role {roleIndex + 1} of {roles.length}: {currentRole.title} at {currentRole.company}
                    </p>
                    <h2>4. Edit bullets for a 1-line Google Docs fit</h2>
                    {(currentRole.rewrittenBullets || []).map((bullet, index) => {
                      const width = measureClientWidth(bullet);
                      const fits = clientFits(bullet);
                      return (
                        <div className="rb-bullet" key={`${currentRole.id}-${index}`}>
                          <div className="rb-preview">
                            <div className="rb-preview__line">
                              <span className="rb-preview__mark">•</span>
                              <span className="rb-preview__text">{bullet}</span>
                            </div>
                          </div>
                          <div className="rb-meter">
                            <span className={`rb-badge ${fits ? 'rb-badge--fit' : 'rb-badge--over'}`}>
                              {fits ? 'Fits 1 line' : 'Over 1 line'}
                            </span>
                            <span className="rb-muted">
                              {bullet.length} chars · {Math.round(width)}px / {WIDTH_LIMIT}px
                            </span>
                          </div>
                          <textarea
                            className="rb-textarea"
                            style={{ minHeight: 64 }}
                            value={bullet}
                            onChange={(event) => {
                              const next = [...currentRole.rewrittenBullets];
                              next[index] = event.target.value.replace(/[\u2014\u2013]/g, '-');
                              updateRole(currentRole.id, { rewrittenBullets: next });
                            }}
                          />
                          <div className="rb-row" style={{ marginTop: 8 }}>
                            <button type="button" className="rb-btn rb-btn--ghost rb-btn--small" onClick={() => markCopied(`b-${index}`, bullet)}>
                              Copy bullet
                            </button>
                            <button type="button" className="rb-btn rb-btn--ghost rb-btn--small" onClick={() => tightenOne(index)} disabled={Boolean(busy)}>
                              Tighten
                            </button>
                            <button type="button" className="rb-btn rb-btn--ghost rb-btn--small" onClick={() => regenerateOne(index)} disabled={Boolean(busy)}>
                              Regenerate
                            </button>
                          </div>
                        </div>
                      );
                    })}
                    <div className="rb-row">
                      <button
                        type="button"
                        className="rb-btn rb-btn--ghost"
                        onClick={() => markCopied('four', (currentRole.rewrittenBullets || []).map((item) => `• ${item}`).join('\n'))}
                      >
                        Copy 4 bullets
                      </button>
                      <button type="button" className="rb-btn rb-btn--brand" onClick={saveRoleAndContinue} disabled={Boolean(busy)}>
                        {roleIndex + 1 >= roles.length ? 'Finish' : 'Save and next role'}
                      </button>
                    </div>
                  </div>
                ) : null}

                {step === 'done' ? (
                  <div>
                    <h2>Rewritten experience is ready</h2>
                    <p className="rb-muted">Copy the bullets and paste them into Google Docs. No file export is needed.</p>
                    <div style={{ height: 12 }} />
                    <button type="button" className="rb-btn rb-btn--brand" onClick={() => markCopied('all', allCopy)}>
                      Copy all roles
                    </button>
                    {copied ? <p className="rb-ok">Copied.</p> : null}
                  </div>
                ) : null}
              </section>

              <aside className="rb-card">
                <h2>Rewritten Experience</h2>
                {completed.length === 0 ? (
                  <p className="rb-muted">Finished roles will land here with their 4 bullets.</p>
                ) : (
                  completed.map((role) => (
                    <div className="rb-summary-role" key={role.id}>
                      <h3>
                        {role.company} - {role.title}
                        {role.dates ? ` (${role.dates})` : ''}
                      </h3>
                      {(role.rewrittenBullets || []).map((bullet) => (
                        <p key={bullet}>• {bullet}</p>
                      ))}
                      <button
                        type="button"
                        className="rb-btn rb-btn--ghost rb-btn--small"
                        onClick={() => markCopied(role.id, formatRoleCopy(role))}
                      >
                        Copy 4 bullets
                      </button>
                    </div>
                  ))
                )}
                {completed.length ? (
                  <button type="button" className="rb-btn rb-btn--brand" onClick={() => markCopied('all-side', allCopy)}>
                    Copy all roles
                  </button>
                ) : null}
                {copied ? <p className="rb-ok">Copied.</p> : null}
              </aside>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
