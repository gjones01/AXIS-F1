import * as THREE from 'three'
import { ghostBody, ghostPalette } from './miniature'
import type { Moment, Spacetime } from './spacetime'
import { createRibbons } from './spacetime-ribbons'

// All distances are in the same world metres as the replay. Only the size of
// the models, never the sampled coordinates, is exaggerated at map scale.
const keys = [new THREE.Color(0x65b8ff),new THREE.Color(0xffaa5b)]
const wave = /* glsl */ `
  uniform float phase, anchor, extent, lensTime, metres, magnification, ghostMode;
  uniform vec3 key;
  uniform float emphasis;
  float arrival(float t) {
    float lag = abs(t-anchor)/extent;
    return smoothstep(0.,.29,phase-.69*lag);
  }
  float lens(float t) {
    return lensTime<0. ? 1. : 1.-.86*smoothstep(1.8,3.2,abs(t-lensTime));
  }
`

// Use one packed pose attribute per time slice. Rendering a full lap does
// not allocate any Object3Ds per sample. Supply the replay's actual paint
// swatches to both LODs so two cars on the same team retain their helmets.
function fleet(team:string,driver:number,models:THREE.BufferGeometry[]) {
  const uniforms={
    colors:{value:ghostPalette(team,driver)},key:{value:keys[driver]},
    phase:{value:0},anchor:{value:0},extent:{value:1},lensTime:{value:-1},
    metres:{value:1},magnification:{value:1},emphasis:{value:0},ghostMode:{value:1},
    selectedTime:{value:-1},
  }
  const paint=new THREE.ShaderMaterial({
    uniforms,transparent:true,toneMapped:false,depthWrite:true,
    vertexShader:wave+`
      uniform vec3 colors[10];
      uniform float selectedTime;
      attribute vec4 pose;
      varying vec4 ink;
      varying float edge;
      varying vec3 local;
      void main(){
        float t=pose.w;
        float a=arrival(t);
        float picked=float(abs(t-selectedTime)<.0001);
        float c=cos(pose.z), s=sin(pose.z);
        mat3 basis=mat3(c,0.,-s,0.,1.,0.,s,0.,c);
        vec3 p=basis*position;
        vec3 n=basis*normal;
        vec3 v=vec3(viewMatrix[0][2],viewMatrix[1][2],viewMatrix[2][2]);
        float sun=max(dot(n,normalize(vec3(-16.,19.,-10.))),0.);
        float rim=pow(1.-abs(clamp(dot(v,n),-1.,1.)),2.);
        vec3 pigment=colors[int(uv.x*10.)];
        vec3 lit=pigment*(.63+.84*sun)*uv.y;
        float wide=smoothstep(.45,3.,metres);
        vec3 tint=key*(.033+rim*.36+(.22+.19*emphasis)*wide+.19*picked);
        vec3 color=lit+tint+.027*sun;
        // Reserve colour primarily for the measured channel on heat maps.
        // As the viewer zooms into a corner the constructor colours return.
        float context=mix(.42,.095,smoothstep(.25,1.3,metres));
        float gain=mix(.45,.86,emphasis)*mix(context,1.,ghostMode);
        ink=vec4(color,mix(gain*lens(t),.97,picked)*a);
        local=position;
        edge=a;
        gl_Position=projectionMatrix*viewMatrix*vec4(vec3(pose.x,0.,pose.y)+p*magnification,1.);
        // Give the chosen lap and hovered slice priority at exact overlaps
        // using clip depth only. The screen coordinates remain unchanged.
        gl_Position.z+=projectionMatrix[2][2]*magnification*(1.6*emphasis+4.*picked);
      }
    `,
    fragmentShader:`
      varying vec4 ink;
      varying float edge;
      varying vec3 local;
      void main(){
        if(ink.a<.006) discard;
        vec3 rgb=ink.rgb;
        if(edge<.999) {
          // The edge travels nose to tail. Keep the grain anchored to the
          // individual mesh in both directions of the transition.
          vec3 cell=floor(local*vec3(14.,21.,19.));
          float noise=fract(dot(cell,vec3(.823,.411,.531)));
          float front=edge*1.42 - (.5-local.x*.18)-noise*.38;
          if(front<0.) discard;
          rgb+=vec3(.8,.88,1.)*(1.-smoothstep(.0,.22,front));
        }
        gl_FragColor=vec4(rgb,ink.a);
        #include <colorspace_fragment>
      }
    `,
  })
  function batch(base:THREE.BufferGeometry) {
    const geometry=new THREE.InstancedBufferGeometry()
    geometry.setIndex(base.index)
    for(const [name,attr] of Object.entries(base.attributes))geometry.setAttribute(name,attr)
    const mesh=new THREE.Mesh(geometry,paint)
    mesh.frustumCulled=false
    let poses:THREE.InstancedBufferAttribute
    function fill(moments:Moment[],start:number){
      const count=geometry.instanceCount=moments.length-start
      if(!poses || count>poses.count){
        if(poses)geometry.dispose()
        const capacity=THREE.MathUtils.ceilPowerOfTwo(Math.max(32,count))
        poses=new THREE.InstancedBufferAttribute(new Float32Array(capacity*4),4)
        poses.setUsage(THREE.DynamicDrawUsage)
        geometry.setAttribute('pose',poses)
      }
      for(let i=0;i<count;i++){
        const m=moments[start+i]
        poses.setXYZW(i,m.x,m.z,m.yaw,m.time)
      }
      poses.clearUpdateRanges()
      poses.addUpdateRange(0,count*4)
      poses.needsUpdate=true
    }
    return {mesh,fill}
  }
  const [overview,detail]=models.map(batch)
  return {uniforms,overview,detail,dispose(){
    paint.dispose()
    overview.mesh.geometry.dispose()
    detail.mesh.geometry.dispose()
  }}
}

