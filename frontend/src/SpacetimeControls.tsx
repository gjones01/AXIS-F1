import { useMemo, useRef, useState } from 'react'
import { Crosshair, Play } from 'lucide-react'
import type { Comparison } from './api'
import { signed } from './api'
import type { LapMap } from './lap-map'
import type { ReplayReturn } from './CircuitView'
import { inspectionOrigins, interpolateAt, lapReconstruction, type DriverIndex, type Moment, type Spacetime } from './spacetime'

type Inspection = Omit<Spacetime, 'ghosts' | 'paths' | 'frozen' | 'origin'> & {
  origins: readonly [number, number]
}

export function useReconstruction(map: LapMap | null, data: Comparison, first: number, last: number) {
  const [state, setState] = useState<Inspection | null>(null)
  const returning = useRef<ReplayReturn | null>(null)
  const active = !!state
  const lap = useMemo(() => active && map ? lapReconstruction(map, data, first, last) : null,
    [map, data, first, last, active])
  const interval = state?.interval ?? 1, lens = state?.lens ?? null
  const ghosts = useMemo(() => lap?.ghosts(interval, lens) ?? [], [lap, interval, lens])
  const driver = state?.driver ?? 0
  const fleet = lap?.timeline(driver, interval, !!lens) ?? []
  const origin = state?.origins[driver] ?? 0
  const frozen = useMemo(() => {
    if (!lap || !map) return null
    const times = map.telemetry[driver].elapsed_s
    const time = Math.max(times[first], Math.min(times[last], origin))
    return lap.at(driver, time)
  }, [lap, map, driver, first, last, origin])
  const value = useMemo(() => state && lap ? { ...state, paths: lap.paths, ghosts, frozen, origin } : null,
    [state, lap, ghosts, frozen, origin])

  function open(driver: DriverIndex, elapsed: number, simultaneous: boolean) {
    if (!map) return
    const origins = inspectionOrigins(map, elapsed, simultaneous)
    setState({ driver, origins, mode: 'ghosts', interval: 1, hover: null, lens: null, selected: null })
  }
  function change(changes: Partial<Inspection>) {
    setState(old => old && { ...old, hover: null, ...changes })
  }
  function hover(m: Moment | null) {
    setState(old => old && old.hover !== m ? { ...old, hover: m } : old)
  }
  function select(m: Moment) {
    change({ driver: m.driver, selected: m, lens: m })
  }
  function reset() {
    change({ selected: null, lens: null })
  }
  function switchDriver(next: DriverIndex) {
    if (!map || !lap || next === driver) return
    const pinned = state?.selected
    // Hold the same corner in the lens, even if the laps differ by seconds.
    const time = pinned && interpolateAt(map.telemetry[next].elapsed_s, pinned.index)
    const selected = time == null ? null : lap.at(next, time)
    change({ driver: next, selected, lens: lens && selected })
  }
  function scrub(index: number) {
    if (!map || !lap) return
    hover(lap.at(driver, map.telemetry[driver].elapsed_s[index]))
  }
  const moment = state?.hover ?? state?.selected ?? frozen
  return { value, fleet, moment, returning, open, change, hover, select, switchDriver, scrub, reset,
    close: () => setState(null) }
}

const modes = [
  ['ghosts', 'Ghost vehicles'], ['paths', 'Trajectories'], ['speed', 'Speed'],
  ['brake', 'Braking'], ['drs', 'DRS'], ['delta', 'Estimated Δ'],
] as const

function Legend({ view, codes }: { view: Spacetime; codes: string[] }) {
  const { mode, paths, driver } = view
  const limit = useMemo(() => paths.reduce((v, path) => path.reduce((limit,m) => Math.max(limit,Math.abs(m.delta ?? 0)),v),.05), [paths])
  switch (mode) {
    case 'ghosts': return view.lens
      ? <>Time lens · ±2 s · {Math.min(.25,view.interval/2)} s spacing</>
      : <>Select a car to inspect a corner.</>
    case 'paths': return <>Recorded paths · {codes[0]} and {codes[1]}</>
    case 'speed': return <>{codes[driver]} · 50<i className="speed-scale"/>350 km/h</>
    case 'brake':
    case 'drs': return <>{codes[driver]} · <i className={mode}/>{mode === 'brake' ? 'Braking' : 'DRS open'}<i/>Off
      {paths[driver].some(m => m[mode] == null) && <><i className="unknown"/>Unknown</>}</>
    case 'delta': return <>{codes[0]} − {codes[1]} · −{limit.toFixed(2)}<i className="delta-scale"/>+{limit.toFixed(2)} s</>
  }
}

