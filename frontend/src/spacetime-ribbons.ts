import * as THREE from 'three'
import type { Moment, Spacetime } from './spacetime'

const slow=new THREE.Color(0x739fdf), mid=new THREE.Color(0x83f6e1), fast=new THREE.Color(0xffda77)
const braking=new THREE.Color(0xff7566), open=new THREE.Color(0x67f0a9), even=new THREE.Color(0xededec)
const idle=new THREE.Color(0x8798ab), missing=new THREE.Color(0x737679)

// Separate endpoints per segment let an off-grid DRS/brake change stay a
// hard boundary without a join or a colour gradient into the previous flag.
function trajectory(path:Moment[],mode:Spacetime['mode'],keys:THREE.Color[],range:number) {
  const p:number[]=[], stations:number[]=[], colors:number[]=[], indices:number[]=[]
  const color=new THREE.Color()
  for(let j=1;j<path.length;j++) {
    const a=path[j-1],b=path[j]
    if(a.run!==b.run)continue
    const i=p.length/3
    for(const m of [a,b]){
      let strength=1
      color.copy(keys[m.driver])
      if(mode==='speed'){
        if(a.speed===null || b.speed===null){color.copy(missing);strength=.37}
        else {
          const v=THREE.MathUtils.clamp((m.speed!-50)/150,0,2)
          if(v<1) color.lerpColors(slow,mid,v)
          else color.lerpColors(mid,fast,v-1)
        }
      } else if(mode==='brake' || mode==='drs') {
        const flag=a[mode]
        color.copy(flag===null ? missing : !flag ? idle : mode==='brake' ? braking : open)
        if(!flag) strength=flag===null?.22:.49
      } else if(mode==='delta'){
        if(a.delta===null || b.delta===null){color.copy(missing);strength=.37}
        else color.lerpColors(even,keys[Number(m.delta!>0)],Math.abs(m.delta!)/range)
      }
      const nx=Math.sin(m.yaw),nz=Math.cos(m.yaw)
      for(const sign of [-1,1]){
        p.push(m.x,.058,m.z)
        stations.push(nx*sign,nz*sign,sign,m.time)
        colors.push(color.r,color.g,color.b,strength)
      }
    }
    indices.push(i,i+1,i+2,i+1,i+3,i+2)
  }
  const g=new THREE.BufferGeometry()
  g.setAttribute('position',new THREE.Float32BufferAttribute(p,3))
  g.setAttribute('station',new THREE.Float32BufferAttribute(stations,4))
  g.setAttribute('ink',new THREE.Float32BufferAttribute(colors,4))
  g.setIndex(indices)
  return g
}

function stream(path:Moment[],compact:boolean) {
  const p:number[]=[], flow:number[]=[]
  for(let i=0;i<path.length;i+=compact ? 3 : 1) {
    const m=path[i]
    p.push(m.x,.12,m.z)
    flow.push(Math.cos(m.yaw),-Math.sin(m.yaw),m.time,(i*.618033989)%1)
  }
  const g=new THREE.BufferGeometry()
  g.setAttribute('position',new THREE.Float32BufferAttribute(p,3))
  g.setAttribute('flow',new THREE.Float32BufferAttribute(flow,4))
  return g
}

