import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

test('carousel-1 leads with the seven verified interviews and the site has 63 cards', () => {
  const src = fs.readFileSync(new URL('../data/content.js', import.meta.url), 'utf8');
  const start = src.indexOf('testimonialCarousels');
  const end = src.indexOf('\n  about:');
  assert.ok(start > 0 && end > start);
  const block = src.slice(start, end);
  const ids = [...block.matchAll(/\{\s*id:\s*(\d+),/g)].map((match) => Number(match[1]));
  assert.deepEqual(ids.slice(0, 8), [57, 58, 59, 60, 61, 62, 63, 56]);
  assert.equal(ids.length, 63);
  for (const videoId of ['5XiAiUZzFeA', 'g3hPnxaS_WU', 'QET030aB4z4', 'mVxG_cUIpgo', 'TZf3RzkJn2k', 'q9HWqDHy0s8', 'oGBRnxPIkS4']) {
    assert.ok(block.includes(videoId), videoId);
  }
  const fresh = block.slice(0, block.indexOf('id: 56'));
  assert.equal(fresh.includes('\u2014'), false);
});
