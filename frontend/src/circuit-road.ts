import * as THREE from 'three'
import { roadFinish } from './circuit-surface'
import type { LapMap } from './lap-map'

const { smoothstep, clamp, lerp } = THREE.MathUtils
const spacing = 2.4
const edge = 6.5
const v = (x: number, z: number) => new THREE.Vector2(x,z)
const mod = (i: number, n: number) => ((i % n) + n) % n

// Only the scenery is resampled. The two cars use the unmodified XY paths.
// Split at missing data and remove repeated fixes before taking derivatives.
function paths(points: number[][], metres: number, breaks?: Set<number>) {
  const runs: THREE.Vector2[][] = []
  let line: THREE.Vector2[] = []
  for (let i=0;i<points.length;i++) {
    const p=v((points[i][0]-90)*metres, (points[i][1]-55)*metres)
    if (!i || breaks?.has(i)) { line=[]; runs.push(line) }
    if (!line.length || line[line.length-1].distanceTo(p)>.05) line.push(p)
  }
  return runs.filter(r => r.length>1)
}

function roadSamples(path: THREE.Vector2[], loop: boolean) {
  const line = path.slice()
  if (loop) {
    // A timing-line fix can overshoot the first one by a sample. Connecting
    // those two points directly creates a short hairpin across the straight.
    const tangent=(line.find(p=>p.distanceTo(line[0])>20) ?? line[1]).clone().sub(line[0]).normalize()
    while(line.length>3) {
      const gap=line[line.length-1].clone().sub(line[0])
      if(gap.length()>32 || gap.dot(tangent)<-1) break
      line.pop()
    }
    line.push(line[0])
  }
  const length = [0]
  for (let i=1;i<line.length;i++) length.push(length[i-1]+line[i].distanceTo(line[i-1]))
  const total=length[length.length-1]
  const count=Math.max(2, Math.round(total/spacing))
  const step=total/count
  const n=loop ? count : count+1
  const at=(i:number) => loop ? mod(i,n) : clamp(i,0,n-1)
  const raw: THREE.Vector2[]=[]
  let k=1
  for(let i=0;i<n;i++) {
    const d=i*step
    while(k<length.length-1 && length[k]<d) k++
    raw.push(line[k-1].clone().lerp(line[k], (d-length[k-1])/(length[k]-length[k-1] || 1)))
  }
  // Symmetric spatial filter in metres. This removes individual GPS kinks and
  // keeps sampling density from deciding where a corner starts.
  const smooth=(points: THREE.Vector2[], span:number) => points.map((p,i)=>{
    if(!loop && (i===0 || i===n-1)) return p
    const sum=v(0,0)
    for(let j=-span;j<=span;j++) sum.addScaledVector(points[at(i+j)],span+1-Math.abs(j))
    return sum.divideScalar((span+1)**2)
  })
  const road=smooth(raw,5)
  const turn=road.map((p,i)=>{
    const incoming=p.clone().sub(road[at(i-9)]), outgoing=road[at(i+9)].clone().sub(p)
    return Math.atan2(incoming.cross(outgoing),incoming.dot(outgoing))
  })
  // The telemetry is a racing line. Move the estimated road centre away
  // from the inside of the bend, keeping the measured line on the asphalt.
  const centre=smooth(road.map((p,i)=>{
    const t=road[at(i+2)].clone().sub(road[at(i-2)]).normalize()
    return p.clone().addScaledVector(v(t.y,-t.x),Math.tanh(turn[i]*3.6)*3.2)
  }),3)
  const normals=centre.map((_,i)=>{
    const t=centre[at(i+1)].clone().sub(centre[at(i-1)]).normalize()
    return v(-t.y,t.x)
  })
  // Limit each side by the smaller of the two neighbouring bend radii.
  // Taper the apron as the inside normals converge on a tight hairpin.
  const limits=centre.map((p,i)=>{
    const j=at(i+1), delta=centre[j].clone().sub(p)
    const bend=normals[i].clone().sub(normals[j]).dot(delta)
    return bend ? delta.lengthSq()/bend : Infinity
  })
  // Spatial bins keep this linear in track length. At parallel straights
  // (Baku), share the available space. A crossing (Suzuka) has two decks
  // with no height channel in the data, so show the active deck up close.
  const cells=new Map<string,number[]>()
  const cell=(p:THREE.Vector2,x=0,y=0)=> (Math.floor(p.x/32)+x)+','+(Math.floor(p.y/32)+y)
  const room=centre.map(()=>[Infinity,Infinity])
  let crossing=false
  const separation=v(0,0)
  centre.forEach((p,i)=>{
    for(let dx=-1;dx<=1;dx++) for(let dy=-1;dy<=1;dy++){
      const indices=cells.get(cell(p,dx,dy))
      if(!indices) continue
      for(const j of indices) {
        if(i-j<20 || (loop && n-i+j<20)) continue
        separation.subVectors(centre[j],p)
        const gap=separation.length()
        if(gap>32) continue
        if(Math.abs(normals[i].dot(normals[j]))<.72){
          if(gap<4) crossing=true
          continue
        }
        const a=Number(separation.dot(normals[i])>0), b=Number(separation.dot(normals[j])<0)
        room[i][a]=Math.min(room[i][a],gap*.47)
        room[j][b]=Math.min(room[j][b],gap*.47)
      }
    }
    const key=cell(p)
    if(!cells.has(key)) cells.set(key,[])
    cells.get(key)!.push(i)
  })
  const widths=[-1,1].map((sign,side)=>{
    const cap=limits.map((r,i)=>Math.min(18,room[i][side],r*sign>0 ? .88*r*sign : Infinity))
    const taper=cap.map((_,i)=>{
      let limit=18
      for(let k=-16;k<=16;k++) limit=Math.min(limit,cap[at(i+k)]+.42*Math.max(0,Math.abs(k)-1))
      return limit
    })
    return taper.map((width,i)=>Math.min(width,
      (taper[at(i-2)]+2*taper[at(i-1)]+2*width+2*taper[at(i+1)]+taper[at(i+2)])/8))
  })
  return {centre,normals,turn,at,step,count,widths,crossing}
}

