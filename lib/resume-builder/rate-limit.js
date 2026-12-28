const buckets = new Map();

function prune(now) {
  if (buckets.size < 4000) return;
  for (const [key, entry] of buckets) {
    if (now - entry.start > entry.windowMs) buckets.delete(key);
  }
}

export function rateLimit(key, { windowMs, max }) {
  const now = Date.now();
  prune(now);
  let entry = buckets.get(key);
  if (!entry || now - entry.start > windowMs) {
    entry = { start: now, count: 0, windowMs };
  }
  entry.count += 1;
  buckets.set(key, entry);
  if (entry.count > max) {
    return Math.max(1, Math.ceil((windowMs - (now - entry.start)) / 1000));
  }
  return 0;
}
