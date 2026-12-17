import { useMemo } from 'react'
import { replayPaths } from './circuit-motion'
import type { Comparison } from './api'

type Point = [number, number]

export function useLapMap(series: Comparison['estimated']['series']) {
  return useMemo(()=>{
    const ref=series.reference.positions ?? [], cmp=series.compare.positions ?? []
    const valid=(p:Point|null):p is Point=>p!==null && p.every(Number.isFinite)
    const all=[...ref,...cmp].filter(valid)
    if(all.length<3) return null
    const xs=all.map(p=>p[0]), ys=all.map(p=>p[1])
    const left=Math.min(...xs), right=Math.max(...xs), top=Math.max(...ys), bottom=Math.min(...ys)
    if(right===left || top===bottom) return null
    const scale=Math.min(156/(right-left),90/(top-bottom))
    const project=(p:Point|null)=>p && valid(p) ? [90+(p[0]-(left+right)/2)*scale,55-(p[1]-(top+bottom)/2)*scale] : null
    const reference=ref.map(project), compare=cmp.map(project)
    const points:number[][]=[], breaks=new Set<number>()
    let gap=true
    for(let i=0;i<Math.max(ref.length,cmp.length);i++){
      const p=reference[i] ?? compare[i]
      if(!p){gap=true;continue}
      if(gap) breaks.add(points.length)
      points.push(p); gap=false
    }
    // Undo SVG normalization and convert the imported decimetres to metres.
    const metresPerUnit=.1/scale
    return {
      telemetry:[series.reference, series.compare],
      braking:series.reference.brake.map((value,i)=>Math.max(value,series.compare.brake[i] ?? 0)),
      metresPerUnit, sampleCount:Math.max(reference.length,compare.length),
      playback:replayPaths(reference,compare,metresPerUnit),points,breaks,
      path:points.map((p,i)=>(breaks.has(i)?'M':'L')+p.join(' ')).join(' '),
    }
  },[series])
}
export type LapMap = NonNullable<ReturnType<typeof useLapMap>>

// Between samples, use the same velocity on both sides of a timing knot.
// The harmonic mean of adjacent speeds gives monotone Hermite tangents.
// Each slope is bounded by twice the interval speed, so no overshoot or
// reversal. Integer stations and the numerical telemetry stay unchanged.
export function motionIndex(times:number[], index:number) {
  const i=Math.floor(index), f=index-i
  if(!f) return index
  const dt=times[i+1]-times[i]
  if(!(dt>0)) return index
  const previous=times[i]-times[i-1], next=times[i+2]-times[i+1]
  const a=previous>0 ? 2*dt/(previous+dt) : 1
  const b=next>0 ? 2*dt/(next+dt) : 1
  return index + f*(1-f)*((a-1)*(1-f)-(b-1)*f)
}

// Fractional indices are render coordinates only. Exact times select exact vertices.
export function markerIndex(times: number[], t: number, first: number, last: number) {
  if (t <= times[first]) return first
  if (t >= times[last]) return last
  let low=first, high=last
  while (high-low>1) {
    const mid=(low+high) >>> 1
    if (times[mid] <= t) low=mid
    else high=mid
  }
  return low+(t-times[low])/(times[high]-times[low])
}
