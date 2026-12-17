// TracingInsights converts raw FastF1 10/12/14 to 1 before ingestion.
// These events are the archive's binary channel, not raw OpenF1 codes.
export type DrsEvent = [elapsed:number, state:0 | 1 | null]

export function eventIndex(events:DrsEvent[], time:number) {
  let lo=0,hi=events.length
  while(lo<hi) {
    const mid=(lo+hi)>>>1
    if(events[mid][0]<=time) lo=mid+1
    else hi=mid
  }
  return lo-1
}

// Only the hinge has mechanical travel. The underlying state (and vapor
// emission) switches discretely at the recorded instant.
export function flapOpening(events:DrsEvent[], time:number, reduced:boolean) {
  const index=eventIndex(events,time)
  if(index<0) return 0
  const state=events[index][1]
  if(state===null || reduced) return state===1 ? 1 : 0
  // Account for an interrupted stroke when edges are less than 75 ms
  // apart. Looking back one stroke is sufficient even after a seek.
  let angle:number=state
  for(let i=index;i>0;i--){
    const f=(time-events[i][0])/.075
    const previous=events[i-1][1]
    if(f>=1 || previous===null) break
    angle+=(previous-Number(events[i][1]))*(1-f*f*(3-2*f))
  }
  return angle
}
