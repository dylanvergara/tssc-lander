'use client';
import { useEffect } from 'react';

const FINE_POINTER = '(hover: hover) and (pointer: fine)';

export default function useEdgeHoverScroll(wrapRef, trackRef) {
  useEffect(() => {
    const wrap = wrapRef.current;
    const track = trackRef.current;
    if (!wrap || !track) return;

    const fine = window.matchMedia(FINE_POINTER);
    let dir = 0;
    let intensity = 0;
    let raf = 0;
    let pressed = false;

    const restoreSnap = () => {
      delete track.dataset.edgeScroll;
      track.style.scrollSnapType = track.dataset.snapHold === '1' ? 'none' : '';
    };

    const stop = () => {
      dir = 0;
      intensity = 0;
      restoreSnap();
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };

    const tick = () => {
      if (!dir || pressed || !fine.matches) {
        raf = 0;
        restoreSnap();
        return;
      }
      const max = track.scrollWidth - track.clientWidth;
      if (max <= 0) {
        stop();
        return;
      }
      const infinite = track.dataset.infinite === 'true';
      const speed = 2.4 + 16 * Math.min(1, Math.max(0, intensity));
      const before = track.scrollLeft;
      const dest = before + dir * speed;
      if (infinite) delete track.dataset.snapHold;
      track.scrollLeft = infinite ? dest : Math.max(0, Math.min(max, dest));
      const stuck = track.scrollLeft === before;
      const hitEnd = (dir < 0 && track.scrollLeft <= 0) || (dir > 0 && track.scrollLeft >= max - 1);
      if (stuck || (!infinite && hitEnd)) {
        stop();
        return;
      }
      raf = requestAnimationFrame(tick);
    };

    const updateFromX = (clientX) => {
      if (!fine.matches || pressed) {
        stop();
        return;
      }
      const rect = wrap.getBoundingClientRect();
      const zone = Math.min(140, Math.max(72, rect.width * 0.14));
      const x = clientX - rect.left;
      if (x >= 0 && x < zone) {
        dir = -1;
        intensity = 1 - x / zone;
        track.dataset.edgeScroll = '1';
        track.style.scrollSnapType = 'none';
        if (!raf) raf = requestAnimationFrame(tick);
      } else if (x > rect.width - zone && x <= rect.width) {
        dir = 1;
        intensity = (x - (rect.width - zone)) / zone;
        track.dataset.edgeScroll = '1';
        track.style.scrollSnapType = 'none';
        if (!raf) raf = requestAnimationFrame(tick);
      } else {
        stop();
      }
    };

    const onMove = (e) => {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      updateFromX(e.clientX);
    };
    const onLeave = () => stop();
    const onDown = (e) => {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      pressed = true;
      stop();
    };
    const onUp = () => { pressed = false; };

    wrap.addEventListener('pointermove', onMove);
    wrap.addEventListener('pointerleave', onLeave);
    wrap.addEventListener('pointerdown', onDown);
    window.addEventListener('pointerup', onUp);

    return () => {
      wrap.removeEventListener('pointermove', onMove);
      wrap.removeEventListener('pointerleave', onLeave);
      wrap.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
      stop();
    };
  }, [wrapRef, trackRef]);
}
