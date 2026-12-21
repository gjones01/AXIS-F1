import test from 'node:test'
import assert from 'node:assert/strict'
import { wheelMotion } from '../src/wheel-motion.ts'

test('wheel travel integrates speed over irregular timestamps, including partial intervals', () => {
  const sample = wheelMotion({ elapsed_s: [2, 2.5, 4.5], speed_kmh: [36, 72, 216], brake: [0, 0, 0] })
  // Start at 10 m/s and accelerate at 20 m/s² throughout both intervals.
  for (const t of [0, .25, .5, .75, 1.5, 2.5]) {
    const state = sample(2 + t)
    assert.equal(state.distance, 10 * t + 10 * t * t)
    assert.equal(state.speed, 36 + 72 * t)
  }
})

test('brake glow requires a braking interval with substantial speed loss and then decays', () => {
  const lap = { elapsed_s: [0, .5, 1], speed_kmh: [288, 216, 144], brake: [1, 0, 0] }
  const braking = wheelMotion(lap)
  const coasting = wheelMotion({ ...lap, brake: [0, 0, 0] })
  const tap = wheelMotion({ ...lap, speed_kmh: [288, 287, 287] })
  const peak = braking(.5).glow
  assert.ok(peak > 0 && peak <= 1)
  assert.ok(braking(1).glow > 0 && braking(1).glow < peak)
  assert.equal(coasting(.5).glow, 0)
  assert.equal(tap(.5).glow, 0)
})

test('pausing, seeking and finishing first preserve the recorded travel of each lap', () => {
  const sample = wheelMotion({ elapsed_s: [.5, 1, 2], speed_kmh: [288, 216, 144], brake: [1, 0, 0] })
  // Capture values because the renderer reuses its result object each frame.
  const mid = { ...sample(.8) }
  assert.deepEqual(sample(.8), mid)
  const finish = sample(2).distance
  assert.equal(sample(3).distance, finish)
  assert.equal(sample(3).glow, 0)
  assert.equal(sample(0).distance, 0)
  assert.deepEqual(sample(.8), mid)
})

test('invalid speed or elapsed data leaves the geometry-based wheel fallback available', () => {
  const lap = { elapsed_s: [0, .4, 1], speed_kmh: [36, 72, 108], brake: [0, 0, 0] }
  for (const elapsed_s of [[0, 0, 1], [0, 1, .5], [0, NaN, 1], [0, 1]]) {
    assert.equal(wheelMotion({ ...lap, elapsed_s }), undefined)
  }
  assert.equal(wheelMotion({ ...lap, speed_kmh: [36, null, 108] }), undefined)
  assert.equal(wheelMotion(lap)(NaN), undefined)
})
