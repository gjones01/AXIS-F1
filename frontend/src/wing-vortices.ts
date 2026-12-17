import * as THREE from 'three'
import { eventIndex, type DrsEvent } from './drs'
import { markerIndex, motionIndex, type LapMap } from './lap-map'

// Two narrow view-facing strips per car. A fixed buffer is reconstructed
// from lap time on each draw, so seeking never needs a particle reset.
export function wingVortices(map:LapMap, role:number, compact:boolean) {
  const n=compact ? 9 : 18
  const vertices=(n+1)*4
  const positions=new THREE.BufferAttribute(new Float32Array(vertices*3),3).setUsage(THREE.DynamicDrawUsage)
  const stream=new THREE.BufferAttribute(new Float32Array(vertices*4),4).setUsage(THREE.DynamicDrawUsage)
  const indices:number[]=[]
  for(let i=0;i<n;i++) for(let side=0;side<2;side++){
    const a=i*4+side*2
    indices.push(a,a+1,a+4,a+1,a+5,a+4)
  }
  const geometry=new THREE.BufferGeometry()
  geometry.setAttribute('position',positions)
  geometry.setAttribute('stream',stream)
  geometry.setIndex(indices)
  const strength={value:0}
  const material=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true,
    uniforms:{strength},
    vertexShader:`
      attribute vec4 stream;
      varying vec3 v;
      void main() {
        float across=stream.x, side=stream.y, age=stream.z, phase=stream.w;
        float swirl=phase+age*13.;
        vec4 p=viewMatrix*vec4(position,1.);
        // Counter-rotating tips. Curl grows as the filaments diffuse.
        p.xy+=age*vec2(.235*side*sin(swirl),.19*cos(swirl)+.22);
        p.y+=.071*age*sin(2.7*swirl);
        gl_Position=projectionMatrix*p;
        v=vec3(across,age,swirl);
      }`,
    fragmentShader:`
      varying vec3 v;
      uniform float strength;
      void main() {
        float core=exp(-v.x*v.x*7.8);
        float veil=(1.-smoothstep(.15,1.,abs(v.x)))*.25;
        float diffuse=1.-smoothstep(.025,1.,v.y);
        float strands=.89+.11*sin(v.z*2.3+v.x*2.7);
        gl_FragColor=vec4(.76,.85,.93,(core+veil)*strength*diffuse*strands);
        #include <colorspace_fragment>
      }`
  })
  const mesh=new THREE.Mesh(geometry,material)
  mesh.name='DRS wingtip vapor'
  mesh.frustumCulled=false
  mesh.visible=false
  const sample=map.playback[role]
  const data=map.telemetry[role]
  const times=data.elapsed_s
  const history={x:0,z:0,yaw:0,steer:0,distance:0}
  const life=.165
  function update(t:number,index:number,events:DrsEvent[],camera:THREE.Camera,fade:number) {
    mesh.visible=false
    if(fade<=0 || !events.length) return
    const e=eventIndex(events,t)
    if(e<0 || events[e][1]===null) return
    const open=events[e][1]===1
    if(!open && events[e-1]?.[1]!==1) return
    const young=open ? 0 : t-events[e][0]
    const old=Math.min(life,t-events[open ? e : e-1][0],t-times[0])
    if(old-young<.0005) return
    const speed=data.speed_kmh[Math.round(index)]
    strength.value=fade*(.26+.34*THREE.MathUtils.smoothstep(speed,120,330))
    const view=camera.matrixWorldInverse.elements
    for(let i=0;i<=n;i++){
      const age=young+(old-young)*(i/n)
      const f=age/life
      const k=age===0 ? index : motionIndex(times,markerIndex(times,t-age,0,times.length-1))
      const p=sample(k,history)
      if(!p){
        if(i<2) return
        geometry.setDrawRange(0,(i-1)*12)
        break
      }
      const c=Math.cos(p.yaw), s=Math.sin(p.yaw)
      const x=(p.x-90)*map.metresPerUnit-2.73*c
      const z=(p.z-55)*map.metresPerUnit+2.73*s
      // Project the measured tangent to derive the ribbon's width vector.
      const dx=view[0]*c-view[8]*s, dy=view[1]*c-view[9]*s
      const r=(.133+.255*f)/Math.max(.05,Math.hypot(dx,dy))
      const wx=-r*dy, wy=r*dx
      for(let j=0;j<4;j++){
        const side=j<2 ? -1 : 1, edge=j%2 ? 1 : -1
        const span=side*(.54+.2*f)
        const a=4*i+j
        positions.setXYZ(a,x+span*s+edge*(wx*view[0]+wy*view[1]),
          1.05+edge*(wx*view[4]+wy*view[5]),z+span*c+edge*(wx*view[8]+wy*view[9]))
        stream.setXYZW(a,edge,side,f,(t-age)*-11+side*.57)
      }
      if(i===n) geometry.setDrawRange(0,n*12)
    }
    positions.needsUpdate=stream.needsUpdate=true
    mesh.visible=true
  }
  return {mesh,update,dispose(){geometry.dispose();material.dispose()}}
}
