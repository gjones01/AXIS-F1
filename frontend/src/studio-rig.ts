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
          float bank=mix(.06,1.,pow(1.-vUv.y,1.45));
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
  softbox([-1.6, 4.9, -.8], 6.6, 3.7, [3.8, 3.9, 4.05], -.34)
  softbox([.45, 2.35, -4.3], 8.5, 1.34, [10.4,10.7,11.1], -.2)
  softbox([1.1, 1.75, 4.4], 7.6, .86, [6.7, 6.6, 6.45], .12)
  softbox([-4.9, 1.35, .2], 3.3, 1.1, [2.3, 2.36, 2.43], .19)
  softbox([3.3, 3.6, .13], 3.1, .46, [12, 12.3, 12.7], -.1)
  softbox([-.7, .28, -4.3], 6.8, .14, [8, 8.1, 8.25])
  softbox([-.4, -1.9, 2.4], 5.8, 2.1, [.52,.51,.5], .12)
  softbox([.6, .45, 4.4], 6, .31, [2.8,2.9,3.1], .055)
  return { rig, dispose() { panel.dispose(); emitters.forEach(material => material.dispose()) } }
}
