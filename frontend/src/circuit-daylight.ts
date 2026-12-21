import * as THREE from 'three'

// A small procedural HDR panorama. The upper hemisphere is cool skylight,
// with a warmer bank of clouds near the key and dark ground bounce below.
// Pre-filter it once, then sample the roughness mip on the miniature cars.
export function daylightProbe(renderer:THREE.WebGLRenderer, tier='high') {
  const width=tier==='ultra' ? 512 : 256, height=width/2
  const pixels=new Uint16Array(width*height*4)
  const sun=new THREE.Vector3(-16,19,-10).normalize()
  const half=THREE.DataUtils.toHalfFloat
  for(let y=0;y<height;y++) {
    const lat=((y+.5)/height-.5)*Math.PI
    const up=Math.sin(lat), radius=Math.cos(lat)
    for(let x=0;x<width;x++){
      const lon=((x+.5)/width-.5)*Math.PI*2
      const d=up*sun.y+radius*(sun.x*Math.cos(lon)+sun.z*Math.sin(lon))
      // The direct source is rendered separately. Its warm circumsolar
      // halo, sky gradient and the bright horizon feed the specular mip chain.
      const p=Math.max(0,d)
      const lobe=Math.pow(p,22)*2.3+Math.pow(p,480)*24
      const sky=THREE.MathUtils.smoothstep(up,-.02,.045)
      const skyline=.045+.035*Math.sin(7*lon)+.013*Math.cos(19*lon)
      const occlusion=1-THREE.MathUtils.smoothstep(up,skyline-.012,skyline+.014)
      const haze=Math.exp(-Math.abs(up-.12)*6.4)*(1-occlusion*.75)
      const cloud=THREE.MathUtils.smoothstep(.54*Math.sin(6*lon+up*8)+.25*Math.sin(15*lon-up*12)
        +.17*Math.sin(34*lon+up*21),.22,.71)*radius*sky*.49
      const bank=(lobe+cloud+haze)*(1-.47*occlusion)
      const ground=.085+.103*(1-Math.abs(up))
      const i=(y*width+x)*4
      pixels[i]=half(ground+.265*sky+bank*1.05)
      pixels[i+1]=half(ground+.43*sky+bank*.994)
      pixels[i+2]=half(ground+.79*sky+bank*.918)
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

// Broad, world-locked changes in sunlight. Clouds screen direct light only,
// leaving cool skylight, ambient occlusion and brake emission intact.
export function cloudLight(scene:THREE.Scene, cameraDistance:number) {
  const veil={value:0}
  const installed=new Set<THREE.MeshStandardMaterial>()
  scene.traverse(object=>{
    const mat=(object as THREE.Mesh).material
    if(!(mat instanceof THREE.MeshStandardMaterial) || installed.has(mat)) return
    installed.add(mat)
    const compile=mat.onBeforeCompile, key=mat.customProgramCacheKey()
    mat.customProgramCacheKey=()=>key+'-sky'
    mat.onBeforeCompile=(shader,renderer)=>{
      compile.call(mat,shader,renderer)
      shader.uniforms.skyVeil=veil
      shader.fragmentShader='uniform float skyVeil;\n'+shader.fragmentShader
        .replace('#include <lights_fragment_end>',`
          #include <lights_fragment_end>
          vec2 site=(cameraPosition-vViewPosition*mat3(viewMatrix)).xz;
          float bank=sin(dot(site,vec2(.074,.109))) + .61*sin(dot(site,vec2(.202,-.063)))
                     + .16*sin(dot(site,vec2(.265,.345)));
          float sunFraction=mix(1.,mix(.64,1.07,smoothstep(-1.28,.58,bank)),skyVeil);
          reflectedLight.directDiffuse*=sunFraction;
          reflectedLight.directSpecular*=sunFraction;
          #ifdef USE_CLEARCOAT
            clearcoatSpecularDirect*=sunFraction;
          #endif
        `)
        .replace('#include <opaque_fragment>',`
          // An orthographic view has a long, fixed standoff. Use relative
          // view depth across the local patch, never the full camera range.
          float air=skyVeil*smoothstep(0.,16.,vViewPosition.z-${cameraDistance.toFixed(1)})*.035;
          outgoingLight=mix(outgoingLight,vec3(.31,.386,.48),air);
          #include <opaque_fragment>
        `)
    }
  })
  return veil
}

// One patch follows the view in integer tiles. Each instance retains a
// stable world-space root and wind phase. The road occludes blades below it.
export function turfBlades(tier='high') {
  const geo=new THREE.InstancedBufferGeometry()
  const positions:number[]=[]
  for(let i=0;i<3;i++) {
    const x=(i-1)*.032
    positions.push(x-.03,0,0,x+.03,0,0,x*2.3,.085+i*.017,.021)
  }
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3))
  const count=tier==='ultra' ? 36000 : tier==='high' ? 21000 : tier==='balanced' ? 8500 : 0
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
      varying vec3 leaf;
      void main(){
        vec2 root=(blade.xy+floor(anchor/64.-blade.xy+.5))*64.;
        float tip=position.y/.119;
        float gust=sin(seconds*1.15+dot(root,vec2(.41,.73)));
        float wind=.68*gust+.32*sin(seconds*2.1+dot(root,vec2(1.57,-1.21)));
        float angle=6.283*blade.z;
        vec2 dir=vec2(cos(angle),sin(angle));
        vec2 lean=vec2(.039*wind,.028)+.053*dir*(blade.w-.5);
        vec2 p=root+dir*position.x+lean*tip;
        float h=position.y*(.79+.51*blade.w);
        // Shadowed roots, warmer light through the tips, and a cool sky
        // contribution on the side away from the key.
        float light=abs(dot(dir,vec2(-.53,.848)));
        leaf=mix(vec3(.017,.037,.009),vec3(.099,.153,.028),blade.w);
        shade=(.33+.52*light+.85*tip)*(.9+.12*gust);
        alpha=strength*(1.-smoothstep(24.,31.,length(anchor-root)))*(.4+.46*blade.w);
        gl_Position=projectionMatrix*viewMatrix*vec4(p.x,h-.12,p.y,1.);
      }`,
    fragmentShader:`
      varying float shade,alpha;
      varying vec3 leaf;
      void main(){
        gl_FragColor=vec4(leaf*shade,alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })
  const mesh=new THREE.Mesh(geo,material)
  mesh.frustumCulled=false
  return {mesh,update(aim:THREE.Vector3,span:number,seconds:number,scale:number) {
    mesh.visible=count>0 && span<33 && scale>.68
    if(!mesh.visible) return
    uniforms.strength.value=(1-THREE.MathUtils.smoothstep(span,19,33))*THREE.MathUtils.smoothstep(scale,.63,.96)
    uniforms.seconds.value=seconds
    uniforms.anchor.value.set(aim.x,aim.z)
  },dispose(){geo.dispose();material.dispose()}}
}
