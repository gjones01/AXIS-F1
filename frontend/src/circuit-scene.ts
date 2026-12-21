import * as THREE from 'three'
import { spacetimeCamera } from './spacetime-camera'
import { graphicsLab } from './graphics-lab'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { LapMap } from './lap-map'
import { cloudLight, daylightProbe, turfBlades } from './circuit-daylight'
import { buildRoad } from './circuit-road'
import { wingVortices } from './wing-vortices'
import { flapOpening } from './drs'
import { createMiniatures } from './miniature'
import { frameBudget, studioQuality } from './studio-quality'

export type CameraMode = 'overview' | 'reference' | 'compare'
export interface CircuitDriver { code:string; team:string; lap:number; duration:number }

const {clamp,lerp,smoothstep}=THREE.MathUtils
const broadcast=new THREE.Vector3(18,34,30).normalize()
const distance=4100

// Fit actual projected points, not an axis-aligned box. Long, narrow venues
// benefit from a landscape view. Only the overview uses this orientation.
function overviewFrame(plan:THREE.BufferGeometry) {
  const position=plan.getAttribute('position')
  const origin=new THREE.Vector3(), overhead=new THREE.Vector3()
  let best=Infinity, w=0, h=0
  for(let k=-12;k<12;k++){
    const a=k*Math.PI/24, c=Math.cos(a), s=Math.sin(a)
    let l=Infinity,r=-Infinity,b=Infinity,t=-Infinity
    for(let i=0;i<position.count;i+=4) {
      const x=position.getX(i),z=position.getZ(i)
      const u=c*x-s*z, v=s*x+c*z
      l=Math.min(l,u);r=Math.max(r,u)
      b=Math.min(b,v);t=Math.max(t,v)
    }
    const score=Math.max((r-l)/2,(t-b)*.83)
    if(score>=best) continue
    best=score
    w=r-l;h=(t-b)*.83
    origin.set((c*(r+l)+s*(t+b))/2,0,(c*(t+b)-s*(r+l))/2)
    overhead.set(.67*s,1,.67*c).normalize()
  }
  return {origin,overhead,w,h}
}

