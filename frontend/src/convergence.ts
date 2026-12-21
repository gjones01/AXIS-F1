import * as THREE from 'three'
import { assemblyField, particleVertex, particleFragment } from './convergence-shaders'
import type { Samples, Surface } from './convergence.worker'

function finishKind(material: THREE.Material) {
  switch (material.name) {
    case 'Scrubbed slick rubber': return 1
    case 'Pearl ceramic white': return 3
    case 'Graphite alloy':
    case 'Machined titanium': return 4
    default: return 2
  }
}

function materialize(material: THREE.Material, clock: THREE.IUniform<number>) {
  const lighting = material.onBeforeCompile
  const key = material.customProgramCacheKey()
  const pearl = finishKind(material) === 3 ? 1 : 0
  material.customProgramCacheKey = () => key + '-convergence'
  material.onBeforeCompile = (shader, renderer) => {
    lighting.call(material, shader, renderer)
    shader.uniforms.uAssembly = clock
    shader.uniforms.uPearl = { value: pearl }
    // Alloy materials span both chassis and rolling assemblies. Only the
    // wheels have a lateral model offset in either version of the GLB.
    shader.vertexShader = 'varying vec4 vAssembly;\n' +
      shader.vertexShader.replace('#include <project_vertex>', `
        #include <project_vertex>
        vAssembly = vec4((modelMatrix*vec4(transformed,1.)).xyz,step(.30,abs(modelMatrix[3].z)));
      `)
    shader.fragmentShader = assemblyField + 'varying vec4 vAssembly; uniform float uPearl;\n' +
      shader.fragmentShader.replace('#include <lights_fragment_begin>', `
        float localAge = 1.;
        if (uAssembly < 2.65) {
          localAge = uAssembly - landing(vAssembly.xyz,vAssembly.w,uPearl);
          #ifdef USE_CLEARCOAT
            material.clearcoat *= smoothstep(.10,.37,localAge);
          #endif
        }
        #include <lights_fragment_begin>
      `).replace('#include <opaque_fragment>', `
        if (uAssembly < 2.65) {
          // Keep derivatives for the studio's woven finish and normal maps
          // well-defined until all lighting has been evaluated.
          if (localAge < .095) discard;
          float rim = 1.-smoothstep(.095,.22,localAge);
          outgoingLight *= mix(.34,1.,smoothstep(.095,.37,localAge));
          outgoingLight += vec3(.154,.169,.18)*rim;
        }
        #include <opaque_fragment>
      `)
  }
}

function vectors(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) {
  if (attribute instanceof THREE.BufferAttribute && attribute.array instanceof Float32Array &&
      attribute.itemSize === 3) return attribute.array
  const array = new Float32Array(attribute.count * 3)
  for (let i = 0; i < attribute.count; i++) {
    array[3*i] = attribute.getX(i)
    array[3*i+1] = attribute.getY(i)
    array[3*i+2] = attribute.getZ(i)
  }
  return array
}

function surfaces(group: THREE.Group, clock: THREE.IUniform<number>) {
  group.updateWorldMatrix(true, true)
  const finishes = new Set<THREE.Material>()
  const parts: Surface[] = []
  group.traverseVisible(mesh => {
    if (!(mesh instanceof THREE.Mesh)) return
    const g: THREE.BufferGeometry = mesh.geometry
    const indices = g.getIndex()
    const positions = g.getAttribute('position')
    const count = indices?.count ?? positions.count
    const wheel = mesh.parent?.userData.rollingRadius > 0
    const groups: Surface['groups'] = []
    function draw(material: THREE.Material, first: number, size: number) {
      const start = Math.max(first, g.drawRange.start)
      const end = Math.min(count, first+size, g.drawRange.start+g.drawRange.count)
      if (start >= end || !material.visible) return
      finishes.add(material)
      groups.push({ start, end, kind: finishKind(material) * (wheel ? -1 : 1) })
    }
    if (Array.isArray(mesh.material)) {
      for (const range of g.groups) draw(mesh.material[range.materialIndex ?? 0], range.start, range.count)
    } else draw(mesh.material, 0, count)
    parts.push({
      positions: vectors(positions), normals: vectors(g.getAttribute('normal')),
      index: indices?.array as Surface['index'], groups,
      matrix: mesh.matrixWorld.toArray(),
      normalMatrix: new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld).toArray(),
    })
  })
  for (const material of finishes) materialize(material, clock)
  return parts
}

