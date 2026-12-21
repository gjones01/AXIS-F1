import test from 'node:test'
import assert from 'node:assert/strict'
import { frameBudget } from '../src/studio-quality.ts'

// Use exact one-second windows to count quality changes independently of frame rate.
function changes(budget, ms, seconds) {
  let count = 0
  for (let i = 0; i < seconds * 1000 / ms; i++) {
    if (budget.observe(ms)) count++
  }
  return count
}

test('long pauses and isolated slow windows do not lower quality', () => {
  const budget = frameBudget()
  assert.equal(budget.observe(3000), false)
  assert.equal(changes(budget, 25, 1), 0)
  assert.equal(changes(budget, 20, 1), 0)
  assert.equal(changes(budget, 25, 1), 0)
  assert.equal(budget.scale, 1)
  assert.equal(changes(budget, 25, 1), 1)
  assert.ok(budget.scale < 1)
  assert.equal(budget.fine, false)
  assert.equal(budget.reflection, true)
})

test('quality recovery takes six consecutive healthy windows per step', () => {
  const budget = frameBudget()
  assert.equal(changes(budget, 40, 8), 3)
  const minimum = budget.scale
  assert.equal(budget.reflection, false)
  assert.equal(budget.bloom, false)
  assert.equal(changes(budget, 10, 5), 0)
  assert.equal(changes(budget, 20, 1), 0)
  assert.equal(changes(budget, 10, 5), 0)
  assert.equal(budget.scale, minimum)
  assert.equal(changes(budget, 10, 1), 1)
  assert.ok(budget.scale > minimum)
  assert.equal(changes(budget, 10, 14), 2)
  assert.equal(budget.scale, 1)
  assert.ok(budget.fine && budget.reflection && budget.bloom)
})
