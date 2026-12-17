// The API samples time on a uniform, sector-aligned distance grid, but
// returns the nearest GPS fix. Fixes describe the line, not speed: several
// cells can share one fix and the next pair can be tens of metres apart.
type Fix = number[] | null
type Point = number[]
const mix = (a:number, b:number, f:number) => a+(b-a)*f
const angle = (a:number) => Math.atan2(Math.sin(a),Math.cos(a))
const clamp = (x:number, hi:number) => Math.max(0,Math.min(hi,x))

// Resample the spatial curve only. One step is about two metres regardless
// of the GPS cadence. Repeated fixes have zero length and consume no time.
function uniform(points:Point[], metres:number) {
  const arc=new Float64Array(points.length)
  for(let i=1;i<points.length;i++){
    const a=points[i-1], b=points[i]
    arc[i]=arc[i-1]+Math.hypot(a[0]-b[0],a[1]-b[1])
  }
  const length=arc[arc.length-1]
  const count=Math.max(1,Math.round(length*metres/2))
  const curve:Point[]=[points[0]]
  let j=1
  for(let i=1;i<count;i++){
    const d=length*i/count
    while(j<arc.length-1 && arc[j]<d) j++
    const f=(d-arc[j-1])/(arc[j]-arc[j-1])
    const a=points[j-1], b=points[j]
    curve.push([mix(a[0],b[0],f),mix(a[1],b[1],f)])
  }
  curve.push(points[points.length-1])
  return curve
}

// Symmetric spatial filter, evaluated once when the comparison loads.
// Preserve the ends and remeasure the length after rounding GPS kinks.
function smooth(values:number[]) {
  const last=values.length-1
  return values.map((v,i)=>i===0 || i===last ? v :
    (values[Math.max(0,i-2)]+4*values[i-1]+6*v+4*values[i+1]+values[Math.min(last,i+2)])/16)
}

function tangent(curve:Point[],i:number) {
  const a=curve[Math.max(0,i-2)], b=curve[Math.min(curve.length-1,i+2)]
  return Math.atan2(a[1]-b[1],b[0]-a[0])
}

// Keep each driver's lateral line, without adding the nearest fix's
// longitudinal timing error to the gap. Restrict the projection to the
// local part of the lap so a crossing or hairpin cannot steal a car.
function lateral(path:Fix[], index:number, p:Point, normal:Point) {
  let best=Infinity, offset=0
  const first=Math.max(0,Math.floor(index)-4), last=Math.min(path.length-1,Math.ceil(index)+4)
  for(let i=first;i<=last;i++){
    const a=path[i]
    if(!a) continue
    const b=path[i+1] ?? a
    const dx=b[0]-a[0], dz=b[1]-a[1]
    const x=a[0]-p[0], z=a[1]-p[1]
    const f=clamp(-(x*dx+z*dz)/(dx*dx+dz*dz || 1),1)
    const u=x+f*dx, v=z+f*dz
    const distance=u*u+v*v
    if(distance<best) {
      best=distance
      offset=u*normal[0]+v*normal[1]
    }
  }
  return offset
}

function buildRun(paths:Fix[][], start:number, end:number, metres:number) {
  const points:Point[]=[]
  for(let i=start;i<=end;i++) points.push(paths[0][i] ?? paths[1][i]!)
  const raw=uniform(points,metres)
  const x=smooth(raw.map(p=>p[0])), z=smooth(raw.map(p=>p[1]))
  const centre=uniform(x.map((v,i)=>[v,z[i]]),metres)
  const last=centre.length-1
  const normals=centre.map((_,i)=>{
    const yaw=tangent(centre,i)
    return [Math.sin(yaw),Math.cos(yaw)]
  })
  const lanes=paths.map(path=>{
    const offsets=smooth(centre.map((p,i)=>lateral(path,mix(start,end,i/last),p,normals[i])))
    const line=centre.map((p,i)=>[p[0]+normals[i][0]*offsets[i],p[1]+normals[i][1]*offsets[i]])
    const yaw=line.map((_,i)=>tangent(line,i))
    const distance=new Float64Array(line.length)
    for(let i=1;i<=last;i++){
      const a=line[i-1], b=line[i]
      distance[i]=distance[i-1]+metres*Math.hypot(b[0]-a[0],b[1]-a[1])
    }
    const steer=yaw.map((_,i)=>{
      const a=Math.max(0,i-3), b=Math.min(last,i+3)
      const change=angle(yaw[b]-yaw[a])
      return Math.max(-.47,Math.min(.47,Math.atan(3.51*change/(distance[b]-distance[a] || 1))))
    })
    return {line,yaw,steer,distance}
  })
  return {start,rate:last/(end-start || 1),lanes}
}

export function replayPaths(reference:Fix[], comparison:Fix[], metres:number) {
  const paths=[reference,comparison]
  const runs:ReturnType<typeof buildRun>[]=[]
  const n=Math.max(reference.length,comparison.length)
  for(let i=0;i<n;i++){
    if(!reference[i] && !comparison[i]) continue
    const start=i
    while(i+1<n && (reference[i+1] || comparison[i+1])) i++
    const run=buildRun(paths,start,i,metres)
    for(let j=start;j<=i;j++) runs[j]=run
  }

  // Each fractional index already comes from its own elapsed_s clock.
  // No spring, catch-up, or second time integration during rendering.
  return paths.map((path,role)=>(index:number,out={x:0,z:0,yaw:0,steer:0,distance:0})=>{
    const k=Math.floor(index)
    if(!path[k] || !path[Math.ceil(index)]) return null
    const run=runs[k]
    const {line,yaw,steer,distance}=run.lanes[role]
    const u=clamp((index-run.start)*run.rate,line.length-1)
    const i=Math.floor(u), j=Math.ceil(u), f=u-i
    out.x=mix(line[i][0],line[j][0],f)
    out.z=mix(line[i][1],line[j][1],f)
    out.yaw=yaw[i]+angle(yaw[j]-yaw[i])*f
    out.steer=mix(steer[i],steer[j],f)
    out.distance=mix(distance[i],distance[j],f)
    return out
  })
}
