import * as THREE from 'three'
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { createSpacetimeScene } from './spacetime-scene'
import type { Moment, Spacetime } from './spacetime'

const {clamp,lerp,smootherstep} = THREE.MathUtils

// Reuse the replay camera, scene and render loop. Once a shot has arrived
// nothing animates unless the inspector or OrbitControls invalidates the view.
export function spacetimeCamera(
  scene: THREE.Scene, camera: THREE.OrthographicCamera, controls: OrbitControls, el: HTMLCanvasElement,
  drivers: {team:string}[], tier: string, origin: THREE.Vector3, overhead: THREE.Vector3,
  distance: number, invalidate: () => void,
) {
  let layer: ReturnType<typeof createSpacetimeScene> | undefined
  let state: Spacetime | null = null
  let hover: (m: Moment | null) => void, select: (m: Moment) => void
  let returned: (() => void) | undefined
  let anchor=0, phase=0, phaseFrom=0, start=0, ms=0, spanFrom=1, moving=false, exiting=false
  const from=new THREE.Vector3(), to=new THREE.Vector3(), offset=new THREE.Vector3()
  const a=new THREE.Spherical(), b=new THREE.Spherical()
  let overview=true
  // Fit just the recorded portion inside the chart's sector or zoom window.
  // Project both laps onto the overview axes once per domain change.
  const centre=origin.clone()
  let extentX=0,extentY=0
  function fit(paths: Moment[][]) {
    const heading=Math.atan2(overhead.x,overhead.z)
    const c=Math.cos(heading), s=Math.sin(heading)
    let l=Infinity,r=-Infinity,low=Infinity,high=-Infinity
    for(const path of paths) for(const {x,z} of path) {
      const u=c*x-s*z, v=s*x+c*z
      l=Math.min(l,u); r=Math.max(r,u)
      low=Math.min(low,v); high=Math.max(high,v)
    }
    if(!Number.isFinite(l)) {
      centre.copy(origin)
      extentX=extentY=0
      return
    }
    centre.set((c*(r+l)+s*(high+low))/2,0,(c*(high+low)-s*(r+l))/2)
    extentX=r-l
    extentY=(high-low)*overhead.y
  }
  // OrbitControls can move its target off the road when panning or zooming
  // towards empty space. Keep a fixed ground pivot at full scale and fit
  // both paths against the *current* camera axes as the view rotates.
  function constrain(view:Spacetime, span:number, aspect:number, full:number, zoom:number) {
    offset.subVectors(camera.position,controls.target).setLength(distance)
    const pivot=controls.target
    pivot.y=0
    if(view.lens) pivot.set(view.lens.x,0,view.lens.z)
    const focus=view.lens ? pivot : centre
    camera.updateMatrixWorld()
    // Project ground-plane displacements onto the right and up axes.
    const e=camera.matrixWorldInverse.elements
    const radiusOf=(x:number,z:number)=>Math.max(Math.abs(x*e[0]+z*e[8])/aspect,Math.abs(x*e[1]+z*e[9]))
    let radius=0
    for(const path of view.paths) for(const m of path) {
      radius=Math.max(radius,radiusOf(m.x-focus.x,m.z-focus.z))
    }
    const fitSpan=radius ? Math.max(32,2*1.17*radius) : full
    if(!view.lens) {
      // A saturated wheel or pinch can round-trip a fraction below fit.
      overview=span>=fitSpan*(1-1e-6) || (overview && zoom<=1)
      if(overview) {
        pivot.copy(centre)
        span=fitSpan
      } else {
        // Let the user zoom towards the cursor and pan along a corner. Limit
        // travel near full scale and keep at least one recorded point inside
        // the viewport even after a large wheel, pinch or pan gesture.
        const reach=radiusOf(pivot.x-centre.x,pivot.z-centre.z)
        if(reach) pivot.lerp(centre,Math.max(0,1-(fitSpan-span)/2/reach))
        let nearest:Moment|undefined, gap=Infinity
        for(const path of view.paths) for(const m of path) {
          const d=radiusOf(m.x-pivot.x,m.z-pivot.z)
          if(d<gap) { nearest=m; gap=d }
        }
        const limit=span*lerp(.10,.43,smootherstep(span/fitSpan,.65,1))
        if(nearest && gap>limit) {
          pivot.x=lerp(nearest.x,pivot.x,limit/gap)
          pivot.z=lerp(nearest.z,pivot.z,limit/gap)
        }
      }
    }
    controls.enablePan=!view.lens && !overview
    // Ortho zoom-to-cursor also changes the distance to the ground plane.
    // Restore the camera's distance before the next orbit or animated move.
    camera.position.copy(pivot).add(offset)
    controls.minZoom=Math.min(1,span/fitSpan)
    return span
  }
  const events=new AbortController()
  const {signal}=events
  let down: {x:number;y:number;id:number} | undefined
  function clear() {
    if (state?.hover && !exiting) hover(null)
    el.style.cursor=''
  }
  function pick(e: PointerEvent) {
    if (!state || !layer || moving || exiting) return null
    const box=el.getBoundingClientRect()
    const u=(e.clientX-box.left)/box.width, v=(e.clientY-box.top)/box.height
    return layer.pick(2*u-1,1-2*v,camera,box.height,e.pointerType==='touch')
  }
  el.addEventListener('pointerdown', e=>{
    if(!state || moving || exiting) return
    down=e.isPrimary && e.button===0 ? {x:e.clientX,y:e.clientY,id:e.pointerId} : undefined
  }, {signal})
  el.addEventListener('pointermove', e=>{
    if(!state || moving || exiting) return
    if(down && Math.hypot(down.x-e.clientX,down.y-e.clientY)>5) down=undefined
    if(e.buttons || e.pointerType==='touch') { clear(); return }
    const hit=pick(e)
    el.style.cursor=hit?'pointer':'grab'
    if(hit!==state.hover) hover(hit)
  }, {signal})
  el.addEventListener('pointerup', e=>{
    if(down?.id===e.pointerId && Math.hypot(down.x-e.clientX,down.y-e.clientY)<=5) {
      const hit=pick(e)
      if(hit) select(hit)
    }
    down=undefined
  }, {signal})
  el.addEventListener('pointercancel', ()=>{down=undefined; clear()}, {signal})
  el.addEventListener('pointerleave',clear,{signal})
  el.addEventListener('wheel',clear,{signal,passive:true})
  function begin(duration: number) {
    from.copy(controls.target)
    a.setFromVector3(offset.subVectors(camera.position,from))
    spanFrom=(camera.top-camera.bottom)/camera.zoom
    phaseFrom=phase
    controls.enabled=false
    moving=true
    start=performance.now()
    ms=duration
    down=undefined
    el.style.cursor=''
    invalidate()
  }
  function reset() {
    if(state && !state.lens && !exiting) begin(480)
  }
  function set(value: Spacetime | null, onHover:typeof hover, onSelect:typeof select, done?:()=>void) {
    hover=onHover
    select=onSelect
    if (!value) {
      if (!state) { done?.(); return }
      if(done) returned=done
      if(exiting) return
      exiting=true
      if(done) anchor=(state.selected ?? state.frozen)?.time ?? anchor
      state={...state,hover:null}
      begin(920)
      return
    }
    layer ??= createSpacetimeScene(scene,drivers,tier)
    if(state?.paths!==value.paths) fit(value.paths)
    if (!state || exiting) {
      exiting=false
      returned=undefined
      anchor=value.origin
      begin(1380)
    } else if (value.paths!==state.paths) begin(480)
    else if (value.lens!==state.lens) {
      // Continuous time-slider input should reposition the lens immediately.
      // A fresh selection or return to the overview gets a full camera move.
      const tracking = state.lens && value.lens && moving && phase===1
      begin(tracking ? 0 : 840)
    }
    state=value
  }

  function restore() {
    if(state) layer?.update(state,0,anchor,camera,1)
    state=null
    phase=0
    moving=exiting=false
    controls.enablePan=controls.enableZoom=controls.zoomToCursor=false
    controls.screenSpacePanning=true
    controls.zoomSpeed=1
    controls.minZoom=0
    controls.maxZoom=Infinity
    controls.minPolarAngle=0
    camera.zoom=1
    const onComplete=returned
    returned=undefined
    return onComplete
  }
  function tick(now:number, full:number, aspect:number, reduced:boolean,
                replayGoal:THREE.Vector3, replayDirection:THREE.Vector3, replaySpan:number) {
    if(!state) return null
    const zoom=camera.zoom
    let span=(camera.top-camera.bottom)/zoom
    camera.zoom=1
    if(moving) {
      const t=reduced || !ms ? 1 : smootherstep(now-start,0,ms)
      const lens=state.lens
      const fitSpan=extentX || extentY ? Math.max(32,1.17*Math.max(extentX/aspect,extentY)) : full
      const dest=exiting ? replaySpan : lens ? clamp((lens.speed ?? 180)/3.6*1.25,44,92) : fitSpan
      if(exiting) to.copy(replayGoal)
      else if(lens) to.set(lens.x,0,lens.z)
      else to.copy(centre)
      b.setFromVector3(exiting ? replayDirection : overhead)
      if(!exiting && lens) {
        b.theta=a.theta
        b.phi=clamp(a.phi,.52,.88)
      }
      // A smooth zoom out before traversing long distances also handles
      // seeking to an opposite corner from an already magnified time lens.
      const pull=Math.max(spanFrom,dest,Math.min(full,from.distanceTo(to)*1.3/Math.min(1,aspect)))
      const zoomOut=Math.log(pull/spanFrom), zoomIn=Math.log(pull/dest)
      const split=clamp(zoomOut/(zoomOut+zoomIn || 1),.08,.92)
      span=spanFrom*Math.exp(zoomOut*smootherstep(t,0,split)-zoomIn*smootherstep(t,split,1))
      const pan=smootherstep(t,Math.max(0,split-.48),Math.min(1,split+.48))
      controls.target.lerpVectors(from,to,pan)
      const angle=b.theta-a.theta
      offset.setFromSphericalCoords(distance,lerp(a.phi,b.phi,t),a.theta+Math.atan2(Math.sin(angle),Math.cos(angle))*t)
      camera.position.copy(controls.target).add(offset)
      camera.lookAt(controls.target)
      phase=lerp(phaseFrom,exiting ? 0 : 1,t)
      if(t===1) {
        if(exiting) return {span, phase:0, done:true, callback:restore()}
        overview=!lens
        controls.enableZoom=true
        controls.zoomToCursor=!lens
        controls.screenSpacePanning=false
        controls.zoomSpeed=2.35
        controls.minPolarAngle=.08
        controls.enabled=true
        moving=false
      }
    }
    if(!moving) span=constrain(state,span,aspect,full,zoom)
    controls.maxZoom=span/13
    return {span,phase,done:false,callback:undefined}
  }
  function resize(oldHeight:number, newHeight:number) {
    // The inspector grows downward. Keep the frozen car's pixels per metre
    // and vertical anchor through that layout change before pulling out.
    if(!moving || oldHeight===newHeight || oldHeight<2) return
    const change=spanFrom*(newHeight/oldHeight-1)
    offset.setFromMatrixColumn(camera.matrixWorld,1)
    from.addScaledVector(offset,-.5*change)
    spanFrom+=change
  }
  function update(height:number) {
    if(state) layer?.update(state,phase,anchor,camera,height)
    if(moving) invalidate()
  }
  function dispose(){
    events.abort()
    layer?.dispose()
  }
  return {set, tick, update, resize, dispose, restore, reset, get state(){return state},get exiting(){return exiting}}
}
