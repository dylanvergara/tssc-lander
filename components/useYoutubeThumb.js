'use client';
import { useEffect, useState } from 'react';

const STUB_MAX_PX = 120;

export function youtubeThumbUrl(videoId, quality) {
  return `https://img.youtube.com/vi/${videoId}/${quality}.jpg`;
}

// Looping carousels mount the same interview more than once. Probe each
// video id a single time and share the result, including with clones that
// mount while the probe is still in flight.
const decision = new Map();
const pending = new Map();

function requestKind(videoId, onKind) {
  const known = decision.get(videoId);
  if (known) {
    onKind(known);
    return () => {};
  }
  let waiters = pending.get(videoId);
  if (!waiters) {
    waiters = new Set();
    pending.set(videoId, waiters);
    const probe = new Image();
    const finish = (kind) => {
      decision.set(videoId, kind);
      pending.delete(videoId);
      waiters.forEach((fn) => fn(kind));
    };
    probe.onload = () => finish(probe.naturalWidth > STUB_MAX_PX ? 'max' : 'hq');
    probe.onerror = () => finish('hq');
    probe.src = youtubeThumbUrl(videoId, 'maxresdefault');
  }
  waiters.add(onKind);
  return () => waiters.delete(onKind);
}

/**
 * YouTube's maxresdefault is often a 120×90 grey stub (HTTP 404 + JPEG body)
 * when the upload has no true maxres. Never paint that — start on hqdefault
 * (always a real frame) and only upgrade to maxres after a width check.
 */
export default function useYoutubeThumb(videoId) {
  const hq = youtubeThumbUrl(videoId, 'hqdefault');
  const maxres = youtubeThumbUrl(videoId, 'maxresdefault');
  const [thumb, setThumb] = useState(() => (decision.get(videoId) === 'max' ? maxres : hq));

  useEffect(() => {
    if (!videoId) {
      setThumb(hq);
      return undefined;
    }
    if (decision.get(videoId) === 'max') {
      setThumb(maxres);
      return undefined;
    }
    setThumb(hq);
    if (decision.get(videoId) === 'hq') return undefined;
    return requestKind(videoId, (kind) => {
      if (kind === 'max') setThumb(maxres);
    });
  }, [videoId, hq, maxres]);

  return thumb;
}
