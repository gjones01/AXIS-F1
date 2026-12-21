import * as THREE from 'three'
type Point = [number, number, number]
const V = (p: Point) => new THREE.Vector3(...p)

// Capture luminous diffusion panels in linear HDR once. The studio stays invisible to the camera.
export function studioRig() {
  const rig = new THREE.Scene()
  rig.background = new THREE.Color().setRGB(0.009, 0.009, 0.01)
  const panel = new THREE.PlaneGeometry(1, 1)
  const emitters: THREE.ShaderMaterial[] = []
  function softbox(position: Point, width: number, height: number, radiance: Point, roll = 0) {
    const emitter = new THREE.ShaderMaterial({
      uniforms: { radiance: { value: V(radiance) } },
      vertexShader: `varying vec2 vUv;
        void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `uniform vec3 radiance; varying vec2 vUv;
        void main(){
          vec2 edge=abs(2.*vUv-1.);
          float diffuser=1.-smoothstep(.72,1.,max(edge.x,edge.y));
          float bank=mix(.038,1.,pow(1.-vUv.y,1.62));
          gl_FragColor=vec4(radiance*diffuser*bank,1.);
        }`,
    })
    const card = new THREE.Mesh(panel, emitter)
    card.position.copy(V(position))
    card.lookAt(0, 0, 0)
    card.rotateZ(roll)
    card.scale.set(width, height, 1)
    rig.add(card)
    emitters.push(emitter)
  }
  // Broad bounce and edge lights in the PMREM. Negative space between the
  // banks is as important as the bright cards on dark lacquer.
  softbox([-1.6, 4.9, -.8], 6.6, 3.7, [3.35, 3.43, 3.56], -.34)
  softbox([.45, 2.35, -4.3], 8.5, 1.34, [10.4,10.7,11.1], -.2)
  softbox([1.1, 1.75, 4.4], 7.6, .86, [6.7, 6.6, 6.45], .12)
  softbox([-4.9, 1.35, .2], 3.3, 1.1, [2.3, 2.36, 2.43], .19)
  softbox([3.3, 3.6, .13], 3.1, .46, [12, 12.3, 12.7], -.1)
  softbox([-.7, .28, -4.3], 6.8, .14, [8, 8.1, 8.25])
  softbox([-.4, -1.9, 2.4], 5.8, 2.1, [.52,.51,.5], .12)
  softbox([.6, .45, 4.4], 6, .31, [2.8,2.9,3.1], .055)
  // Broad low reflectors pick out the diffuser, arches and tyre shoulders.
  softbox([1.7, .98, 3.6], 1.2, 2.95, [4.5,4.55,4.7], -.31)
  softbox([-.75, -.62, -2.45], 5.7, 1.2, [.91,.90,.90], .035)
  // A narrow side light edges the slicks and a low white floor bounces
  // some warm light back onto the lower suspension.
  softbox([3.85, 1.15, -2.65], .72, 2.38, [4.45,4.5,4.57], -.21)
  softbox([.15, -2.1, .5], 3.8, 2.1, [.21,.20,.18])
  return { rig, dispose() { panel.dispose(); emitters.forEach(material => material.dispose()) } }
}


// Analytic single scattering for the rear strip. Trace to the closest point
// on its axis, then integrate a Gaussian cross-section along the view ray.
// The cone bounds the work and its back faces depth-test against the car.
export function studioHaze() {
  const height = 4.4
  const geometry = new THREE.CylinderGeometry(.26,1.4,height,28,1,true)
  const strength = { value: 0 }
  const material = new THREE.ShaderMaterial({
    side:THREE.BackSide, transparent:true, depthWrite:false,
    uniforms:{strength},
    vertexShader:`
      varying vec3 localRay;
      varying vec3 eye;
      void main(){
        eye = (cameraPosition - modelMatrix[3].xyz) * mat3(modelMatrix);
        localRay = position - eye;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      uniform float strength;
      varying vec3 eye;
      varying vec3 localRay;
      void main(){
        vec3 ray = normalize(localRay);
        float s2 = max(.07,dot(ray.xz,ray.xz));
        float t = max(0.,-dot(eye.xz,ray.xz)/s2);
        vec3 samplePoint = eye + ray*t;
        float reach = clamp(.5-samplePoint.y/4.4,0.,1.);
        float radius = mix(.26,1.4,reach);
        float r2 = dot(samplePoint.xz,samplePoint.xz)/(radius*radius);
        float column = exp2(-9.*r2)*(1.-smoothstep(.52,1.,r2));
        float fade = smoothstep(.0,.3,reach)*(1.-smoothstep(.53,.99,reach));
        float scattering = strength*column*fade*inversesqrt(s2);
        gl_FragColor = vec4(.21,.22,.23,scattering);
      }`,
  })
  const beam = new THREE.Mesh(geometry,material)
  beam.renderOrder=-4
  const base = new THREE.Vector3(.68,.05,-.85)
  const axis = new THREE.Vector3(2.3,4.6,-1.25).normalize()
  beam.position.copy(base).addScaledVector(axis,height/2)
  beam.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),axis)
  return { beam, strength, dispose(){ geometry.dispose(); material.dispose() } }
}
