import assert from 'node:assert/strict';
import test from 'node:test';
import { shiftLoopKeys, wrapScrollLeft } from './infinite-scroll.js';

const origin = 1000;
const period = 1000;

test('positions inside the middle copy stay put', () => {
  assert.equal(wrapScrollLeft(origin, origin, period), origin);
  assert.equal(wrapScrollLeft(origin + 1, origin, period), origin + 1);
  assert.equal(wrapScrollLeft(origin + period - 0.4, origin, period), origin + period - 0.4);
});

test('passing the end lands on the same spot in the previous copy', () => {
  assert.equal(wrapScrollLeft(origin + period, origin, period), origin);
  assert.equal(wrapScrollLeft(origin + period + 40, origin, period), origin + 40);
  assert.equal(wrapScrollLeft(origin + period * 3 + 15, origin, period), origin + 15);
});

test('passing the start lands on the same spot in the next copy', () => {
  assert.equal(wrapScrollLeft(origin - 1, origin, period), origin + period - 1);
  assert.equal(wrapScrollLeft(origin - 40, origin, period), origin + period - 40);
  assert.equal(wrapScrollLeft(origin - period * 2 - 25, origin, period), origin + period - 25);
});

test('a zero period does not move the scroll position', () => {
  assert.equal(wrapScrollLeft(50, 0, 0), 50);
  assert.equal(wrapScrollLeft(Number.NaN, origin, period), Number.NaN);
});

test('playback keys follow the copy the viewport moved onto', () => {
  const keys = new Set(['0|12', '1|34', '2|56']);
  assert.equal(shiftLoopKeys(keys, 0), keys);
  assert.deepEqual(shiftLoopKeys(keys, -1), new Set(['0|34', '1|56']));
  assert.deepEqual(shiftLoopKeys(keys, 1), new Set(['1|12', '2|34']));
});