export function SpacetimeControls({ tools, data, seek, simultaneous }: {
  tools: ReturnType<typeof useReconstruction>
  data: Comparison
  seek: (m: Moment, play: boolean) => void
  simultaneous: boolean
}) {
  const { value: view, moment, fleet, change, switchDriver, select, reset } = tools
  if (!view) return null
  const { driver, selected, lens, paths } = view
  const entries = [data.meta.reference, data.meta.compare]
  const codes = entries.map(e => e.driver_code)
  const role = moment?.driver ?? driver
  const series = role ? data.estimated.series.compare : data.estimated.series.reference
  const index = moment?.index ?? 0
  const gear = series.gear?.[Math.floor(index)]
  const throttle = interpolateAt(series.throttle_pct, index)
  const position = interpolateAt(data.estimated.axis.progress, index)
  const time = (selected ?? (moment?.driver === driver ? moment : null))?.time ?? view.origin
  const tick = fleet.reduce((best, m, i) => Math.abs(m.time-time) < Math.abs(fleet[best].time-time) ? i : best, 0)
  const hasDrs = paths.some(path => path.some(m => m.drs != null))
  return <div className="spacetime-tools">
    <div className="spacetime-row">
      <div className="spacetime-group" role="group" aria-label="Inspect driver">
        {([0, 1] as const).map(i => <button key={i} className={i ? 'cmp' : 'ref'}
          aria-pressed={i === driver} disabled={!paths[i].length} onClick={() => switchDriver(i)}>
          {codes[i]} · L{entries[i].lap_number}
        </button>)}
      </div>
      <select aria-label="Spacetime visualization" value={view.mode}
        onChange={e => change({ mode: e.target.value as Spacetime['mode'] })}>
        {modes.map(([key, label]) => <option value={key} key={key} disabled={key === 'drs' && !hasDrs}>{label}</option>)}
      </select>
    </div>
    <div className="spacetime-legend"><Legend view={view} codes={codes}/></div>
    <div className="spacetime-row">
      <div className="spacetime-group" role="group" aria-label="Ghost interval">
        {[1,.5,.25].map(n => <button key={n} aria-pressed={view.interval === n}
          onClick={() => change({ interval: n })}>{n} s</button>)}
      </div>
      <button aria-pressed={!!lens} disabled={!lens && !moment} title="Inspect two seconds either side of this corner"
        onClick={() => lens ? reset() : moment && select(moment)}><Crosshair size={12}/> Time lens</button>
    </div>
    <div className="spacetime-clock">
      <span className={role ? 'cmp' : 'ref'}>{codes[role]} · {view.hover ? 'Preview' : selected ? 'Selected' : moment && moment.time!==view.origin ? 'Range edge' : 'Paused'}</span>
      <strong>{moment ? moment.time.toFixed(3) + ' s' : '—'}</strong>
    </div>
    <input type="range" min={0} max={Math.max(0, fleet.length-1)} step={1}
      value={tick} disabled={fleet.length < 2} aria-label={'Ghost time for ' + codes[driver]}
      aria-valuetext={fleet[tick] ? fleet[tick].time.toFixed(3) + ' seconds' : 'No ghosts in range'}
      onChange={e => {
        const selected = fleet[e.currentTarget.valueAsNumber]
        change({ selected, lens: lens && selected })
      }}/>
    {moment ? <>
      <dl className="spacetime-values">
        <div><dt>Speed</dt><dd>{moment.speed != null ? moment.speed.toFixed(1)+' km/h' : '—'}</dd></div>
        <div><dt>Throttle</dt><dd>{throttle != null ? Math.round(throttle)+'%' : '—'}</dd></div>
        <div><dt>Gear</dt><dd>{gear ?? '—'}</dd></div>
        <div><dt>Brake</dt><dd>{moment.brake == null ? '—' : moment.brake ? 'On' : 'Off'}</dd></div>
        <div><dt>DRS</dt><dd>{moment.drs == null ? 'Unknown' : moment.drs ? 'Open' : 'Closed'}</dd></div>
        <div><dt>Est. Δ</dt><dd>{moment.delta != null ? signed(moment.delta)+' s' : '—'}</dd></div>
      </dl>
      <div className="spacetime-note">{position != null && (position*100).toFixed(2)+'% · '}Δ at equal progress</div>
    </> : <p className="spacetime-note">No position here. Choose another time or driver.</p>}
    <div className="spacetime-row spacetime-actions">
      <button disabled={!moment} onClick={() => moment && seek(moment, false)}>Seek</button>
      <button disabled={!moment} onClick={() => moment && seek(moment, true)}><Play size={12}/> Play from here</button>
    </div>
    {!simultaneous && <div className="spacetime-note">Partial replay seeks by aligned progress.</div>}
  </div>
}
