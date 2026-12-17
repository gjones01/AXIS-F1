// Run with Node 22.18+ using node --test tools/drs.test.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'
import { eventIndex, flapOpening } from '../src/drs.ts'

test('the recorded state switches at the exact event, independently of hinge travel', () => {
  const events = [[0, 0], [2.13, 1], [5.76, 0]]
  for (const [start, index] of [[2.13, 1], [5.76, 2]]) {
    const state = events[index][1]
    assert.equal(eventIndex(events, start - .00001), index - 1)
    assert.equal(eventIndex(events, start), index)
    assert.equal(flapOpening(events, start, true), state)
    assert.equal(flapOpening(events, start, false), 1 - state)
    assert.ok(Math.abs(flapOpening(events, start + .0375, false) - .5) < 1e-10)
    assert.equal(flapOpening(events, start + .076, false), state)
  }
})

test('a short activation reverses the hinge in place without a jump', () => {
  const events = [[0, 0], [1, 1], [1.02, 0]]
  const before = flapOpening(events, 1.019999, false)
  const after = flapOpening(events, 1.02, false)
  assert.ok(before > 0 && before < .2)
  assert.ok(Math.abs(before - after) < .0001)
  assert.equal(flapOpening(events, 1.02, true), 0)
  assert.equal(flapOpening(events, 1.10, false), 0)
})

test('missing data and gaps never inherit an open flap', () => {
  const events = [[.3, 1], [1, null], [2, 1], [3, null]]
  assert.equal(eventIndex([], 2), -1)
  assert.equal(eventIndex(events, .29), -1)
  for (const reduced of [false, true]) {
    assert.equal(flapOpening([], 2, reduced), 0)
    assert.equal(flapOpening(events, .29, reduced), 0)
    assert.equal(flapOpening(events, .3, reduced), 1)
    assert.equal(flapOpening(events, 1, reduced), 0)
    assert.equal(flapOpening(events, 1.99, reduced), 0)
    assert.equal(flapOpening(events, 2, reduced), 1)
    assert.equal(flapOpening(events, 4, reduced), 0)
  }
})

test('each lap uses its own clock through pauses, backward seeks and restarts', () => {
  const ref = [[0, 1], [3.403, 0], [23.403, 1], [30.803, 0]]
  const cmp = [[0, 1], [3.654, 0], [23.054, 1], [30.694, 0]]
  const wings = (a, b) => [flapOpening(ref, a, false), flapOpening(cmp, b, false)]
  assert.deepEqual(wings(3.5, 3.5), [0, 1])
  assert.deepEqual(wings(23.5, 23.01), [1, 0])
  const mid = wings(23.43, 23.2)
  assert.ok(mid[0] > 0 && mid[0] < 1)
  assert.equal(mid[1], 1)
  assert.deepEqual(wings(23.43, 23.2), mid)
  assert.deepEqual(wings(31, 31), [0, 0])
  assert.deepEqual(wings(23.43, 23.2), mid)
  assert.deepEqual(wings(0, 0), [1, 1])
})