function reticle() {
  const uniforms={key:{value:keys[0]},fade:{value:0}}
  const geometry=new THREE.PlaneGeometry(2,2)
  const material=new THREE.ShaderMaterial({
    uniforms,toneMapped:false,transparent:true,depthTest:false,depthWrite:false,
    vertexShader:`
      varying vec2 xy;
      void main(){
        xy=position.xy;
        vec4 center=modelViewMatrix[3];
        center.xy+=xy*length(modelMatrix[0].xyz);
        gl_Position=projectionMatrix*center;
      }
    `,
    fragmentShader:`
      varying vec2 xy;
      uniform vec3 key;
      uniform float fade;
      void main(){
        float d=length(xy);
        float aa=max(fwidth(d),.003);
        float angle=min(abs(xy.x),abs(xy.y));
        float arc=1.-smoothstep(.19,.19+aa,angle);
        float band=1.-smoothstep(aa*.35,aa*1.5,abs(d-.77));
        float notch=(1.-smoothstep(0.,aa,angle))*smoothstep(.76,.82,d)*(1.-smoothstep(.90,.98,d));
        float haze=exp(-abs(d-.77)*12.);
        float alpha=fade*min(1.,notch+band*(.29+.69*arc)+.14*haze);
        gl_FragColor=vec4(mix(key,vec3(1.),.58*arc*band),alpha);
        #include <colorspace_fragment>
      }
    `,
  })
  const mesh=new THREE.Mesh(geometry,material)
  mesh.renderOrder=40
  return {mesh,uniforms,dispose(){material.dispose();geometry.dispose()}}
}

const {smoothstep}=THREE.MathUtils

// The lens selects a common station, which the two cars reach at different
// elapsed times. Keep the fade and additional sampling on the same clocks.
function lensCenter(path:Moment[],focus:Moment|null) {
  if(!focus || !path.length)return -1
  let a=0,b=path.length-1
  while(b-a>1) {
    const i=(a+b)>>1
    if(path[i].index<focus.index) a=i
    else b=i
  }
  const first=path[a],last=path[b]
  if(first.run!==last.run || focus.index<first.index || focus.index>last.index)return -1
  if(a===b)return first.time
  return THREE.MathUtils.mapLinear(focus.index,first.index,last.index,first.time,last.time)
}

