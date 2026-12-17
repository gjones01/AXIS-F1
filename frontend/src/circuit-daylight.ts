import * as THREE from 'three'

// A small procedural HDR panorama. The upper hemisphere is cool skylight,
// with a warmer bank of clouds near the key and dark ground bounce below.
// Pre-filter it once, then sample the roughness mip on the miniature cars.
export function daylightProbe(renderer:THREE.WebGLRenderer) {
  const width=256,height=128
  const pixels=new Uint16Array(width*height*4)
  const sun=new THREE.Vector3(-16,19,-10).normalize()
  const half=THREE.DataUtils.toHalfFloat
  for(let y=0;y<height;y++) {
    const lat=((y+.5)/height-.5)*Math.PI
    const up=Math.sin(lat), radius=Math.cos(lat)
    for(let x=0;x<width;x++){
      const lon=((x+.5)/width-.5)*Math.PI*2
      const d=up*sun.y+radius*(sun.x*Math.cos(lon)+sun.z*Math.sin(lon))
      const rim=Math.exp(-Math.abs(up-.12)*10)
      const bank=Math.pow(Math.max(0,d),34)*2.6+Math.pow(Math.max(0,d),520)*32
      const sky=THREE.MathUtils.smoothstep(up,.01,.1)
      const haze=rim*(1.05+.7*Math.sin(lon*6))
      const i=(y*width+x)*4
      pixels[i]=half(.095+.44*sky+haze+bank)
      pixels[i+1]=half(.105+.61*sky+haze+bank*.965)
      pixels[i+2]=half(.125+.9*sky+haze+bank*.89)
      pixels[i+3]=half(1)
    }
  }
  const hdr=new THREE.DataTexture(pixels,width,height,THREE.RGBAFormat,THREE.HalfFloatType)
  hdr.mapping=THREE.EquirectangularReflectionMapping
  hdr.magFilter=hdr.minFilter=THREE.LinearFilter
  hdr.needsUpdate=true
  const pmrem=new THREE.PMREMGenerator(renderer)
  try {
    return pmrem.fromEquirectangular(hdr)
  } finally {
    pmrem.dispose()
    hdr.dispose()
  }
}

// One patch follows the view in integer tiles. Each instance retains a
// stable world-space root and wind phase. The road occludes blades below it.
export function turfBlades() {
  const geo=new THREE.InstancedBufferGeometry()
  const positions:number[]=[]
  for(let i=0;i<3;i++) {
    const x=(i-1)*.032
    positions.push(x-.026,0,0,x+.026,0,0,x*2,.066+i*.012,.021)
  }
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3))
  const count=20000
  const seeds=new Float32Array(count*4)
  let seed=187
  for(let i=0;i<seeds.length;i++) seeds[i]=(seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296
  geo.setAttribute('blade',new THREE.InstancedBufferAttribute(seeds,4))
  geo.instanceCount=count
  const uniforms={anchor:{value:new THREE.Vector2()},seconds:{value:0},strength:{value:0}}
  const material=new THREE.ShaderMaterial({
    uniforms,side:THREE.DoubleSide,depthWrite:false,transparent:true,forceSinglePass:true,
    stencilWrite:true,stencilRef:1,stencilFunc:THREE.NotEqualStencilFunc,
    vertexShader:`
      attribute vec4 blade;
      uniform vec2 anchor;
      uniform float seconds, strength;
      varying float shade, alpha;
      void main(){
        vec2 root=(blade.xy+floor(anchor/64.-blade.xy+.5))*64.;
        float tip=position.y/.09;
        float wind=sin(seconds*1.7+dot(root,vec2(.58,.7)));
        float angle=6.283*blade.z;
        vec2 dir=vec2(cos(angle),sin(angle));
        vec2 p=root+dir*position.x+vec2(.02*wind,.017)*tip;
        float h=position.y*(.64+.54*blade.w);
        shade=.28+.7*blade.z+.56*tip;
        alpha=strength*(1.-smoothstep(24.,31.,length(anchor-root)))*(.22+.47*blade.w);
        gl_Position=projectionMatrix*viewMatrix*vec4(p.x,h-.12,p.y,1.);
      }`,
    fragmentShader:`
      varying float shade,alpha;
      void main(){
        gl_FragColor=vec4(vec3(.087,.151,.032)*shade,alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })
  const mesh=new THREE.Mesh(geo,material)
  mesh.frustumCulled=false
  return {mesh,update(aim:THREE.Vector3,span:number,seconds:number,scale:number) {
    mesh.visible=span<33 && scale>.68
    if(!mesh.visible) return
    uniforms.strength.value=1-THREE.MathUtils.smoothstep(span,19,33)
    uniforms.seconds.value=seconds
    uniforms.anchor.value.set(aim.x,aim.z)
  },dispose(){geo.dispose();material.dispose()}}
}
