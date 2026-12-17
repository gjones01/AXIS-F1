import * as THREE from 'three'

// A quarter-size highlight buffer keeps the glow local to the vehicle's HDR softbox reflections.
export function createStudioBloom(renderer: THREE.WebGLRenderer, silhouette: THREE.Texture, samples: number) {
  const beauty = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples })
  const highlights = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false })
  const glowStrength = { value: 0 }
  const shutter = new THREE.Vector2()
  const pixel = new THREE.Vector2()
  const span = new THREE.Vector4()
  const gradient = new THREE.Vector2()
  const taps = samples > 1 ? 18 : 10
  const vertexShader = `varying vec2 uvScreen;
    void main(){ uvScreen=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }`
  const extract = new THREE.ShaderMaterial({
    uniforms: { source: { value: beauty.texture }, pixel: { value: pixel } },
    depthTest: false, depthWrite: false, toneMapped: false, vertexShader,
    fragmentShader: `varying vec2 uvScreen; uniform sampler2D source; uniform vec2 pixel;
      vec3 bright(vec2 offset) {
        vec3 rgb = texture2D(source, uvScreen + offset * pixel).rgb;
        float light = dot(rgb,vec3(.2126,.7152,.0722));
        return rgb * smoothstep(1.35,2.7,light) * min(1.,6./max(light,.001));
      }
      void main(){gl_FragColor=vec4(.25*(bright(vec2(-1.,-1.))+bright(vec2(1.))
        +bright(vec2(-1.,1.))+bright(vec2(1.,-1.))),1.);}`,
  })
  const composite = new THREE.ShaderMaterial({
    uniforms: { glowStrength, source: { value: beauty.texture }, highlights: { value: highlights.texture }, silhouette: { value: silhouette }, shutter: { value: shutter },
      span: { value: span }, gradient: { value: gradient }, pixel: { value: pixel } },
    depthTest: false, depthWrite: false, vertexShader,
    fragmentShader: `varying vec2 uvScreen; uniform sampler2D source, highlights, silhouette; uniform vec2 pixel, shutter, gradient; uniform vec4 span; uniform float glowStrength;
      void main() {
        vec4 base=texture2D(source,uvScreen);
        if(dot(shutter,shutter)>0.) {
          vec4 exposure=vec4(0.);
          float coverage=0.;
          // Estimate rigid-body screen velocity between the projected axles.
          // Keep a fixed per-pixel sampling phase, so spokes and wishbones
          // blur continuously instead of leaving regularly spaced copies.
          float phase=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
          vec2 velocity=shutter+gradient*clamp(dot(uvScreen-span.xy,span.zw),-.66,.66);
          for(int i=0;i<${taps};i++){
            float age=(float(i)+phase)/float(${taps});
            vec2 uv=uvScreen+velocity*age;
            float weight=(1.-smoothstep(.08,1.,age))*texture2D(silhouette,uv).r;
            exposure+=texture2D(source,uv)*weight;
            coverage+=weight;
          }
          float blend=1.24/float(${taps});
          base+=blend*(exposure-base*coverage);
        }
        vec3 glow=vec3(0.);
        if (glowStrength > 0.) for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++){
          float weight=float((2-abs(x))*(2-abs(y)));
          glow+=texture2D(highlights,uvScreen+vec2(float(x),float(y))*pixel*4.5).rgb*weight;
        }
        glow*=glowStrength/16.;
        float alpha=base.a+(1.-base.a)*clamp(max(max(glow.r,glow.g),glow.b),0.,1.);
        vec2 screen=uvScreen*2.-1.;
        float edge=1.-.075*smoothstep(.32,1.45,dot(screen,screen));
        gl_FragColor=vec4((base.rgb+glow)*edge/max(alpha,.0001),alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        // Fine, stationary dither stays below one display level on the lit surfaces.
        float grain=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
        gl_FragColor.rgb=(gl_FragColor.rgb+grain*.003)*alpha;
      }`,
  })
  const triangle = new THREE.BufferGeometry()
  triangle.setAttribute('position', new THREE.Float32BufferAttribute([-1,-1,0, 3,-1,0, -1,3,0],3))
  const pass = new THREE.Mesh(triangle, extract)
  pass.frustumCulled = false
  const camera = new THREE.Camera()
  return {
    // Projected endpoints are NDC. Convert the chord to UV and normalise
    // by squared length so a half-chord produces a weight of one half.
    shutterProfile(front:THREE.Vector3, tail:THREE.Vector3, previous:THREE.Vector2, scale:number) {
      const x=(tail.x-front.x)*.5, y=(tail.y-front.y)*.5
      const len2=Math.max(.01,x*x+y*y)
      span.set(.5+.25*(tail.x+front.x),.5+.25*(tail.y+front.y),x/len2,y/len2)
      gradient.set(x-previous.x,y-previous.y).multiplyScalar(2*scale).clampLength(0,.04)
      previous.set(x,y)
    },
    compile(scene: THREE.Scene, lens: THREE.Camera) {
      // Match the color space and tone mapping of each real draw.
      renderer.setRenderTarget(beauty)
      renderer.compile(scene, lens)
      pass.material = extract
      renderer.compile(pass, camera)
      renderer.setRenderTarget(null)
      pass.material = composite
      renderer.compile(pass, camera)
    },
    resize(width: number, height: number) {
      beauty.setSize(width, height)
      highlights.setSize(Math.max(1,Math.ceil(width/4)), Math.max(1,Math.ceil(height/4)))
      pixel.set(1/width,1/height)
    },
    render(scene: THREE.Scene, lens: THREE.Camera, velocity: THREE.Vector2, glow: boolean) {
      renderer.setRenderTarget(beauty)
      renderer.render(scene, lens)
      shutter.copy(velocity)
      gradient.clampLength(0, .9 * velocity.length())
      glowStrength.value = glow ? .021 : 0
      if (glow) {
        renderer.setRenderTarget(highlights)
        pass.material = extract
        renderer.render(pass, camera)
      }
      renderer.setRenderTarget(null)
      pass.material = composite
      renderer.render(pass, camera)
    },
    dispose() {
      beauty.dispose()
      highlights.dispose()
      triangle.dispose()
      extract.dispose()
      composite.dispose()
    },
  }
}