export function createSpacetimeScene(scene:THREE.Scene,drivers:{team:string}[],tier:string) {
  const compact=tier==='low' || tier==='balanced'
  const layer=new THREE.Group()
  layer.name='Lap reconstruction'
  layer.visible=false
  scene.add(layer)
  const models=[ghostBody(false),ghostBody(true)]
  const fleets=keys.map((_,i)=>fleet(drivers[i]?.team ?? '',i,models))
  const ribbons=createRibbons(layer,keys,wave,compact)
  for(const f of fleets) layer.add(f.overview.mesh,f.detail.mesh)
  const cursor=reticle()
  layer.add(cursor.mesh)
  const center=new THREE.Vector3(), axis=new THREE.Vector3()
  let metres=1,size=1,active=0
  const visible:Moment[]=[]
  function update(state:Spacetime,phase:number,anchorTime:number,camera:THREE.OrthographicCamera,height:number) {
    layer.visible=phase>0
    visible.length=0
    if(!layer.visible)return
    const {ghosts,lens,mode,driver}=state
    active=driver
    const focus=state.hover ?? state.selected ?? state.frozen
    metres=(camera.top-camera.bottom)/camera.zoom/height
    const aspect=(camera.right-camera.left)/(camera.top-camera.bottom)
    // Preserve legibility in the overview while allowing tighter intervals
    // to convey the genuine density of low-speed corners.
    const scale=mode==='ghosts' ? 2.15 : 1.56
    size=Math.max(1,metres*scale*Math.sqrt(state.interval))
    const extent=state.paths.reduce((d,path)=>path.length ? Math.max(d,
      Math.abs(path[0].time-anchorTime),Math.abs(path[path.length-1].time-anchorTime)) : d,1)
    const margin=7*size/(height*metres)
    const lensTimes=state.paths.map(path=>lensCenter(path,lens))
    const ghostMode=mode==='ghosts' ? 1 : mode==='paths' ? .33 : 0
    for(let i=0;i<fleets.length;i++){
      const f=fleets[i]
      const u=f.uniforms
      u.anchor.value=anchorTime;u.extent.value=extent;u.phase.value=phase
      u.ghostMode.value=ghostMode;u.emphasis.value=Number(i===driver)
      u.lensTime.value=lensTimes[i];u.metres.value=metres;u.magnification.value=size
      u.selectedTime.value=focus?.driver===i ? focus.time : -1
      const start=visible.length
      for(const m of ghosts) {
        if(m.driver!==i || phase<=.69*Math.abs(m.time-anchorTime)/extent)continue
        center.set(m.x,.5*size,m.z).project(camera)
        if(Math.abs(center.x)>1+margin/aspect || Math.abs(center.y)>1+margin)continue
        visible.push(m)
      }
      // Dense corners can fill the whole window. Drop only tessellation,
      // never timestamps, when that happens.
      const count=visible.length-start
      const detailed=metres<(compact ? .28 : .43) && count<=(compact ? 42 : 96)
      f.detail.mesh.visible=count>0 && detailed
      f.overview.mesh.visible=count>0 && !detailed
      if(count) {
        const batch=detailed ? f.detail : f.overview
        batch.mesh.renderOrder=i===driver?16:15
        batch.fill(visible,start)
      }
    }
    ribbons.update(state,phase,anchorTime,extent,metres,lensTimes)
    cursor.mesh.visible=!!focus
    if(focus) {
      cursor.mesh.position.set(focus.x,.48*size,focus.z)
      cursor.mesh.scale.setScalar(Math.max(12*metres,4.35*size))
      cursor.uniforms.key.value=keys[focus.driver]
      cursor.uniforms.fade.value=smoothstep(phase,.19,.56)
    }
  }

  // Pick against the projected wheelbase capsule. This gives 6 px cars and
  // high-detail cars consistent touch targets without a blocking GPU readback.
  function pick(x:number,y:number,camera:THREE.OrthographicCamera,height:number,touch=false) {
    const aspect=(camera.right-camera.left)/(camera.top-camera.bottom)
    let hit:Moment|null=null,best=Infinity
    const tolerance=Math.max(touch?16:6,size/metres*1.21)
    for(const m of visible) {
      center.set(m.x,.48*size,m.z).project(camera)
      axis.set(m.x+2.13*size*Math.cos(m.yaw),.48*size,m.z-2.13*size*Math.sin(m.yaw)).project(camera).sub(center)
      const px=(x-center.x)*aspect*height*.5, py=(y-center.y)*height*.5
      const ax=axis.x*aspect*height*.5,ay=axis.y*height*.5
      const f=THREE.MathUtils.clamp((px*ax+py*ay)/(ax*ax+ay*ay || 1),-1,1)
      const d=Math.hypot(px-ax*f,py-ay*f)
      if(d>tolerance)continue
      const cost=d+.12*Math.hypot(px,py)+(m.driver===active?0:2)
      if(cost<best){hit=m;best=cost}
    }
    return hit
  }
  function dispose(){
    scene.remove(layer)
    visible.length=0
    cursor.dispose()
    ribbons.dispose()
    for(const f of fleets) f.dispose()
    for(const model of models) model.dispose()
  }
  return {update,pick,dispose}
}
