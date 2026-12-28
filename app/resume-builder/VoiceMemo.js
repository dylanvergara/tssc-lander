'use client';

import { useEffect, useRef, useState } from 'react';

function speechCtor() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export function appendSpokenText(existing, spoken) {
  const chunk = String(spoken || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!chunk) return String(existing || '');
  const base = String(existing || '');
  if (!base) return chunk;
  if (/\s$/.test(base)) return `${base}${chunk}`;
  return `${base} ${chunk}`;
}

export default function VoiceMemoButton({ value, onChange, onInterimChange, disabled }) {
  const [supported, setSupported] = useState(true);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [notice, setNotice] = useState('');
  const recognitionRef = useRef(null);
  const wantListenRef = useRef(false);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const onInterimChangeRef = useRef(onInterimChange);

  valueRef.current = value;
  onChangeRef.current = onChange;
  onInterimChangeRef.current = onInterimChange;

  function publishInterim(next) {
    setInterim(next);
    onInterimChangeRef.current?.(next);
  }

  useEffect(() => {
    setSupported(Boolean(speechCtor()));
    return () => {
      wantListenRef.current = false;
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore stop errors while unmounting.
      }
    };
  }, []);

  function stopListening() {
    const leftover = String(interim || '').trim();
    wantListenRef.current = false;
    setListening(false);
    if (leftover) {
      const next = appendSpokenText(valueRef.current, leftover);
      valueRef.current = next;
      onChangeRef.current(next);
    }
    publishInterim('');
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore stop errors after the session already ended.
    }
  }

  function startListening() {
    const Ctor = speechCtor();
    if (!Ctor) {
      setSupported(false);
      setNotice('Voice memo is not supported in this browser. Type instead.');
      return;
    }

    setNotice('');
    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';

    recognition.onresult = (event) => {
      let finalText = '';
      let interimText = '';
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const piece = event.results[index][0]?.transcript || '';
        if (event.results[index].isFinal) finalText += piece;
        else interimText += piece;
      }
      if (finalText.trim()) {
        const next = appendSpokenText(valueRef.current, finalText);
        valueRef.current = next;
        onChangeRef.current(next);
      }
      publishInterim(interimText.trim());
    };

    recognition.onerror = (event) => {
      const error = event?.error;
      if (error === 'not-allowed' || error === 'service-not-allowed') {
        setNotice('Microphone access was denied. Allow the microphone, or type instead.');
        stopListening();
        return;
      }
      if (error === 'no-speech' || error === 'aborted') return;
      setNotice('Voice memo stopped. Type instead, or try the microphone again.');
      stopListening();
    };

    recognition.onend = () => {
      if (!wantListenRef.current) {
        setListening(false);
        publishInterim('');
        return;
      }
      try {
        recognition.start();
      } catch {
        wantListenRef.current = false;
        setListening(false);
        publishInterim('');
      }
    };

    recognitionRef.current = recognition;
    wantListenRef.current = true;
    try {
      recognition.start();
      setListening(true);
    } catch {
      wantListenRef.current = false;
      setListening(false);
      setNotice('Could not start voice memo. Type instead, or try again.');
    }
  }

  return (
    <div className="rb-voice">
      {listening ? (
        <button
          type="button"
          className="rb-voice__btn is-on"
          onClick={stopListening}
          aria-pressed="true"
          aria-label="Stop voice memo"
        >
          <span className="rb-voice__pulse" aria-hidden="true" />
          Listening... Stop
        </button>
      ) : (
        <button
          type="button"
          className="rb-voice__btn"
          onClick={startListening}
          disabled={disabled || !supported}
          aria-pressed="false"
          aria-label="Start voice memo"
        >
          <MicIcon />
          Voice memo
        </button>
      )}
      {listening && interim ? (
        <p className="rb-voice__interim" aria-live="polite">
          {interim}
        </p>
      ) : null}
      {notice ? <p className="rb-notice">{notice}</p> : null}
      {!supported && !notice ? <p className="rb-notice">Voice memo is not supported in this browser. Type instead.</p> : null}
    </div>
  );
}

function MicIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3Z"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path d="M6.5 11.5a5.5 5.5 0 0 0 11 0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M12 17v3.5M9 20.5h6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
