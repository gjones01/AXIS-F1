import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import uPlot from 'uplot'
import 'uplot/dist/uPlot.min.css'
import { Play, Pause, RotateCcw } from 'lucide-react'
import { signed, type Comparison, type Driver } from './api'

import { markerIndex, motionIndex, useLapMap } from './lap-map'
import CircuitView, { type MarkerFrame } from './CircuitView'
import { circuits } from './Archive'
import { bindChartGestures, nearest, type ChartControls, type Domain } from './chart-gestures'
import { SpacetimeControls, useReconstruction } from './SpacetimeControls'
import { interpolateAt, type DriverIndex, type Moment } from './spacetime'

const refColor = '#72bdff'
const cmpColor = '#ffb67c'
const channels = [
  { key: 'speed_kmh', label: 'Speed', unit: 'km/h' },
  { key: 'throttle_pct', label: 'Throttle', unit: '%' },
  { key: 'brake', label: 'Brake', unit: '0 / 1' },
  { key: 'gear', label: 'Gear', unit: '' },
  { key: 'delta_s', label: 'Estimated time difference', unit: 's' },
] as const
type Channel = (typeof channels)[number]

function Trace({
  data,
  channel,
  index,
  station = index,
  controls,
}: {
  data: Comparison
  channel: Channel
  index: number
  station?: number
  controls: ChartControls
}) {
  const host = useRef<HTMLDivElement>(null)
  const plot = useRef<uPlot | null>(null)
  const controlRef = useRef(controls)
  controlRef.current = controls
  const cursor = useRef<HTMLElement | null>(null)
  const { estimated, meta } = data
  const percent = (interpolateAt(estimated.axis.progress, station) ?? estimated.axis.progress[index])*100
  const current = useRef(percent)
  current.current = percent
  const isDelta = channel.key === 'delta_s'
  const missing = useMemo(() => Array<null>(estimated.axis.progress.length).fill(null), [estimated.axis])
  const a = isDelta ? estimated.delta_s : estimated.series.reference[channel.key] ?? missing
  const b = isDelta ? undefined : estimated.series.compare[channel.key] ?? missing
  useLayoutEffect(() => {
    const el = host.current
    if (!el) return
    const x = estimated.axis.progress.map((p) => p * 100)
    const gears = channel.key === 'gear' ? [...a, ...(b ?? [])].filter((g): g is number => g !== null) : []
    const lowGear = Math.min(1, ...gears), highGear = Math.max(8, ...gears)
    const fixedY =
      channel.key === 'gear' ? [lowGear - 0.3, highGear + 0.3] :
      channel.key === 'brake' ? [-0.1, 1.1] : channel.key === 'throttle_pct' ? [-5, 105] : undefined
    const style = (stroke: string): uPlot.Series => ({
      stroke,
      width: 1.65,
      points: { show: false },
      paths: channel.key === 'brake' || channel.key === 'gear' ? uPlot.paths.stepped?.({ align: 1 }) : undefined,
    })
    const chart = new uPlot(
      {
        width: Math.max(1, el.clientWidth),
        height: 132,
        padding: [16, 24, 0, 4],
        legend: { show: false },
        select: { show: false, left: 0, top: 0, width: 0, height: 0 },
        cursor: { show:false },
        scales: { x: { time:false }, y: { range:fixedY as Domain | undefined } },
        axes: [
          {
            size: 27,
            stroke: '#9ba7b6',
            font: '10px monospace',
            grid: { show: false },
            ticks: { show: false },
            space: 56,
            values: (_u, v) => v.map((n) => Number(n.toFixed(2)) + '%'),
          },
          {
            size: 45,
            stroke: '#9ba7b6',
            font: '10px monospace',
            space: 26,
            grid: { stroke: '#252d38', width: 1 },
            ticks: { show: false },
            splits:
              channel.key === 'gear' ? () => Array.from({ length: highGear - lowGear + 1 }, (_, i) => lowGear + i) :
              channel.key === 'brake'
                ? () => [0, 1]
                : channel.key === 'throttle_pct'
                  ? () => [0, 50, 100]
                  : undefined,
          },
        ],
        series: [{}, style(isDelta ? '#d7dfff' : refColor), ...(b ? [style(cmpColor)] : [])],
        hooks: {
          drawAxes: [
            (u) => {
              const ctx = u.ctx,
                ratio = u.bbox.width / (u.over.clientWidth || 1)
              ctx.save()
              ctx.beginPath()
              ctx.rect(u.bbox.left,u.bbox.top,u.bbox.width,u.bbox.height)
              ctx.clip()
              ctx.strokeStyle = '#59677a'
              ctx.fillStyle = '#aab9cc'
              ctx.font = 10 * ratio + 'px monospace'
              ctx.setLineDash([3 * ratio, 4 * ratio])
              let start = 0
              for (const boundary of estimated.axis.sector_boundaries) {
                const pos = u.valToPos(boundary.progress * 100, 'x', true)
                const middle = u.valToPos((start + boundary.progress) * 50, 'x', true)
                ctx.fillText('S' + boundary.sector, middle, u.bbox.top + 10 * ratio)
                if (boundary.progress < 1) {
                  ctx.beginPath()
                  ctx.moveTo(pos, u.bbox.top)
                  ctx.lineTo(pos, u.bbox.top + u.bbox.height)
                  ctx.stroke()
                }
                start = boundary.progress
              }
              ctx.restore()
            },
          ],
        },
      },
      b ? [x, a, b] : [x, a],
      el,
    )
    plot.current = chart
    const marker = document.createElement('i')
    marker.className='trace-crosshair'
    chart.over.append(marker)
    cursor.current=marker
    const unbind=bindChartGestures(chart.over,()=>controlRef.current)
    const observer = new ResizeObserver(() => {
      chart.setSize({ width: Math.max(1, el.clientWidth), height: 132 })
      marker.style.left=chart.valToPos(current.current,'x')+'px'
    })
    observer.observe(el)
    return () => {
      observer.disconnect()
      unbind()
      cursor.current=null
      chart.destroy()
      plot.current = null
    }
  }, [estimated, a, b, isDelta, channel])
  useLayoutEffect(() => {
    const chart = plot.current
    chart?.setScale('x',{min:controls.domain[0],max:controls.domain[1]})
  }, [controls.domain])
  useLayoutEffect(() => {
    if (plot.current && cursor.current)
      cursor.current.style.left=plot.current.valToPos(percent,'x')+'px'
  }, [percent, controls.domain])
  const readoutLabel = (role: 'reference' | 'compare') =>
    meta[role].driver_code +
    (meta.reference.driver_code === meta.compare.driver_code ? ' L' + meta[role].lap_number : '')
  function readout(values: (number | null)[]) {
    if (station === index) return values[index] ?? '—'
    if (channel.key === 'brake' || channel.key === 'gear') return values[Math.floor(station)] ?? '—'
    return interpolateAt(values, station)?.toFixed(channel.key === 'speed_kmh' ? 1 : 0) ?? '—'
  }
  return (
    <section className="trace">
      <div className="trace-head">
        <h3>
          {channel.label} <small>{channel.unit}</small>
        </h3>
        <div className="trace-values">
          {isDelta ? (
            <span>Δ {signed(interpolateAt(estimated.delta_s, station) ?? estimated.delta_s[index])} s</span>
          ) : (
            <>
              <span className="ref">
                {readoutLabel('reference')} {readout(a)}
              </span>
              <span className="cmp">
                {readoutLabel('compare')} {readout(b!)}
              </span>
            </>
          )}
        </div>
      </div>
      <div className="plot" ref={host} role="slider" tabIndex={0} aria-valuemin={controls.domain[0]} aria-valuemax={controls.domain[1]}
        aria-valuenow={percent} onKeyDown={e=>{
          const step=e.key==='ArrowRight'?1:e.key==='ArrowLeft'?-1:0
          if (!step) return
          e.preventDefault()
          const next=Math.max(0,Math.min(a.length-1,index+step))
          controls.scrub(estimated.axis.progress[next]*100)
        }} aria-label={channel.label + ' by estimated lap progress'} />
    </section>
  )
}