type Side = { apex:number; exit:number; raised:number; wide:number; bevel:number }
function margins(turn:number[], at:(i:number)=>number, side:number, monza:boolean, street:boolean) {
  const corners=turn.map((_,i)=>{
    let angle=0
    for(let j=-5;j<=5;j++) angle+=turn[at(i+j)]*(6-Math.abs(j))/36
    return angle*side
  })
  return corners.map((angle,i):Side=>{
    // An exit lies on the outside, downstream of the apex. Stop before
    // the next change of direction, leaving the straights unpainted.
    const apex=smoothstep(angle,.105,.215)
    const behind=-corners[at(i-14)]
    const exit=smoothstep(behind,.15,.32)*(1-smoothstep(Math.abs(angle),.035,.205))*(1-apex)
    const wide=smoothstep(Math.max(-angle,behind),.04,.42)
    const chicane=Math.max(-corners[at(i+27)],-corners[at(i-27)])
    const raised=street || monza ? 0 : smoothstep(chicane,.2,.43)*smoothstep(angle,.42,.8)
    const bevel=monza ? 1 : 1-smoothstep(angle,.2,.36)
    return {apex,exit,wide,raised,bevel}
  })
}

// Heights in metres. FIA drawing standard 2024, verge and kerbs, types 1–4.
// The rounded secondary strip sits behind a 50 mm kerb. These profiles
// illustrate conventions, not measured kerb schedules for individual venues.
function section(m:Side, rib:number, monza:boolean, street:boolean) {
  const up=m.apex*(monza || street ? .05 : .1-.05*Math.max(m.bevel,m.raised))
  const down=-.05*m.exit
  const h=up*(1-rib*.32*(1-m.bevel))+down*(1-rib*.32)
  const crown=.144*m.raised
  const rear=h-.018*(1-Math.max(m.apex,m.exit))
  const runoff=street ? 1.6 : 2.8+5.8*m.wide
  // lateral distance beyond the white line, height, baked occlusion
  return [
    [0,0,1], [.085,h*.04,.85], [1.05,h*(.68+.32*m.bevel),1],
    [1.52,h,1], [1.59,rear-.014,.78], [1.68,-.022,.64],
    [1.78,-.024+.56*crown,.93], [1.99,-.024+crown,1],
    [2.24,-.024+crown,1], [2.47,-.024+.58*crown,.8], [2.56,-.035,.65],
    [2.7,-.055,.95], [2.7+runoff,-.105,1],
  ]
}

// Edge offset, normalized height, local occlusion. Keep a narrow bevel
// along the top edge to catch sunlight even at the follow camera angle.
// At this scale wire mesh aliases badly. A rolled top cable and the
// tapered uprights give a stable silhouette and cast physical shadows.
const fenceProfile=[
  [.135,0],[.135,1.34],[-.14,1.88],[-.055,1.88],[.225,1.36],[.225,0],
]
const railProfile=[[-.145,1.81],[-.145,1.89],[-.055,1.89],[-.055,1.81]]
const wallProfile=[
  [0,0,.44], [0,.07,.78], [.065,.25,.92], [.065,.94,1], [.1,1,1],
  [.28,1,1], [.32,.95,.9], [.32,0,.58],
]

