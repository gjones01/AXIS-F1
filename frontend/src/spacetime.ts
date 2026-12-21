import type { Comparison } from './api'
import { eventIndex } from './drs'
import { markerIndex, motionIndex, type LapMap } from './lap-map'

export type DriverIndex = 0 | 1
export type Moment = {
  driver: DriverIndex
  time: number
  index: number
  x: number
  z: number
  yaw: number
  speed: number | null
  brake: number | null
  drs: number | null
  delta: number | null
  run: number
}
export type Spacetime = {
  driver: DriverIndex
  mode: 'ghosts' | 'paths' | 'speed' | 'brake' | 'drs' | 'delta'
  origin: number
  interval: number
  frozen: Moment | null
  selected: Moment | null
  hover: Moment | null
  lens: Moment | null
  ghosts: Moment[]
  paths: Moment[][]
}

export function interpolateAt(values: (number | null)[], index: number) {
  const i = Math.floor(index)
  const a = values[i], b = values[Math.ceil(index)]
  if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b)) return null
  return a + (b - a) * (index - i)
}

const drivers = [0, 1] as const

// A partial replay shares a station, not an elapsed time. Preserve that
// fractional station even when the frozen clock falls between two samples.
export function inspectionOrigins(map: LapMap, elapsed: number, simultaneous: boolean) {
  if (simultaneous) return [elapsed, elapsed] as const
  const [ref, cmp] = map.telemetry
  const index = markerIndex(ref.elapsed_s, elapsed, 0, ref.elapsed_s.length - 1)
  return [elapsed, interpolateAt(cmp.elapsed_s, index) ?? elapsed] as const
}

// Reuse the ordinary replay's clock-to-pose mapping. Speed and delta are
// evaluated on the common progress grid. Discrete channels are never mixed.
export function lapReconstruction(map: LapMap, data: Comparison, first: number, last: number) {
  const { axis, delta_s } = data.estimated
  const runs = map.telemetry.map(series => {
    let run = 0
    const times = series.elapsed_s
    const ordered = times.every((t, i) => Number.isFinite(t) && (!i || t > times[i-1]))
    if (!ordered) return []
    return times.map((_, i) => {
      if (series.positions?.[i]?.every(Number.isFinite)) return run
      run++
      return null
    })
  })

  function at(driver: DriverIndex, time: number): Moment | null {
    const series = map.telemetry[driver], times = series.elapsed_s
    if (!Number.isFinite(time) || time < times[first] || time > times[last]) return null
    const index = markerIndex(times, time, first, last)
    const i = Math.floor(index), run = runs[driver][i]
    if (run == null || run !== runs[driver][Math.ceil(index)]) return null
    const pose = map.playback[driver](motionIndex(times, index))
    if (!pose) return null
    const events = series.drs_events ?? []
    const brake = series.brake[i]
    return {
      driver, time, index, run,
      x: (pose.x-90) * map.metresPerUnit, z: (pose.z-55) * map.metresPerUnit, yaw: pose.yaw,
      speed: interpolateAt(series.speed_kmh, index),
      brake: brake === 1 || brake === 0 ? brake : null,
      drs: events[eventIndex(events, time)]?.[1] ?? null,
      delta: interpolateAt(delta_s, index),
    }
  }

  // Retain every aligned sample, including brake edges, and insert DRS edges
  // at their own timestamps. Subdivision affects only the drawn path.
  const paths = drivers.map(driver => {
    const { elapsed_s: times, drs_events } = map.telemetry[driver]
    const knots = new Set(times.slice(first, last + 1))
    for (const [time] of drs_events ?? []) {
      if (time > times[first] && time < times[last]) knots.add(time)
    }
    for (let i = first; i < last; i++) {
      const n = Math.ceil((axis.distance_m[i+1] - axis.distance_m[i])/4)
      for (let j = 1; j < n; j++) knots.add(times[i] + (times[i+1]-times[i])*j/n)
    }
    const result: Moment[] = []
    for (const t of [...knots].sort((a,b) => a-b)) {
      const m = at(driver, t)
      if (m) result.push(m)
    }
    return result
  })

  // The slider keeps a uniform time scale, even as the lens moves. Only
  // the rendered layers thin out the samples outside the selected corner.
  const timelines = drivers.map(() => new Map<number, Moment[]>())
  function timeline(driver: DriverIndex, interval: number, detailed: boolean) {
    const step = detailed ? Math.min(.25, interval/2) : interval
    const cached = timelines[driver].get(step)
    if (cached) return cached
    const times = map.telemetry[driver].elapsed_s
    const result: Moment[] = []
    if (paths[driver].length && step > 0) {
      for (let tick = Math.ceil(times[first]/step); tick <= times[last]/step; tick++) {
        const m = at(driver, tick * step)
        if (m) result.push(m)
      }
    }
    timelines[driver].set(step, result)
    return result
  }

  // Lattices start at zero. Each driver reaches the lens's station on
  // their own clock, possibly several seconds apart.
  function ghosts(interval: number, lens: Moment | null) {
    return drivers.flatMap(driver => {
      const centre = lens ? interpolateAt(map.telemetry[driver].elapsed_s, lens.index) : null
      const fleet = timeline(driver, interval, centre !== null)
      return centre === null ? fleet :
        fleet.filter(m => !(m.time % interval) || Math.abs(m.time-centre) <= 2)
    })
  }
  return { paths, at, ghosts, timeline }
}
