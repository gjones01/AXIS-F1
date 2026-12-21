import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { replayPaths } from '../src/circuit-motion.ts'

// Resolve Vite's extensionless TypeScript imports only during this import.
const hook = registerHooks({
  resolve(name, context, next) {
    return next(name.startsWith('./') && !name.includes('.ts') && context.parentURL?.includes('/src/')
      ? name + '.ts' : name, context)
  }
})
const { inspectionOrigins, lapReconstruction } = await import('../src/spacetime.ts')
hook.deregister()

function fixture({ first = 0, last = 5, gap = -1, broken = false } = {}) {
  const telemetry = [
    [0, 1, 2.5, 3, 5, 7],
    [0, 2, 4, 6, 8, 10],
  ].map((elapsed_s, driver) => ({
    elapsed_s,
    speed_kmh: [80, 150, 120, 145, 110, 160],
    brake: [0, 1, 0, 0, 1, 0],
    drs_events: driver ? null : [[0, 0], [1.43, 1], [2.01, null]],
    positions: elapsed_s.map((_, i) => driver && i === gap ? null : [90 + i*10, 55 + driver]),
  }))
  if (broken) telemetry[1].elapsed_s[3] = 1
  const map = { telemetry, metresPerUnit: 1, playback: replayPaths(telemetry[0].positions, telemetry[1].positions, 1) }
  const data = { estimated: { axis: { distance_m: [0, 10, 20, 30, 40, 50] }, delta_s: [0, -1, -1.5, -3, -3, -3] } }
  return lapReconstruction(map, data, first, last)
}

test('independent lattice clocks use replay poses and equal-progress deltas', () => {
  const lap = fixture()
  for (const interval of [1, .5, .25]) {
    const ghosts = lap.ghosts(interval, null)
    for (const driver of [0, 1]) {
      const fleet = ghosts.filter(m => m.driver === driver)
      assert.equal(fleet.length, 1 + (driver ? 10 : 7)/interval)
      for (const [i, m] of fleet.entries()) assert.deepEqual(m, lap.at(driver, i*interval))
    }
  }
  assert.ok(lap.at(0, 2).x > lap.at(1, 2).x)
  assert.equal(lap.at(0, 1).x, 10)
  assert.equal(lap.at(1, 2).x, 10)
  assert.equal(lap.at(1, 2).z, 1)
  assert.equal(lap.at(0, 1).delta, lap.at(1, 2).delta)
  assert.equal(lap.at(0, 1.75).delta, -1.25)
  assert.equal(lap.at(0, 1.75).speed, 135)
})

test('discrete edge timestamps survive ribbon subdivision and missing DRS is unknown', () => {
  const lap = fixture()
  assert.equal(lap.at(0, .999).brake, 0)
  assert.equal(lap.at(0, 1).brake, 1)
  assert.equal(lap.at(0, 1.429).drs, 0)
  assert.equal(lap.paths[0].find(m => m.time === 1.43).drs, 1)
  assert.equal(lap.at(0, 2.01).drs, null)
  assert.equal(lap.at(1, 1.5).drs, null)
})

test('clipping preserves the absolute lattice and position gaps split runs on only one lap', () => {
  const lap = fixture({ first: 2, last: 4, gap: 3 })
  const ghosts = lap.ghosts(1, null)
  assert.deepEqual(ghosts.filter(m => !m.driver).map(m => m.time), [3, 4, 5])
  assert.deepEqual(ghosts.filter(m => m.driver).map(m => m.time), [4, 8])
  assert.notEqual(lap.at(1, 4).run, lap.at(1, 8).run)
  assert.equal(lap.at(1, 5), null)
  assert.equal(lap.at(0, 2), null)
  assert.equal(lap.at(0, 6), null)
  assert.equal(fixture({ broken: true }).paths[1].length, 0)
})

test('a lens increases density near the same station on each independent clock', () => {
  const lap = fixture()
  const lens = lap.at(0, 3) // driver 1 reaches this station three seconds later
  const ghosts = lap.ghosts(1, lens)
  assert.ok(ghosts.some(m => m.driver === 1 && m.time === 6.25))
  assert.ok(!ghosts.some(m => m.driver === 1 && m.time === 3.25))
  assert.ok(ghosts.some(m => m.driver === 0 && m.time === 3.25))
  assert.ok(lap.ghosts(.25, lens).some(m => m.driver === 1 && m.time === 6.125))
})

test('freezing preserves the fractional station of an aligned replay and the clock of a simultaneous replay', () => {
  const map = { telemetry: [{ elapsed_s: [0, 1, 2.5, 3] }, { elapsed_s: [0, 2, 4, 6] }] }
  assert.deepEqual(inspectionOrigins(map, 1.75, false), [1.75, 3])
  assert.deepEqual(inspectionOrigins(map, 1.75, true), [1.75, 1.75])
})

test('moving the lens can change the visible fleet without moving the time slider ticks', () => {
  const lap = fixture()
  const ticks = lap.timeline(0, 1, true)
  assert.equal(ticks[5].time, 1.25)
  const start = lap.ghosts(1, ticks[0])
  const middle = lap.ghosts(1, ticks[13])
  assert.notEqual(start.length, middle.length)
  assert.equal(lap.timeline(0, 1, true)[5].time, 1.25)
  assert.equal(lap.timeline(0, 1, false)[5].time, 5)
})
