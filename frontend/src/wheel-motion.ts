import type { Series } from './api'

// Illustrative wheels only. Integrate the recorded speed curve once, then
// sample it by lap time so neither a pause nor a seek can accumulate error.
export function wheelMotion({elapsed_s: times,speed_kmh: speed,brake}: Series) {
  if (times.length<2 || times.length!==speed.length || !times.every(Number.isFinite)) return
  const distance = new Float64Array(times.length)
  const glow = new Float32Array(times.length)
  for (let i=1; i<times.length; i++) {
    const dt=times[i]-times[i-1], before=speed[i-1], after=speed[i]
    if (!(dt>0) || !Number.isFinite(before) || !Number.isFinite(after)) return
    distance[i]=distance[i-1]+dt*(before+after)/7.2
    // A brake signal alone can be a light tap. Gate the glow on a substantial
    // loss of kinetic energy per second while braking. No temperature data.
    const load = brake[i-1]===1 ? (before*before-after*after)/(2*3.6*3.6*dt) : 0
    const intensity=Math.min(1,Math.max(0,(load-480)/1400))
    glow[i]=intensity+(glow[i-1]-intensity)*Math.exp(-dt/(intensity>glow[i-1] ? .22 : .61))
  }
  const sample={distance:0,glow:0,speed:0}
  return (time:number)=>{
    if (!Number.isFinite(time)) return
    let i=0,j=times.length-1
    while(j-i>1){
      const mid=(i+j)>>>1
      if(times[mid]<=time)i=mid
      else j=mid
    }
    // The car can finish first. Hold its final wheel orientation and clear
    // any braking cue outside that driver's actual telemetry window.
    const elapsed=Math.min(times[times.length-1],Math.max(times[0],time))
    const t=elapsed-times[i], fraction=t/(times[j]-times[i])
    sample.speed=speed[i]+fraction*(speed[j]-speed[i])
    sample.distance=distance[i]+t*(speed[i]+sample.speed)/7.2
    sample.glow=time===elapsed ? glow[i]+fraction*(glow[j]-glow[i]) : 0
    return sample
  }
}