export function drawCircuit(host:HTMLElement, points:number[][], map?:LapMap|null,
                            sessionId='', drivers:CircuitDriver[] = []) {
  const renderer=new THREE.WebGLRenderer({alpha:true,antialias:true,stencil:!!map,powerPreference:'low-power'})
  const el=renderer.domElement
  const gl=renderer.getContext() as WebGL2RenderingContext
  const quality=studioQuality(gl,matchMedia('(pointer:coarse)').matches,'circuit')
  const {circuit,enabled}=quality
  const budget=frameBudget()
  renderer.toneMapping=THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure=1.02
  renderer.shadowMap.enabled=circuit.shadow>0 && enabled('shadows')
  renderer.shadowMap.type=THREE.PCFSoftShadowMap
  renderer.shadowMap.autoUpdate=false
  const track=buildRoad(points,sessionId,map,invalidate,quality.tier)
  const scene=new THREE.Scene()
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,1,9000)
  const controls=new OrbitControls(camera,el)
  controls.enablePan=false
  controls.enableZoom=false
  controls.maxPolarAngle=1.15
  const {origin,overhead,w,h}=overviewFrame(track.plan.geometry)
  const direction=overhead.clone()
  camera.position.copy(origin).addScaledVector(direction,distance)
  controls.target.copy(origin)
  controls.update()
  const probe=map && quality.half && quality.tier!=='low' && enabled('probe') ? daylightProbe(renderer,quality.tier) : null
  if(probe) {
    scene.environment=probe.texture
    scene.environmentIntensity=.71
  }
  const vegetation=map && track.turf && circuit.grass && enabled('grass') ? turfBlades(quality.tier) : null
  if(vegetation) {
    // The apron slopes down nearly to the grass roots. Mask the visible
    // pavement to keep individual tips out of gutters and recessed kerbs.
    for(const part of track.road.children) {
      const surface=(part as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>).material
      surface.stencilWrite=true
      surface.stencilRef=1
      surface.stencilZPass=THREE.ReplaceStencilOp
    }
    scene.add(vegetation.mesh)
  }
  const sun=new THREE.DirectionalLight(0xffeed0,3.08)
  const sky=new THREE.HemisphereLight(0xddeaff,0x8d8170,probe ? .87 : 1.98)
  const sunOffset=sun.position.set(-16,19,-10).clone()
  const across=new THREE.Vector3(0,1,0).cross(sunOffset).normalize()
  const rise=new THREE.Vector3().crossVectors(sunOffset,across).normalize()
  sun.castShadow=renderer.shadowMap.enabled
  const shadowSize=renderer.shadowMap.enabled ? circuit.shadow : 0
  sun.shadow.mapSize.set(shadowSize,shadowSize)
  Object.assign(sun.shadow.camera,{left:-23,right:23,top:23,bottom:-23,near:1,far:68})
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.bias=-.00018
  sun.shadow.normalBias=.018
  track.road.children.forEach(m=>{m.receiveShadow=m.castShadow=true})
  track.ground.receiveShadow=true
  scene.add(sky,sun,sun.target,track.road,track.plan,track.ground)

  const fleet=map ? createMiniatures(map.telemetry,quality.compact) : null
  const cars=fleet?.cars ?? []
  const effects=cars.map((_,i)=>{
    const events=map!.telemetry[i].drs_events ?? []
    const wake=enabled('vapor') && events.some(e=>e[1]===1) ? wingVortices(map!,i,quality.compact) : null
    if(wake) scene.add(wake.mesh)
    const times=map!.telemetry[i].elapsed_s
    const end=Math.min(drivers[i].duration,times[times.length-1])
    return {events,wake,end,index:0,time:0}
  })
  cars.forEach((car,i)=>{
    car.setTeam(drivers[i]?.team ?? '')
    car.group.visible=false
    scene.add(car.group)
  })
  const clouds=map && !quality.compact && enabled('clouds') ? cloudLight(scene,distance) : null
  // These are independent laps. The selected body gets its own depth range
  // when the cars coincide, without displacing either vehicle in world space.
  let selected=0
  const progress=[0,0]
  cars.forEach(({group},i)=>{
    group.children.forEach(obj=>{
      if(!obj.castShadow) return
      obj.onBeforeRender=()=>{if(i===selected) gl.depthRange(0,.997)}
      obj.onAfterRender=()=>{if(i===selected) gl.depthRange(0,1)}
    })
  })
  const labels=cars.map((_,i)=>{
    const label=document.createElement('span')
    const d=drivers[i]
    label.className='circuit-callout '+(i?'cmp':'ref')
    label.textContent=d?.code ?? (i?'B':'A')
    if(d && drivers[1-i]?.code===d.code) label.textContent+=' L'+d.lap
    label.setAttribute('aria-hidden','true')
    host.appendChild(label)
    return label
  })
  el.tabIndex=0
  el.setAttribute('aria-label','Circuit overview. Drag or use arrow keys to rotate.')
  host.prepend(el)

  const motion=matchMedia('(prefers-reduced-motion: reduce)')
  let mode:CameraMode='overview'
  let visible=false,disposed=false,frame=0,lastPlayback=0
  let width=1,height=1,span=1,full=1
  let changing=false, startTime=-1, clockRunning=false
  const from=new THREE.Vector3(),startDirection=new THREE.Vector3()
  const aim=origin.clone(),goal=origin.clone()
  const reconstruction=spacetimeCamera(scene,camera,controls,el,drivers,quality.tier,origin,overhead,distance,invalidate)
  const hasPose=cars.map(()=>false)
  const anchors=cars.map(()=>new THREE.Vector3())
  let startSpan=1
  const antialias=import.meta.env.DEV && gl.getContextAttributes()?.antialias
  const lab=import.meta.env.DEV ? graphicsLab('circuit',renderer,scene,quality.tier,()=>
    el.width*el.height*(8*(antialias ? 4 : 1)+4) + shadowSize**2*4 +
    (track.turf?2:1)*(quality.tier==='low'?1024:1280)*1024*4*4/3 + (probe ? probe.width*probe.height*8 : 0)) : undefined
  function invalidate() {
    if(!frame && !disposed && visible && !document.hidden) frame=requestAnimationFrame(draw)
  }
  function frameView() {
    camera.left=-span*width/height/2
    camera.right=-camera.left
    camera.top=span/2
    camera.bottom=-camera.top
    camera.updateProjectionMatrix()
  }
  function resolution() {
    const density=quality.software ? 1 : circuit.density
    renderer.setDrawingBufferSize(width,height,Math.min(density,Math.sqrt(circuit.pixels/(width*height)))*budget.scale)
    el.style.width='100%'
    el.style.height='100%'
  }
  function resize() {
    if (!host.clientWidth || !host.clientHeight) return
    reconstruction.resize(height,host.clientHeight)
    width=host.clientWidth
    height=host.clientHeight
    resolution()
    // Fit the projected bounds, including room for the two timing labels.
    full=Math.max(200,w*height/width,h)*1.22
    if(!changing && !reconstruction.state) span=mode==='overview' ? full : closeSpan()
    frameView()
    invalidate()
  }
  function closeSpan(){return clamp(height*.094,15,19)}
  function placeLabels(){
    for(let i=0;i<labels.length;i++){
      const car=cars[i].group,p=anchors[i]
      p.copy(car.position)
      p.y+=.96*car.scale.x
      p.project(camera)
      p.x=(1+p.x)*width*.5
      p.y=(1-p.y)*height*.5
      labels[i].hidden=!car.visible || p.x<0 || p.x>width || p.y<0 || p.y>height
    }
    for(let i=0;i<labels.length;i++){
      const label=labels[i],{x,y}=anchors[i]
      if(label.hidden) continue
      // Keep a consistent corner per driver while following. Switching
      // quadrants at every pass made the tag jump across its own car.
      const other=anchors[1-i]
      const near=mode==='overview' && !labels[1-i].hidden && Math.abs(x-other.x)<94
      const margin=label.textContent!.length>3 ? 82 : 54
      const left=x<margin ? false : x>width-margin ? true :
        near && Math.abs(x-other.x)>18 && Math.abs(y-other.y)<46 ? x<other.x : i===0
      const above=y>44 && (y>height-44 || (near && Math.abs(y-other.y)>16 ? y<other.y : i===0))
      label.dataset.left=String(left)
      label.dataset.above=String(above)
      label.style.transform='translate3d('+x.toFixed(2)+'px,'+y.toFixed(2)+'px,0)'
    }
  }
  function draw(now:number) {
    frame=0
    if(!visible || disposed || document.hidden) return
    lab?.begin()
    const following=mode!=='overview'
    const subject=cars[selected]?.group
    if(!following) goal.copy(origin)
    else if(subject && hasPose[selected]) {
      goal.copy(subject.position)
      goal.y+=.9
    }
    const targetSpan=following ? closeSpan() : full
    const shot=reconstruction.tick(now,full,width/height,motion.matches,goal,following?broadcast:overhead,targetSpan)
    if(shot) {
      changing=false
      startTime=-1
      span=shot.span
      aim.copy(controls.target)
      direction.subVectors(camera.position,aim).normalize()
      frameView()
      if(shot.done) {
        controls.enabled=!following
        if(!following) controls.update()
      }
    } else if(changing) {
      if(startTime<0) startTime=now
      const t=motion.matches ? 1 : smoothstep(now-startTime,0,650)
      // Interpolate the framing logarithmically. Pan first on the way down,
      // then zoom, so the target stays in frame even on a long circuit.
      span=Math.exp(lerp(Math.log(startSpan),Math.log(targetSpan),t))
      const pan=following ? 1-Math.pow(1-t,6) : Math.pow(t,6)
      aim.lerpVectors(from,goal,pan)
      direction.lerpVectors(startDirection,following ? broadcast : overhead,t).normalize()
      if(t>=1) {
        changing=false
        controls.enabled=!following
      }
    } else if(following) {
      // Once the transition has settled the rig translates with the car.
      // A frame-dependent chase offset would kick on slow frames and at 4×.
      aim.copy(goal)
    }
    if(!shot && (following || changing || !controls.enabled || startTime>=0)) {
      controls.target.copy(aim)
      camera.position.copy(aim).addScaledVector(direction,distance)
      camera.lookAt(aim)
      frameView()
      if(!changing) {
        startTime=-1
        if(!following) controls.update()
      }
    }

    const phase=shot?.phase ?? 0
    renderer.toneMappingExposure=1.02*(1-.61*phase)
    track.plan.material.color.setScalar(1-.76*phase)
    const detail=span<height*2.8
    track.plan.visible=!detail
    track.road.visible=detail
    const lens=reconstruction.state?.lens
    const deck=lens && map ? lens.index/(map.sampleCount-1) : reconstruction.state ? -1 : progress[selected]
    if(detail) track.selectDeck(span<220 ? deck : -1)
    track.detail.value=1-smoothstep(span,45,320)
    const size=Math.max(1,span/height*3.55)
    for(let i=0;i<cars.length;i++) {
      const car=cars[i]
      car.group.visible=hasPose[i] && phase<.38
      car.group.scale.setScalar(size*(1-smoothstep(phase,.15,.38)))
      car.setOverview(!detail)
    }
    vegetation?.update(aim,span,motion.matches ? 0 : effects[0]?.time ?? 0,budget.scale)
    camera.updateMatrixWorld()
    reconstruction.update(height)
    for(let i=0;i<effects.length;i++){
      const {wake,time,index,events}=effects[i]
      if(!wake) continue
      if(!cars[i].group.visible || time>effects[i].end || span>48) wake.mesh.visible=false
      else wake.update(time,index,events,camera,1-smoothstep(span,22,48))
    }
    if(clouds) clouds.value=1-smoothstep(span,35,90)
    sun.shadow.intensity=.88*(1-smoothstep(span,38,65))
    if(span<65 && renderer.shadowMap.enabled){
      sun.target.position.copy(aim)
      // Lock the shadow grid to world texels as the camera follows a lap.
      // Only quantize the light. The camera and car keep their exact poses.
      const texel=46/shadowSize
      for(const axis of [across,rise]) {
        const offset=aim.dot(axis)
        sun.target.position.addScaledVector(axis,Math.round(offset/texel)*texel-offset)
      }
      sun.position.copy(sunOffset).add(sun.target.position)
      renderer.shadowMap.needsUpdate=true
    }
    lab?.pass('draw')
    renderer.render(scene,camera)
    lab?.endPass('draw')
    if(phase>.13) labels.forEach(label=>label.hidden=true)
    else placeLabels()
    lab?.end(budget.scale,[
      reconstruction.state ? reconstruction.state.ghosts.length+' moments' : '',
      detail?'road':'plan',probe?'HDR sky':'hemisphere',sun.shadow.intensity && shadowSize?'PCF soft shadows':'',
      clouds?.value?'cloud cover':'',vegetation?.mesh.visible?'instanced turf':'',effects.some(e=>e.wake?.mesh.visible)?'vortices':''
    ].filter(Boolean).join(' · '))
    if(changing && !clockRunning) invalidate()
    shot?.callback?.()
  }
  // The telemetry frame already renders both poses and the camera. Avoid
  // scheduling a second camera-only pass ahead of the next replay tick.
  function setPlaying(playing:boolean) {
    clockRunning=playing
    if(!playing) {
      lastPlayback=0
      invalidate()
    }
  }
  function setSamples(ref:number,cmp:number,refTime:number,cmpTime:number,running=false) {
    if(!map) return
    const last=map.sampleCount-1
    progress[0]=ref/last
    progress[1]=cmp/last
    for(let i=0;i<cars.length;i++){
      const car=cars[i]
      const effect=effects[i]
      effect.time=i===0 ? refTime : cmpTime
      effect.index=i===0 ? ref : cmp
      const opening=effect.time>effect.end ? 0 : flapOpening(effect.events,effect.time,motion.matches)
      car.flap.rotation.z=lerp(-.61,-.04,opening)
      const pose=map.playback[i](effect.index)
      hasPose[i]=car.group.visible=!!pose
      if(!pose) continue
      car.group.position.set((pose.x-90)*map.metresPerUnit,0,(pose.z-55)*map.metresPerUnit)
      car.group.rotation.y=pose.yaw
      car.pose(pose.distance,pose.steer,effect.time)
    }
    if (running && visible && !document.hidden) {
      cancelAnimationFrame(frame)
      const now=performance.now()
      if(lastPlayback && !changing && now-lastPlayback<120 && budget.observe(now-lastPlayback)) resolution()
      lastPlayback=now
      draw(now)
    } else {
      lastPlayback=0
      invalidate()
    }
  }
  function setSpacetime(...args:Parameters<typeof reconstruction.set>) {
    const value=args[0]
    reconstruction.set(...args)
    el.setAttribute('aria-label',value ? 'Spacetime. Drag to orbit, scroll or pinch to zoom. Select a car to inspect it.' :
      mode==='overview' ? 'Circuit overview. Drag or use arrow keys to rotate.' : 'Following '+drivers[selected]?.code)
    if(!value) completeOffscreen()
    invalidate()
  }
  // Never block a requested seek on an animation frame in a hidden tab.
  function completeOffscreen() {
    if(!reconstruction.exiting || (visible && !document.hidden)) return
    const done=reconstruction.restore()
    changing=true
    startTime=performance.now()-1000
    startSpan=span
    from.copy(controls.target)
    startDirection.copy(direction)
    done?.()
  }
  function visibilityChanged() {
    completeOffscreen()
    invalidate()
  }
  function setMode(next:CameraMode) {
    if(next===mode) return
    from.copy(controls.target)
    startDirection.subVectors(camera.position,controls.target).normalize()
    startSpan=span
    mode=next
    selected=next==='compare' ? 1 : 0
    el.setAttribute('aria-label',mode==='overview' ? 'Circuit overview. Drag or use arrow keys to rotate.' :
      'Following '+(drivers[selected]?.code ?? next))
    controls.enabled=false
    startTime=-1
    changing=true
    invalidate()
  }
  function key(e:KeyboardEvent) {
    const index=['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].indexOf(e.key)
    if(!controls.enabled || index<0) return
    e.preventDefault()
    const s=new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target))
    if(index<2) s.theta+=index===0 ? -.12 : .12
    else s.phi=clamp(s.phi+(index===2 ? -.1 : .1),.08,1.15)
    camera.position.setFromSpherical(s).add(controls.target)
    controls.update()
  }
  controls.addEventListener('change',invalidate)
  el.addEventListener('keydown',key)
  const observer=new ResizeObserver(resize)
  observer.observe(host)
  // A layout shift followed by scrollIntoView can queue both exit and
  // entry in a single delivery. Only the most recent state is current.
  const viewport=new IntersectionObserver(entries=>{
    visible=entries[entries.length-1].isIntersecting
    completeOffscreen()
    lastPlayback=0
    invalidate()
  })
  viewport.observe(host)
  document.addEventListener('visibilitychange',visibilityChanged)
  resize()
  for(const car of cars) car.group.visible=true
  renderer.compile(scene,camera)
  for(const car of cars) car.group.visible=false
  function dispose() {
    disposed=true
    cancelAnimationFrame(frame)
    observer.disconnect()
    viewport.disconnect()
    document.removeEventListener('visibilitychange',visibilityChanged)
    el.removeEventListener('keydown',key)
    reconstruction.dispose()
    controls.dispose()
    labels.forEach(label=>label.remove())
    lab?.dispose()
    track.dispose()
    for(const effect of effects) effect.wake?.dispose()
    fleet?.dispose()
    probe?.dispose()
    vegetation?.dispose()
    sun.shadow.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    el.remove()
  }
  return {dispose,setSamples,setMode,setPlaying,setSpacetime,resetSpacetime:reconstruction.reset}
}