export function createRibbons(layer:THREE.Group,keys:THREE.Color[],wave:string,compact:boolean) {
  const trails=keys.map(key=>{
    const uniforms={
      phase:{value:0},anchor:{value:0},extent:{value:1},lensTime:{value:-1},
      metres:{value:1},emphasis:{value:0},ghostMode:{value:1},key:{value:key},
    }
    const surface=new THREE.ShaderMaterial({
      uniforms,transparent:true,depthWrite:false,side:THREE.DoubleSide,toneMapped:false,
      vertexShader:wave+`
        attribute vec4 station,ink;
        varying vec4 pigment;
        varying vec2 across;
        void main(){
          vec3 p=position;
          float radius=max(.68,metres*2.9)*mix(1.69,1.,emphasis)*mix(1.,.55,ghostMode);
          p.xz+=radius*station.xy;
          pigment=ink;
          across=station.zw;
          gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
        }
      `,
      fragmentShader:wave+`
        varying vec4 pigment;
        varying vec2 across;
        void main(){
          float d=abs(across.x), t=across.y;
          float a=arrival(t);
          float leading=4.*a*(1.-a);
          float core=1.-smoothstep(.34,.66,d);
          float halo=1.-smoothstep(.41,1.,d);
          float intensity=(core*.78+halo*.22)*pigment.a*lens(t);
          intensity*=mix(.64,.95,emphasis)*mix(1.,.30,ghostMode);
          vec3 color=mix(pigment.rgb,vec3(1.),leading*.68);
          gl_FragColor=vec4(color,a*min(1.,intensity+leading*halo*.69));
          #include <colorspace_fragment>
        }
      `,
    })
    surface.forceSinglePass=true
    const ribbon=new THREE.Mesh(new THREE.BufferGeometry(),surface)
    const dust=new THREE.ShaderMaterial({
      uniforms,transparent:true,depthWrite:false,toneMapped:false,
      vertexShader:wave+`
        attribute vec4 flow;
        varying float shine;
        void main(){
          float a=arrival(flow.z);
          float u=flow.w;
          float angle=6.28318*u+3.*a;
          float r=(1.-a)*(.6+u)*max(5.,metres*12.);
          vec3 p=position;
          p.xz+=r*(vec2(-flow.y,flow.x)*sin(angle)-flow.xy*sign(flow.z-anchor));
          p.y+=r*(1.+.78*cos(angle));
          shine=4.*a*(1.-a)*(.38+.62*u);
          gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
          gl_PointSize=1.5+2.9*shine;
        }
      `,
      fragmentShader:wave+`
        varying float shine;
        void main(){
          float falloff=1.-smoothstep(.05,.5,length(gl_PointCoord-.5));
          gl_FragColor=vec4(mix(key,vec3(1.),.58*shine),shine*falloff);
          #include <colorspace_fragment>
        }
      `,
    })
    const points=new THREE.Points(new THREE.BufferGeometry(),dust)
    points.renderOrder=18
    layer.add(ribbon,points)
    return {ribbon,points,uniforms}
  })
  let paths:Moment[][]|undefined,mode:Spacetime['mode']|undefined
  let range=.05
  function update(state:Spacetime,phase:number,anchor:number,extent:number,metres:number,lensTimes:number[]){
    if(paths!==state.paths) {
      range=.05
      for(const path of state.paths) for(const m of path) range=Math.max(range,Math.abs(m.delta ?? 0))
    }
    for(const [i,{ribbon,points,uniforms:u}] of trails.entries()) {
      if(paths!==state.paths || mode!==state.mode){
        ribbon.geometry.dispose()
        ribbon.geometry=trajectory(state.paths[i],state.mode,keys,range)
      }
      if(paths!==state.paths){
        points.geometry.dispose()
        points.geometry=stream(state.paths[i],compact)
      }
      const primary=i===state.driver
      ribbon.visible=primary || state.mode==='ghosts' || state.mode==='paths'
      ribbon.renderOrder=primary?11:10
      points.visible=phase<1
      u.lensTime.value=lensTimes[i]
      u.phase.value=phase;u.anchor.value=anchor;u.extent.value=extent
      u.metres.value=metres;u.emphasis.value=Number(primary);u.ghostMode.value=Number(state.mode==='ghosts')
    }
    paths=state.paths
    mode=state.mode
  }
  function dispose() {
    for(const {ribbon,points} of trails){
      ribbon.geometry.dispose(); ribbon.material.dispose()
      points.geometry.dispose(); points.material.dispose()
    }
  }
  return {update,dispose}
}
