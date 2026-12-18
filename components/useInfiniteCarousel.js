'use client';

import { useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { wrapScrollLeft } from '../lib/infinite-scroll';

function measurePeriod(track) {
  const anchors = track.querySelectorAll('[data-loop-anchor]');
  if (anchors.length < 3) return 0;
  const period = anchors[1].offsetLeft - anchors[0].offsetLeft;
  const check = anchors[2].offsetLeft - anchors[1].offsetLeft;
  if (!(period > 1) || Math.abs(period - check) > 1.5) return 0;
  return period;
}

function iframeVisible(track) {
  const view = track.getBoundingClientRect();
  const frames = track.querySelectorAll('iframe');
  for (let i = 0; i < frames.length; i += 1) {
    const rect = frames[i].getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;
    const across = rect.right > view.left + 2 && rect.left < view.right - 2;
    const down = rect.bottom > view.top + 2 && rect.top < view.bottom - 2;
    if (across && down) return true;
  }
  return false;
}

function nearHardEdge(track) {
  const max = track.scrollWidth - track.clientWidth;
  const margin = Math.max(track.clientWidth, 280);
  return track.scrollLeft < margin || track.scrollLeft > max - margin;
}

function moveFocus(track, copyShift) {
  const active = document.activeElement;
  if (!active || active === document.body || !track.contains(active)) return;
  const card = active.closest('[data-loop-copy]');
  if (!card) return;
  const nextCopy = Number(card.getAttribute('data-loop-copy')) + copyShift;
  const key = card.getAttribute('data-loop-key');
  if (!key || !Number.isFinite(nextCopy)) return;
  const dest = track.querySelector(`[data-loop-copy="${nextCopy}"][data-loop-key="${CSS.escape(key)}"]`);
  if (!dest) return;
  const className = active.classList && active.classList[0];
  const match = className ? dest.querySelector(`.${CSS.escape(className)}`) : null;
  const target = match || dest.querySelector('button, [tabindex]');
  if (target && target !== active) target.focus({ preventScroll: true });
}

export default function useInfiniteCarousel(wrapRef, trackRef, { enabled = true, resetKey = '', onShift } = {}) {
  const onShiftRef = useRef(onShift);
  onShiftRef.current = onShift;

  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    const track = trackRef.current;
    if (!enabled || !wrap || !track) return undefined;

    track.dataset.infinite = 'true';
    track.dataset.snapHold = '1';
    track.style.scrollSnapType = 'none';

    let period = 0;
    let locked = false;
    let engaged = false;
    let tries = 0;
    let retryFrame = 0;
    let snapFrame = 0;

    const syncMask = () => {
      const pad = parseFloat(getComputedStyle(track).paddingLeft) || 0;
      wrap.style.setProperty('--loop-mask', `${Math.max(0, pad)}px`);
      const atStart = period > 0 && Math.abs(track.scrollLeft - period) <= 1;
      wrap.classList.toggle('is-loop-start', !engaged && atStart);
    };

    const restoreSnapSoon = () => {
      cancelAnimationFrame(snapFrame);
      snapFrame = requestAnimationFrame(() => {
        if (track.dataset.edgeScroll === '1') return;
        track.style.scrollSnapType = track.dataset.snapHold === '1' ? 'none' : '';
      });
    };

    const applyScroll = (next) => {
      if (track.dataset.edgeScroll !== '1') track.style.scrollSnapType = 'none';
      track.scrollLeft = next;
      if (track.dataset.edgeScroll !== '1') restoreSnapSoon();
    };

    const normalize = () => {
      if (locked || !(period > 0)) return;
      const sl = track.scrollLeft;
      const next = wrapScrollLeft(sl, period, period);
      if (Math.abs(next - sl) < 0.5) {
        syncMask();
        return;
      }
      // Keep a playing card's iframe on its own node while it is on screen.
      // The buffer copy gives it room to scroll away before we teleport.
      if (iframeVisible(track) && !nearHardEdge(track)) {
        syncMask();
        return;
      }
      const copyShift = Math.round((next - sl) / period);
      locked = true;
      try {
        const shift = onShiftRef.current;
        if (shift && track.querySelector('iframe')) {
          const transfer = iframeVisible(track);
          flushSync(() => shift(copyShift, { transfer }));
        }
        applyScroll(next);
        if (copyShift) moveFocus(track, copyShift);
      } finally {
        locked = false;
      }
      syncMask();
    };

    const remeasure = (recenter) => {
      const next = measurePeriod(track);
      if (!(next > 0)) {
        if (tries < 8) {
          tries += 1;
          cancelAnimationFrame(retryFrame);
          retryFrame = requestAnimationFrame(() => remeasure(false));
        }
        return;
      }
      tries = 0;
      if (recenter && period > 0 && Math.abs(next - period) >= 0.5) {
        const progress = (track.scrollLeft - period) / period;
        period = next;
        locked = true;
        applyScroll(wrapScrollLeft(period * (1 + progress), period, period));
        locked = false;
      } else if (!(period > 0)) {
        period = next;
        locked = true;
        applyScroll(wrapScrollLeft(track.scrollLeft, period, period));
        locked = false;
      } else {
        period = next;
      }
      syncMask();
    };

    remeasure(false);

    const onScroll = () => {
      if (locked) return;
      if (period > 0 && Math.abs(track.scrollLeft - period) > 1) engaged = true;
      normalize();
    };

    const releaseSnap = () => {
      if (track.dataset.snapHold !== '1') return;
      delete track.dataset.snapHold;
      if (track.dataset.edgeScroll !== '1') track.style.scrollSnapType = '';
    };

    const observer = new ResizeObserver(() => remeasure(true));
    observer.observe(track);
    const anchor = track.querySelector('[data-loop-anchor]');
    if (anchor) observer.observe(anchor);

    track.addEventListener('scroll', onScroll, { passive: true });
    track.addEventListener('wheel', releaseSnap, { passive: true });
    track.addEventListener('touchstart', releaseSnap, { passive: true });
    track.addEventListener('pointerdown', releaseSnap);
    track.addEventListener('keydown', releaseSnap);

    return () => {
      cancelAnimationFrame(retryFrame);
      cancelAnimationFrame(snapFrame);
      track.removeEventListener('scroll', onScroll);
      track.removeEventListener('wheel', releaseSnap);
      track.removeEventListener('touchstart', releaseSnap);
      track.removeEventListener('pointerdown', releaseSnap);
      track.removeEventListener('keydown', releaseSnap);
      observer.disconnect();
      delete track.dataset.infinite;
      delete track.dataset.snapHold;
      track.style.scrollSnapType = '';
      wrap.classList.remove('is-loop-start');
      wrap.style.removeProperty('--loop-mask');
    };
  }, [wrapRef, trackRef, enabled, resetKey]);
}