export default function Traces({ data, sessionId, drivers }: { data: Comparison; sessionId:string; drivers: Driver[] }) {
  const { axis, series, delta_s } = data.estimated
  const map=useLapMap(series)
  const entries=useMemo(() => (['reference','compare'] as const).map(role => ({
    code: data.meta[role].driver_code,
    team: drivers.find(driver=>driver.driver_code===data.meta[role].driver_code)?.team_name ?? '',
    lap: data.meta[role].lap_number,
    duration: data.measured.lap_duration_s[role],
  })), [drivers, data.meta, data.measured])
  const progress=axis.progress
  const full: Domain=[progress[0]*100,progress[progress.length-1]*100]
  const [domain,setDomain]=useState<Domain>(full)
  const [index,setIndex]=useState(0)
  const [pan,setPan]=useState(false)
  const [playing,setPlaying]=useState(false)
  const [speed,setSpeed]=useState(1)
  const sector=axis.sector_boundaries.find(b=>progress[index]<=b.progress)?.sector ?? 3
  const first=Math.max(0,progress.findIndex(v=>v*100>=domain[0]-.000001))
  let last=nearest(progress,domain[1]/100)
  if(progress[last]*100>domain[1]+.000001) last--
  const [liveCompareIndex,setLiveCompareIndex]=useState<number | null>(null)
  const markerFrame=useRef<MarkerFrame | null>(null)
  const clock=useRef<number | null>(null)
  const times=series.reference.elapsed_s
  const compareTimes=series.compare.elapsed_s
  const durations=data.measured.lap_duration_s
  const whole=first===0 && last===progress.length-1
  const simultaneous= data.coverage.complete_lap && times[0]<=.002 && compareTimes[0]<=.002 && !!map &&
    !!series.reference.positions?.some(Boolean) && !!series.compare.positions?.some(Boolean)
  // The charts inspect equal distance. The circuit compares equal time,
  // including when a chart scrub seeks to a reference-driver sample.
  const compareIndex=simultaneous ? liveCompareIndex ??
    markerIndex(compareTimes,times[index],0,compareTimes.length-1) : index
  const begin=first===0 ? 0 : times[first]
  const refEnd=last===progress.length-1 && full[1]>=99.999 ? durations.reference : times[last]
  const end=simultaneous && whole ? Math.max(refEnd,durations.compare) : refEnd
  const space=useReconstruction(map,data,first,last)
  const previousRange=useRef<Domain>(domain)
  const autoPlay=useRef(false)
  function open(driver:DriverIndex) {
    autoPlay.current=false
    setPlaying(false)
    previousRange.current=domain
    space.open(driver,clock.current ?? times[index],simultaneous)
  }
  function close() {
    // A preview never mutates the paused replay or its chart range.
    setDomain(previousRange.current)
    space.close()
  }
  function seek(m:Moment, play:boolean) {
    const t=simultaneous ? m.time : interpolateAt(times,m.index)
    if(t==null) return
    // At equal time the other lap can be outside this sector. Restore the
    // full range in that case, rather than clamping to a different moment.
    const outside=t<begin || t>=end
    if(outside) setDomain(full)
    showFrame(t,outside ? 0 : first,outside ? times.length-1 : last,outside ? durations.reference : refEnd)
    autoPlay.current=play
    space.returning.current={driver:m.driver,onReturned(){
      if(autoPlay.current) setPlaying(true)
      autoPlay.current=false
    }}
    space.close()
  }
  function manual() {
    autoPlay.current=false
    if(space.value) return
    setPlaying(false)
    setLiveCompareIndex(null)
    clock.current=null
    markerFrame.current?.()
  }
  function zoom(range:Domain) {
    manual()
    const width=Math.min(full[1]-full[0],Math.max(range[1]-range[0],(full[1]-full[0])*4/(progress.length-1)))
    const left=Math.max(full[0],Math.min(full[1]-width,range[0]))
    const right=left+width
    setDomain([left,right])
    if(space.value) {
      space.reset()
      return
    }
    setIndex(i=>{
      if(progress[i]*100<left) return progress.findIndex(v=>v*100>=left-.000001)
      if(progress[i]*100>right) {
        const j=nearest(progress,right/100)
        return progress[j]*100>right+.000001 ? j-1 : j
      }
      return i
    })
  }
  const controls:ChartControls={domain,full,pan,zoom,pause:manual,
    scrub:p=>{
      const i=Math.max(first,Math.min(last,nearest(progress,p/100)))
      if(space.value) space.scrub(i)
      else { manual();setIndex(i) }
    }}
  function togglePlayback() {
    autoPlay.current=false
    if (!playing && (clock.current===null || clock.current>=end)) {
      clock.current=index===first || index>=last ? begin : times[index]
    }
    setPlaying(!playing)
  }
  // Seeking from a ghost and an ordinary animation frame use exactly
  // the same per-driver clocks, interpolated poses and finish conditions.
  function showFrame(t:number,first:number,last:number,refEnd:number) {
      clock.current=t
      const refMarker=t>=refEnd ? last : markerIndex(times,t,first,last)
      const cmpMarker=simultaneous
        ? (t>=durations.compare ? compareTimes.length-1 : markerIndex(compareTimes,t,0,compareTimes.length-1))
        : refMarker
      const refPose=motionIndex(times,refMarker)
      // Full replays share a clock. In aligned mode each lap reaches
      // this station at its own time. Never blend DRS state codes.
      const k=Math.floor(refPose)
      const otherTime=simultaneous ? t : compareTimes[k]+
        (compareTimes[Math.ceil(refPose)]-compareTimes[k])*(refPose-k)
      markerFrame.current?.(refPose,simultaneous ? motionIndex(compareTimes,cmpMarker) : refPose,t,otherTime)
      // Keep the finish sample for the recorded finish, even when the nearest
      // grid point would round up a fraction of a second earlier.
      setIndex(t>=refEnd ? last : Math.max(first,Math.min(last - (times[last]>=refEnd-.002 ? 1 : 0),nearest(times,t))))
      if(simultaneous) {
        setLiveCompareIndex(t>=durations.compare ? compareTimes.length-1 :
          Math.min(compareTimes.length-2,nearest(compareTimes,t)))
      }
  }
  useEffect(()=>{
    if(!playing) return
    const origin=performance.now(), start=clock.current ?? begin
    let frame=0
    function tick(now:number) {
      const t=Math.min(end,start+(now-origin)*speed/1000)
      showFrame(t,first,last,refEnd)
      if(t>=end) setPlaying(false)
      else frame=requestAnimationFrame(tick)
    }
    frame=requestAnimationFrame(tick)
    return ()=>cancelAnimationFrame(frame)
  },[playing,speed,times,compareTimes,first,last,begin,refEnd,end,simultaneous,durations.compare])
  const ranges: {label:string; range:Domain}[]=[{label:'Full lap',range:full}]
  axis.sector_boundaries.forEach((b,i)=>ranges.push({label:'S'+b.sector,
    range:[Math.max(full[0],i?axis.sector_boundaries[i-1].progress*100:0),Math.min(full[1],b.progress*100)]}))
  const pct=progress[index]*100
  const station=space.moment?.index ?? Math.max(first,Math.min(index,last))
  return <section className="traces">
    <h2>Telemetry by lap progress<span className="heading-dot">.</span></h2>
    <p className="quality-line">{data.meta.grid_points} samples · Shared coverage {(data.coverage.compared_progress.start*100).toFixed(1)}–{(data.coverage.compared_progress.end*100).toFixed(1)}% · Alignment uncertainty {data.uncertainty.stated_seconds.toFixed(3)} s</p>
    <div className="analysis-grid">
      <aside className="lap-inspector" onPointerMove={e=>{
        if (e.pointerType!=='mouse' || e.buttons || !e.target || !(e.target as Element).closest('.circuit-stage')) return
        const box=e.currentTarget.getBoundingClientRect()
        e.currentTarget.style.setProperty('--inspection-angle',((e.clientX-box.left)/box.width*6-3).toFixed(2)+'deg')
      }} onPointerLeave={e=>e.currentTarget.style.removeProperty('--inspection-angle')}>
        {circuits[sessionId] && <CircuitView circuit={circuits[sessionId]} sessionId={sessionId} map={map} drivers={entries}
          reconstruction={{...space,open,close}} playing={playing} simultaneous={simultaneous} markerFrame={markerFrame}
          index={index} comparisonIndex={simultaneous ? motionIndex(compareTimes,compareIndex) : index}/>}
        {space.value ? <SpacetimeControls tools={space} data={data} seek={seek} simultaneous={simultaneous}/> : <>
        {map && <p className="quality-line">{simultaneous ? 'Circuit markers share elapsed lap time.' : 'Circuit markers show aligned lap distance.'}</p>}
        <div className="lap-position"><span>Reference lap progress · S{sector}</span><strong>{pct.toFixed(1)}<small>%</small></strong></div>
        <div className="lap-ruler" aria-hidden="true">
          <b style={{left:domain[0]+'%',width:(domain[1]-domain[0])+'%'}}/>
          {axis.sector_boundaries.map((b,i)=>{
            const start=i ? axis.sector_boundaries[i-1].progress : 0
            return <span key={b.sector} style={{left:start*100+'%',width:(b.progress-start)*100+'%'}}>S{b.sector}</span>
          })}
          <em style={{left:pct+'%'}}/>
        </div>
        <div className="lap-metrics"><span>{axis.distance_m[index].toFixed(0)} m</span><span>Est. Δ {signed(delta_s[index])} s</span></div>
        <div className="lap-speeds">{(['reference','compare'] as const).map(role=><span className={role==='reference'?'ref':'cmp'} key={role}>{data.meta[role].driver_code} · L{data.meta[role].lap_number}<strong>{series[role].speed_kmh[role==='compare' ? Math.round(compareIndex) : index]} <small>km/h</small></strong></span>)}</div>
        <div className="replay-controls"><button className="ghost mini" onClick={togglePlayback}>{playing?<Pause size={13}/>:<Play size={13}/>} {playing?'Pause':'Play'}</button>
          <button className="ghost mini" aria-label="Restart replay" onClick={()=>{autoPlay.current=false;setPlaying(false);clock.current=begin;markerFrame.current?.();setIndex(first);setLiveCompareIndex(null)}}><RotateCcw size={13}/></button>
          <select aria-label="Playback speed" value={speed} onChange={e=>setSpeed(Number(e.target.value))}>{[.5,1,2,4].map(n=><option key={n} value={n}>{n}×</option>)}</select></div>
        </>}
      </aside>
      <div className="trace-stack" onPointerLeave={space.value ? () => space.hover(null) : undefined}>
        <div className="chart-tools" aria-label="Chart range">{ranges.map(({label,range})=><button key={label} disabled={range[1]<=range[0]} aria-pressed={Math.abs(domain[0]-range[0])<.001 && Math.abs(domain[1]-range[1])<.001} onClick={()=>zoom(range)}>{label}</button>)}<button aria-pressed={pan} onClick={()=>{setPlaying(false);setPan(!pan)}}>Pan</button></div>
        <p className="plot-note">Hover or touch to inspect. Scroll or pinch to zoom. Drag to select a range, or turn on Pan to move it.</p>
        {channels.map(channel=><Trace key={channel.key} data={data} channel={channel} index={Math.round(station)} station={station} controls={controls}/>)}
      </div>
    </div>
  </section>
}