// Only constructed for an animated first visit, before the studio precompile.
// The worker samples the GLB once. During the shot only uniforms and the
// draw count change, even when the studio adjusts its resolution budget.
export function createConvergence(group: THREE.Group, tier: string, signal: AbortSignal) {
  const count = tier === 'ultra' ? 250000 : tier === 'high' ? 140000 : tier === 'balanced' ? 62000 : 25000
  const clock = { value: 0 }
  const uniforms = {
    uAssembly: clock,
    viewportPx: { value: new THREE.Vector4() },
    densityScale: { value: 1 },
    lanes: { value: null as THREE.DataTexture | null },
    laneCount: { value: 0 },
    released: { value: Math.round(2 * Math.sqrt(count)) },
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setDrawRange(0, 0)
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader: particleVertex, fragmentShader: particleFragment,
    transparent: true, depthWrite: false,
  })
  const field = new THREE.Points(geometry, material)
  field.name = 'Convergence'
  field.frustumCulled = false
  field.onBeforeRender = renderer => { renderer.getCurrentViewport(uniforms.viewportPx.value) }

  let done = false
  let sampled = false
  let worker: Worker | undefined
  let resolveReady: () => void
  let rejectReady: (error: Error) => void
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })

  function finish() {
    if (done) return
    done = true
    clock.value = 4
    signal.removeEventListener('abort', finish)
    worker?.terminate()
    worker = undefined
    field.visible = false
    field.removeFromParent()
    material.dispose()
    geometry.dispose()
    geometry.deleteAttribute('position')
    geometry.deleteAttribute('traits')
    uniforms.lanes.value?.dispose()
    uniforms.lanes.value = null
    resolveReady()
  }

  function fail() {
    if (done) return
    rejectReady(Error('Vehicle assembly unavailable'))
    finish()
  }

  function connect(paths: THREE.CatmullRomCurve3[]) {
    if (done || paths.length < 2) return
    const texels = new Float32Array(4 * 100 * paths.length)
    paths.forEach((path, row) => {
      path.getSpacedPoints(99).forEach((p,i) => p.toArray(texels,4*(100*row+i)))
    })
    const texture = new THREE.DataTexture(texels,100,paths.length,THREE.RGBAFormat,THREE.FloatType)
    texture.needsUpdate = true
    uniforms.lanes.value?.dispose()
    uniforms.lanes.value = texture
    uniforms.laneCount.value = paths.length
  }

  function update(seconds: number, scale: number) {
    if (done || !sampled) return
    if (seconds >= 3.7) return finish()
    clock.value = seconds
    const active = Math.round(count * Math.max(.38, Math.min(1, scale*scale)))
    uniforms.densityScale.value = Math.pow(250000 / active, .28)
    geometry.setDrawRange(0, seconds >= 2.5 ? uniforms.released.value : active)
  }

  if (signal.aborted) finish()
  else {
    signal.addEventListener('abort', finish, { once: true })
    try {
      worker = new Worker(new URL('./convergence.worker.ts', import.meta.url), { type: 'module' })
      worker.onerror = worker.onmessageerror = fail
      worker.onmessage = ({ data }: MessageEvent<Samples>) => {
        if (done) return
        geometry.setAttribute('position', new THREE.BufferAttribute(data.targets,3))
        geometry.setAttribute('traits', new THREE.BufferAttribute(data.traits,4,true))
        worker?.terminate()
        worker = undefined
        sampled = true
        update(0,1)
        resolveReady()
      }
      worker.postMessage({ parts: surfaces(group, clock), count })
    } catch {
      fail()
    }
  }
  return { field, count, ready, connect, update, finish, dispose: finish }
}