export function buildRoad(points:number[][], sessionId:string, map?:LapMap|null, invalidate=()=>{}, tier='high') {
  // Before a comparison the catalogue outline is in normalized diagram units.
  const metres=map?.metresPerUnit ?? 14
  const runs=paths(points,metres,map?.breaks)
  const monza=sessionId.includes('-italian-')
  const street=/azerbaijan|las-vegas|saudi-arabian/.test(sessionId)
  const finish=roadFinish(sessionId,invalidate,tier)
  const road=new THREE.Group()
  let hasCrossing=false
  // Batch adjacent cross sections into chunks so a close camera submits
  // only its local road. A separate low-detail strip covers the whole lap.
  const planPos:number[]=[], planColor:number[]=[], planIdx:number[]=[]
  const color=new THREE.Color()
  for(const path of runs) {
    const loop=!map || (runs.length===1 && path.length>12 && path[0].distanceTo(path[path.length-1])<32)
    const {centre,normals,turn,at,count,step,widths,crossing}=roadSamples(path,loop)
    if(crossing && runs.length===1) hasCrossing=true
    // A complete path that begins on the timing line can carry an
    // illustrative staggered grid. Never draw one at a telemetry gap.
    const grid=loop && map && map.telemetry[0].elapsed_s[0]<=.002 && !map.breaks.has(1) &&
      map.telemetry.some(lap=>lap.positions?.[0])
    const lapLength=count*step
    if(grid) finish.lapLength.value=lapLength
    const sides=[-1,1].map(sign=>margins(turn,at,sign,monza,street))
    // Rubber is scenery. Spread the two laps' brake zones over nearby road
    // segments and keep the curvature fallback on discontinuous tracks.
    const peak=turn.map((a,i)=>{
      let braking=0
      if(map && runs.length===1) {
        const k=Math.round(i/count*(map.braking.length-1))
        for(let n=-2;n<=2;n++) braking+=(map.braking[k+n] || 0)*(3-Math.abs(n))/9
      }
      return Math.max(Math.abs(a),.65*Math.abs(turn[at(i+18)]),braking*.59)
    })
    const bend=turn.map((a,i)=>Math.sign(a)*smoothstep(Math.abs(a),0,.55))
    const base=planPos.length/3
    for(let i=0;i<=count;i++){
      const j=at(i), p=centre[j], normal=normals[j]
      // Exaggerate just the overview stroke to keep the two edges readable
      // at the panel's small scale. The close view uses metre dimensions.
      for(const d of [-22,-17,-15,-12,12,15,17,22]) {
        const m=sides[Number(d>0)][j], offset=Math.abs(d)
        const kerb=m.apex+m.exit
        color.setHex(offset===12 ? 0x575f67 : offset===15 ? 0xe9e8df :
          kerb>.6 ? (i%10<5 ? 0xe64536 : finish.alternate) : offset===17 ? 0x929b9d : 0x293b38)
        planColor.push(color.r,color.g,color.b)
        planPos.push(p.x+normal.x*d,0,p.y+normal.y*d)
      }
      if(i<count) for(let k=0;k<7;k++){
        const a=base+i*8+k
        planIdx.push(a,a+1,a+9,a,a+9,a+8)
      }
    }

    for(let start=0;start<count;start+=112) {
      const end=Math.min(start+112,count)
      const pos:number[]=[], meta:number[]=[], paint:number[]=[], idx:number[]=[]
      function vertex(p:THREE.Vector2,normal:THREE.Vector2,d:number,h:number,s:number,b:number,r:number,
                      kerb:number,raised:number,ao:number,margin:number,lateral=d) {
        pos.push(p.x+normal.x*d,h,p.y+normal.y*d)
        meta.push(s,lateral,b,r)
        paint.push(kerb,raised,ao,margin)
      }
      function join(a:number,b:number,n:number,reverse=false) {
        for(let j=0;j<n-1;j++,a++,b++) {
          if(reverse) idx.push(a,b,b+1,a,b+1,a+1)
          else idx.push(a,a+1,b+1,a,b+1,b)
        }
      }
      for(let i=start;i<=end;i++){
        const j=at(i), p=centre[j], normal=normals[j]
        const a=pos.length/3
        for(const sign of [-1,1]) {
          const half=Math.min(edge,widths[Number(sign>0)][j]*.82)
          vertex(p,normal,half*sign,0,i*step,bend[j],peak[j],0,0,1,0,edge*sign)
        }
        if(i>start) join(a-2,a,2)
      }
      for(const sign of [-1,1]) {
        const side=sides[Number(sign>0)], width=widths[Number(sign>0)]
        let last=-1, wallLast=-1, railLast=-1
        for(let i=start;i<=end;i++){
          const j=at(i), next=at(i+1), a=side[j], b=side[next]
          // Recessed joints on ribbed blocks. All columns share the same
          // longitudinal split, including the gutter and the outer bevel.
          const ribbed=(a.apex*(1-a.bevel)+a.exit+b.apex*(1-b.bevel)+b.exit)>.05
          for(const f of i===end || !ribbed ? [0] : [0,.1,.91]){
            const m:Side={apex:lerp(a.apex,b.apex,f),exit:lerp(a.exit,b.exit,f),
              raised:lerp(a.raised,b.raised,f),wide:lerp(a.wide,b.wide,f),bevel:lerp(a.bevel,b.bevel,f)}
            const row=section(m,f===0 ? 1 : 0,monza,street)
            const p=centre[j].clone().lerp(centre[next],f)
            const normal=normals[j].clone().lerp(normals[next],f)
            const limit=lerp(width[j],width[next],f)
            const half=Math.min(edge,limit*.82)
            const lastColumn=row[row.length-1]
            lastColumn[0]=Math.min(lastColumn[0],Math.max(3.2,limit-half))
            const stretch=Math.min(1,(limit-half)/lastColumn[0])
            const offset=pos.length/3
            for(const [d,h,ao] of row) {
              vertex(p,normal,(half+d*stretch)*sign,h,(i+f)*spacing,bend[j],peak[j],
                (m.apex+m.exit)*stretch,m.raised*stretch,ao,d/lastColumn[0],(edge+d)*sign)
            }
            if(last>=0) join(last,offset,row.length,sign<0)
            last=offset
            // Cast-in-place panels at street circuits and a pit wall along
            // the start straight. The curb and wall use separate vertices
            // so the upright face cannot bend the ground normals.
            if(f===0 && (street || (grid && sign<0))){
              const d=i*step
              const station=d>lapLength*.5 ? d-lapLength : d
              const ramp=street ? 1 : smoothstep(station,-196,-188)*(1-smoothstep(station,62,70))
              if(ramp<=0 || stretch<.82){wallLast=railLast=-1; continue}
              const x=half+lastColumn[0]*stretch-.36
              const wall=pos.length/3
              const top=ramp*1.16-.105
              for(const [w,h,ao] of wallProfile){
                vertex(p,normal,(x+w)*sign,lerp(-.105,top,h),d,0,0,h,-1,ao,w,sign*(edge+3))
              }
              if(wallLast>=0) join(wallLast,wall,wallProfile.length,sign<0)
              wallLast=wall
              if(tier==='high' || tier==='ultra'){
                const rail=pos.length/3
                for(const [w,h] of railProfile) {
                  vertex(p,normal,(x+w)*sign,top+h*ramp,d,0,0,h,-2,1,w,sign*(edge+3))
                }
                if(railLast>=0) join(railLast,rail,railProfile.length,sign<0)
                railLast=rail
                if(i%2===0 && i!==end){
                  const post=pos.length/3
                  for(const a of [-.055,.055]) {
                    const foot=v(p.x+normal.y*a,p.y-normal.x*a)
                    for(const [w,h] of fenceProfile) {
                      vertex(foot,normal,(x+w)*sign,top+h*ramp,d,0,0,h,-2,.8,w,sign*(edge+3))
                    }
                  }
                  join(post,post+fenceProfile.length,fenceProfile.length,sign<0)
                }
              }
            }
          }
        }
      }
      const g=new THREE.BufferGeometry()
      g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3))
      g.setAttribute('course',new THREE.Float32BufferAttribute(meta,4))
      g.setAttribute('border',new THREE.Float32BufferAttribute(paint,4))
      g.setIndex(idx)
      g.computeVertexNormals()
      const mesh=new THREE.Mesh(g,finish.asphalt)
      mesh.userData.progress=(start+end)/(2*count)
      road.add(mesh)
    }
  }

  const overview=new THREE.BufferGeometry()
  overview.setAttribute('position',new THREE.Float32BufferAttribute(planPos,3))
  overview.setAttribute('color',new THREE.Float32BufferAttribute(planColor,3))
  overview.setIndex(planIdx)
  overview.computeVertexNormals()
  const plan=new THREE.Mesh(overview,new THREE.MeshStandardMaterial({vertexColors:true,roughness:.7,side:THREE.DoubleSide}))
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(8000,8000).rotateX(-Math.PI/2),finish.verge)
  ground.position.y=-.12
  return {
    road, plan, ground, turf:finish.turf, detail:finish.detail,
    selectDeck(progress:number) {
      if(!hasCrossing) return
      for(const mesh of road.children) {
        const delta=Math.abs(mesh.userData.progress-progress)
        mesh.visible=delta<.2 || delta>.8
      }
    },
    dispose(){
      road.children.forEach(mesh=>(mesh as THREE.Mesh).geometry.dispose())
      overview.dispose();plan.material.dispose()
      ground.geometry.dispose();finish.dispose()
    },
  }
}
