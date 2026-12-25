// Pure helpers for the testimonial carousels. The track renders three
// identical copies. scrollLeft stays inside the middle copy, and crossing
// either edge jumps by exactly one copy width so the cards on screen do not move.

export function wrapScrollLeft(scrollLeft, origin, period) {
  if (!(period > 0) || !Number.isFinite(scrollLeft) || !Number.isFinite(origin)) return scrollLeft;
  let sl = scrollLeft;
  let guard = 0;
  while (sl >= origin + period && guard++ < 16) sl -= period;
  while (sl < origin && guard++ < 32) sl += period;
  return sl;
}

// Playing videos are keyed "copy|id". A wrap that moves the viewport onto a
// neighboring copy shifts those keys by the same amount. Keys that leave the
// three rendered copies are dropped so a hidden iframe cannot keep playing.
export function shiftLoopKeys(keys, copyShift, copies = 3) {
  if (!keys || keys.size === 0 || !copyShift) return keys;
  const next = new Set();
  for (const key of keys) {
    const bar = key.indexOf('|');
    if (bar <= 0) continue;
    const copy = Number(key.slice(0, bar));
    const id = key.slice(bar + 1);
    const shifted = copy + copyShift;
    if (shifted >= 0 && shifted < copies) next.add(`${shifted}|${id}`);
  }
  return next;
}
