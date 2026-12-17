// Run with Node 22.18+ using node --test tools/circuit-motion.test.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'
import { replayPaths } from '../src/circuit-motion.ts'

test('uneven GPS intervals cannot stretch a constant timing gap', () => {
  const ref = [0, 6, 6, 37, 40, 40, 60].map(x => [x, 0])
  const cmp = [3, 15, 24, 24, 39, 58, 58].map(x => [x, 1.5])
  const [a, b] = replayPaths(ref, cmp, 1)
  // On a 10 m grid at 50 m/s the second car is 0.1 s behind.
  for (const hz of [30, 60, 144]) {
    for (let frame = 0; frame <= hz; frame++) {
      const index = .5 + 5 * frame / hz
      const lead = a(index), chase = b(index - .5)
      assert.ok(Math.abs(lead.x - chase.x - 5) < 1e-8)
      assert.ok(Math.abs(chase.z - lead.z - 1.5) < 1e-8)
    }
  }
})

test('the same station gives the same pose after seeking or another lap finishing', () => {
  const line = [[0, 0], [10, 0], [15, 4], [15, 10], [10, 15], [0, 15]]
  const [a, b] = replayPaths(line, line, 1)
  const mid = b(2.25)
  a(5)
  b(5)
  b(0)
  assert.deepEqual(b(2.25), mid)
  assert.deepEqual(a(2.25), mid)
  assert.equal(a(5).x, 0)
  assert.equal(a(5).z, 15)
})

test('missing coordinates stay unavailable without stopping the other car', () => {
  const a = [[0, 0], null, [20, 0], null, [40, 0]]
  const b = [[0, 1], [10, 1], [20, 1], null, [40, 1]]
  const [ref, cmp] = replayPaths(a, b, 1)
  assert.equal(ref(.5), null)
  assert.equal(ref(1), null)
  assert.ok(cmp(1))
  assert.equal(cmp(3), null)
  assert.ok(Number.isFinite(ref(4).yaw))
})
