import * as THREE from 'three'
import { createStudioNodes } from './studio-nodes'
import { createAirflow } from './airflow'
import { createRollingRoad } from './road'
import { createStudioBloom } from './studio-bloom'

import { graphicsLab } from './graphics-lab'
import { studioQuality, frameBudget } from './studio-quality'
import { studioRig, studioHaze } from './studio-rig'

interface Vehicle {
  group: THREE.Group
  sweep: THREE.Vector2
  materials: THREE.Material[]
  textures: THREE.Texture[]
  advanceWheels: (distance: number, speed: number) => void
}

function disposeVehicle(car: Vehicle) {
  car.group.traverse(item => {
    if (item instanceof THREE.InstancedMesh) item.dispose()
    if (item instanceof THREE.Mesh) item.geometry.dispose()
  })
  car.materials.forEach(material => material.dispose())
  car.textures.forEach(texture => texture.dispose())
}

/** Mount into a sized container. The caller controls the poster and its accessible label. */
export function mountSculpture(
  host: HTMLElement,
  onReady: () => void,
  onIntro?: (time:number) => void,
  onUnavailable?: () => void,
): () => void {
  const surface = document.createElement('canvas')
  const gl = surface.getContext('webgl2', { alpha: true, antialias: false, powerPreference: 'default' })
  if (!gl) throw new Error('WebGL 2 unavailable')
  const context = gl
  const smallTouch = matchMedia('(pointer: coarse) and (max-width: 900px)').matches
  const quality = studioQuality(context, smallTouch)
  const controller = new AbortController()
  let studio: (() => void) | undefined
  let car: Vehicle | undefined
  type Factory = typeof import('./convergence').createConvergence
  function build(create?:Factory) {
    if (!car || controller.signal.aborted) return
    const renderer = new THREE.WebGLRenderer({ canvas: surface, context, alpha: true })
    try {
      const shouldAssemble = onIntro && host.closest('.is-revealing') && !matchMedia('(prefers-reduced-motion: reduce)').matches
      const assembly = shouldAssemble ? create?.(car.group, quality.tier, controller.signal) : undefined
      if (shouldAssemble && !assembly) window.dispatchEvent(new Event('studio-unavailable'))
      studio = createStudio(host, renderer, car, onReady, quality, smallTouch, assembly, onIntro)
      car = undefined // The mounted studio now owns the GPU resources.
    } catch (error) {
      renderer.dispose()
      throw error
    }
  }
  function failed() {
    if (controller.signal.aborted) return
    if (car) disposeVehicle(car)
    car = undefined
    context.getExtension('WEBGL_lose_context')?.loseContext()
    surface.remove()
    onUnavailable?.()
  }
  const convergence = onIntro && !quality.software && quality.enabled('convergence')
    ? import('./convergence').then(module => module.createConvergence).catch(() => undefined)
    : undefined
  // Keep the authored, smaller LOD on mobile and constrained GPUs.
  const vehicle = import('./vehicle').then(module => module.loadVehicle(controller.signal, quality.compact, quality.enabled('banks')))
  Promise.all([vehicle, convergence]).then(([result, create]) => {
    if (controller.signal.aborted) {
      disposeVehicle(result)
      return
    }
    car = result
    build(create)
  }).catch(failed)
  return () => {
    controller.abort()
    if (studio) studio()
    else {
      if (car) disposeVehicle(car)
      context.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }
}

function createStudio(
  host: HTMLElement,
  renderer: THREE.WebGLRenderer,
  car: Vehicle,
  onReady: () => void,
  quality: ReturnType<typeof studioQuality>,
  smallTouch: boolean,
  assembly?: ReturnType<typeof import('./convergence').createConvergence>,
  onIntro?: (time:number) => void,
) {
  const budget = frameBudget()
  const { shadowSize, compact, mirrorWidth, enabled } = quality
  const ultra = quality.tier === 'ultra'
  const temporal = ultra && enabled('history')
  const probes = !compact && enabled('bounce') ? (ultra ? 8 : 5) : 0
  const focus = !compact && enabled('focus')
  renderer.setClearColor(0, 0)
  renderer.transmissionResolutionScale = 0.5
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMappingExposure = 0.86
  const canvas = renderer.domElement
  canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:pan-y;'
  canvas.setAttribute('aria-hidden', 'true')
  host.appendChild(canvas)
  const scene = new THREE.Scene()
  car.group.traverse(part => { if (part instanceof THREE.Mesh) part.layers.enable(2) })
  scene.add(car.group)
  function environment() {
    const cards = studioRig()
    const pmrem = new THREE.PMREMGenerator(renderer)
    const target = pmrem.fromScene(cards.rig, 0, 0.1, 24, { size: compact ? 128 : 256 })
    pmrem.dispose()
    cards.dispose()
    return target
  }
  const env = quality.half ? environment() : undefined
  scene.environment = env?.texture ?? null
  scene.environmentIntensity = 0.78
  scene.add(new THREE.HemisphereLight(0xf0f0ed, 0x141414, env ? .13 : .54))
  // The front softbox grazes the nose and cockpit. Its feathered edge falls across the tail.
  const key = new THREE.SpotLight(0xf7f8ff, 89, 14, 0.61, 0.86, 2)
  key.name = 'Front softbox'
  key.position.set(-2.6, 3.7, 2.4)
  key.target.position.set(-0.57, 0.25, 0)
  scene.add(key, key.target)
  const rim = new THREE.DirectionalLight(0xf2f5ff, 1.04)
  rim.name = 'Rear strip light'
  // The static back strip casts a cached depth map. Rotating slicks retain their silhouette.
  rim.position.set(1.6, 4.8, -3.4)
  renderer.shadowMap.enabled = shadowSize > 0
  renderer.shadowMap.type = compact ? THREE.PCFSoftShadowMap : THREE.VSMShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = shadowSize > 0
  rim.castShadow = shadowSize > 0
  rim.shadow.mapSize.set(shadowSize, shadowSize)
  Object.assign(rim.shadow.camera, { left: -3.8, right: 3.8, top: 3.4, bottom: -3.4, near: 0.2, far: 12 })
  rim.shadow.camera.updateProjectionMatrix()
  rim.shadow.radius = 4.2
  rim.shadow.blurSamples = 7
  rim.shadow.intensity = .72
  rim.shadow.normalBias = 0.004
  rim.shadow.bias = -0.00015
  car.group.traverse(part => {
    if (part instanceof THREE.Mesh) part.castShadow = part.receiveShadow = shadowSize > 0
  })
  scene.add(rim, rim.target)
  const front = car.group.getObjectByName('wheel-front-left')!.position
  const rear = car.group.getObjectByName('wheel-rear-left')!.position
  const axles = new THREE.Vector4(front.x, Math.abs(front.z), rear.x, Math.abs(rear.z))
  const airflow = createAirflow(axles)
  scene.add(airflow.group)
  let sampling = !!assembly
  let start: number | undefined
  function finishAssembly() {
    if (!assembly) return
    scene.remove(assembly.field)
    assembly.finish()
    assembly = undefined
    sampling = false
  }
  if (assembly) {
    assembly.connect(airflow.paths)
    scene.add(assembly.field)
    void assembly.ready.then(() => { sampling = false }, () => {
      if (!assembly) return
      finishAssembly()
      window.dispatchEvent(new Event('studio-unavailable'))
    })
  }
  const nodes = createStudioNodes(host,axles)
  const lightSurface = host.closest('.hero') ?? host
  const pointer = new THREE.Vector2()
  const lightOffset = new THREE.Vector2()
  const parallax = new THREE.Vector2()
  let lastPointerMove = -Infinity
  const motes = new THREE.BufferGeometry()
  const points = new Float32Array(38 * 3)
  for (let i = 0; i < 38; i++) {
    const seed = (n: number) => (Math.sin((i + 1) * n) * 43758.5453) % 1
    points[i * 3] = seed(12.9898) * 4.7
    points[i * 3 + 1] = 0.62 + Math.abs(seed(78.233)) * 1.22
    points[i * 3 + 2] = -1.05 - Math.abs(seed(38.871)) * 1.9
  }
  motes.setAttribute('position', new THREE.BufferAttribute(points, 3))
  const mistMaterial = new THREE.PointsMaterial({
    color: 0xc0c0bf,
    size: 0.009,
    opacity: 0.19,
    transparent: true,
    depthWrite: false,
  })
  const mist = new THREE.Points(motes, mistMaterial)
  scene.add(mist)
  const haze = !compact && quality.post && enabled('haze') ? studioHaze() : null
  if (haze) scene.add(haze.beam)
  const road = createRollingRoad(axles, mirrorWidth, temporal)
  // Mirror and main view share the same light set and shader variants.
  if (mirrorWidth) scene.traverse(object => { if (object instanceof THREE.Light) object.layers.enable(2) })
  road.mesh.receiveShadow = shadowSize > 0
  scene.add(road.mesh)
  const standOff = 9.2
  const silhouette = new THREE.WebGLRenderTarget(1,1)
  const matte = new THREE.MeshBasicMaterial({color:0xffffff, side:THREE.DoubleSide})
  const bloom = quality.post ? createStudioBloom(renderer, silhouette.texture, quality.msaa, probes, focus) : undefined
  const lab=import.meta.env.DEV ? graphicsLab('hero',renderer,scene,quality.tier,()=>{
    // Resolved HDR + MSAA colour/depth, glow, silhouette, VSM and PMREM.
    const pixels=canvas.width*canvas.height
    return pixels*(4+3+(bloom?12*(1+quality.msaa)+.5:0))+
      road.mirrorBytes+shadowSize**2*(compact?8:16)+(env?env.width*env.height*8:0)+
      car.textures.length*128*128*4*4/3+256*256*4*4/3
  }) : undefined
  const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 40)
  const aim = new THREE.Vector3(-0.33, 0.45, 0),
    motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  let visible = true,
    dead = false,
    dirty = true,
    frame = 0,
    lastFrame = 0,
    elapsed = 0,
    flowClock = 0,
    ready = false
  const hero = host.closest<HTMLElement>('.laboratory')
  const restingX = car.group.position.x
  const shotTarget = new THREE.Vector3()
  let paused = false
  const frameInterval = 1000 / (quality.tier === 'low' ? 30 : 60) - 1
  let idleMix = 0
  let dpr = 1
  let studioWidth = 0, centerShift = 0, launchShift = 0
  const previousCenter = new THREE.Vector3(), center = new THREE.Vector3()
  const shutter = new THREE.Vector2()
  const nose = new THREE.Vector3(), tail = new THREE.Vector3(), previousSpan = new THREE.Vector2()
  let reflectMix = 1, detailMix = 1
  let previousShot = -1
  let finishReturnJoin = false
  // Sample only the aft portion of the existing stream tubes. Farther points
  // retain older vehicle positions, stretching a wake out behind the rear wing.
  const aftPaths = airflow.paths.map(path => path.getSpacedPoints(42).slice(-15))
  const returnPaths = airflow.paths.map(path => path.getSpacedPoints(99))
  // Emission is synchronous; reuse the projected coordinates between frames.
  const projectedPaths = (paths:THREE.Vector3[][]) => paths.map(path=>path.map(()=>[0,0]))
  const aftScreen=projectedPaths(aftPaths), returnScreen=projectedPaths(returnPaths)
  const projected = new THREE.Vector3()
  function launchTravel(progress: number) {
    const exit = THREE.MathUtils.smootherstep(progress, .21, .72)
    return -20 * exit * (.37 + .63 * exit)
  }
  function returnTravel(progress: number) {
    const approach = 1 - THREE.MathUtils.smootherstep(progress, .24, .70)
    const settle = THREE.MathUtils.smootherstep(progress, .63, .90)
    return 10.6 * approach - .15 * Math.sin(Math.PI * settle) ** 2
  }
  function resize() {
    const bounds = host.getBoundingClientRect()
    const { width, height } = bounds
    if (width < 1 || height < 1) return
    dpr = Math.min(quality.density, Math.sqrt(quality.budget/(width * height))) * budget.scale
    if (Math.floor(width*dpr) !== canvas.width || Math.floor(height*dpr) !== canvas.height) {
      renderer.setDrawingBufferSize(width, height, dpr)
    }
    bloom?.resize(canvas.width, canvas.height)
    silhouette.setSize(Math.ceil(canvas.width/2),Math.ceil(canvas.height/2))
    const shell = lightSurface.getBoundingClientRect()
    const wide = hero?.dataset.flight === 'launch'
    if (!wide || !studioWidth) {
      studioWidth = width
      // The stage travels from screen centre during assembly. Keep the
      // launch projection tied to its untransformed layout position.
      const left = host.parentElement?.offsetLeft ?? bounds.left-shell.left
      centerShift = (2*left+width)/shell.width-1
    }
    launchShift = wide ? centerShift : 0
    const aspect = studioWidth / height,
      halfWidth = Math.max(2.82, 1.11 * aspect)
    nodes.resize(width,height)
    airflow.resize(width, height, halfWidth * 2, dpr)
    camera.aspect = width / height
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(halfWidth / (standOff * aspect)))
    camera.updateProjectionMatrix()
    dirty = true
    schedule()
  }
  function schedule() {
    if (!frame && !dead && (visible || !ready) && !document.hidden) frame = requestAnimationFrame(draw)
  }
  const gl = renderer.getContext()
  const parallel = gl.getExtension('KHR_parallel_shader_compile')
  function draw(now: number) {
    frame = 0
    if (dead || (!visible && ready) || document.hidden) return
    if (assembly && (!hero?.classList.contains('is-revealing') || motion.matches || paused)) finishAssembly()
    if (sampling) {
      schedule()
      return
    }
    // Cancellable equivalent of compileAsync's poll. An unmounted studio
    // must never poll a program after disposing it or losing its context.
    if (!ready && parallel && renderer.info.programs?.some(p =>
      !gl.getProgramParameter(p.program, parallel.COMPLETION_STATUS_KHR))) {
      schedule()
      return
    }
    // On a direct Sessions/About landing, upload the meshes and fill the
    // shadow cache once at thumbnail size, before the first return shot.
    if (!studioWidth) {
      if (!ready) {
        camera.position.set(-7, 4, 5)
        camera.lookAt(aim)
        if (bloom) bloom.render(scene, camera, shutter, false)
        else renderer.render(scene, camera)
        ready = true
        onReady()
      }
      return
    }
    if (!dirty && now - lastFrame < frameInterval) {
      schedule()
      return
    }
    lab?.begin()
    const interval = lastFrame ? now - lastFrame : 42
    const dt = Math.min(0.1, interval / 1000)
    lastFrame = now
    const staticCamera = motion.matches || paused
    if (!staticCamera) elapsed += dt
    // Absolute poses prevent cumulative camera error on Back, skip, and repeated launches.
    const direction = staticCamera ? undefined : hero?.dataset.flight
    const progress = THREE.MathUtils.clamp((now - Number(hero?.dataset.flightStart ?? now)) / 1580, 0, 1)
    const ease = (a: number, b: number) => THREE.MathUtils.smootherstep(progress, a, b)
    const launching = direction === 'launch'
    const returning = direction === 'return'
    const dip = launching ? ease(0,.23) * (1-ease(.31,.63)) : 0
    const chase = returning ? 1-ease(.42,.93) : 0
    const exit = launching ? ease(.21,.72) : 0
    const thrust = launching ? ease(.07,.49) : chase
    // The tracking rig reacts after the chassis takes off. The passing wake then rings down.
    const follow = launching ? ease(.255,.77) : 0
    const wakeAge = launching ? Math.max(0, progress-.43) : 0
    const recoil = Math.sin(wakeAge*48)*Math.exp(-wakeAge*12)
    const travel = returning ? returnTravel(progress) : launching ? launchTravel(progress) : 0
    const movingShadow = car.group.position.x !== restingX + travel
    car.group.position.x = restingX + travel
    if (movingShadow && renderer.shadowMap.enabled) {
      rim.position.x = 1.6 + travel
      rim.target.position.x = travel
      // Light, target and chassis translate together. Reproject the cached
      // depth map rather than drawing 228k more triangles on every launch frame.
      rim.updateMatrixWorld()
      rim.target.updateMatrixWorld()
      rim.shadow.updateMatrices(rim)
    }
    road.setVehicleOffset(travel)
    airflow.group.position.x = travel
    // Submit one dark, zero-age frame to allocate the shadow cache, point
    // buffers and post targets before starting the shared camera / UI clock.
    if (assembly && ready && start === undefined) {
      start = now
      onIntro?.(start)
      if (import.meta.env.DEV) host.dataset.convergence = String(start)
    }
    const seconds = start === undefined ? (assembly ? 0 : 6)
      : !staticCamera && hero?.classList.contains('is-revealing') ? Math.max(0, (now-start)/1000) : 6
    const shotTime = Math.max(0, seconds - 2.57)
    const approach = 1 - THREE.MathUtils.smootherstep(seconds, 0, 2.98)
    if (assembly) {
      if (seconds >= 3.7) finishAssembly()
      else assembly.update(seconds, budget.scale)
    }
    const floor = THREE.MathUtils.smootherstep(seconds, 2.35, 2.89)
    road.mesh.visible = floor > 0
    road.mesh.material.opacity = floor
    rim.shadow.intensity = .72 * floor
    mistMaterial.opacity = .19 * floor
    const overhead = 1 - THREE.MathUtils.smootherstep(shotTime, 0.42, 2.06)
    road.setPulse(staticCamera ? -1 : (shotTime - .08) / 1.22)
    const speed = staticCamera
      ? 0
      : 14 * THREE.MathUtils.smoothstep(elapsed, 0.05, 0.8) * THREE.MathUtils.smoothstep(shotTime, .08, .95)
    const distance = speed * (1 + 4.6 * thrust) * dt
    flowClock += distance / 14
    car.advanceWheels(distance, speed)
    road.advance(distance, speed * (1 + 4.6 * thrust))
    // Ease into vibration after the entrance. The settled heading has no input-driven rotation.
    if (motion.matches) idleMix = 0
    else if (!staticCamera) idleMix = THREE.MathUtils.damp(idleMix, shotTime > 2.06 ? 1 : 0, 2.4, dt)
    // Most of the movement is slower than a wheel revolution. Different frequencies
    // and drifting phase keep the camera from rocking about a single pivot.
    const settle = idleMix * (launching ? 1-ease(0,.18) : returning ? ease(.73,1) : 1)
    const sway = Math.sin(elapsed*.94 + .48*Math.sin(elapsed*.37))
    const heave = Math.sin(elapsed*1.17 + .64*Math.sin(elapsed*.59))
    const drift = settle*(.014*sway + .0035*Math.sin(elapsed*1.73))
    const rise = settle*(.0065*heave + .0017*Math.sin(elapsed*2.46))
    const azimuth = -1.045 + overhead * 0.90 - approach * .26 + drift + .79 * chase + .21*dip + .86*exit
    const elevation = 0.20 + overhead * 1.26 - approach * .64 + rise - .139*dip - .06*chase + .005*thrust*Math.sin(now*.043)
    const activePointer = !staticCamera && now - lastPointerMove < 1100
    const damping = staticCamera ? 0 : 1 - Math.exp(-dt * (activePointer ? 3.6 : 1.45))
    lightOffset.x += ((activePointer ? pointer.x : 0) - lightOffset.x) * damping
    lightOffset.y += ((activePointer ? pointer.y : 0) - lightOffset.y) * damping
    if (motion.matches) {
      parallax.set(0, 0)
      lightOffset.set(0, 0)
    } else if (!staticCamera) {
      const follow = 1 - Math.exp(-dt * 3.8)
      parallax.x += (pointer.x * idleMix - parallax.x) * follow
      parallax.y += (pointer.y * idleMix - parallax.y) * follow
    }
    const sweep = .53 * thrust + Math.sin(elapsed * 0.24) * 0.25 + lightOffset.x * 0.62
    const lift = Math.sin(elapsed * 0.17) * 0.16 + lightOffset.y * 0.72
    key.position.set(-3.55 * Math.cos(0.74 + sweep - overhead * 1.08), 3.85 + lift, 3.55 * Math.sin(0.74 + sweep - overhead * 1.08))
    key.target.position.set(-0.62 + sweep * 0.62, 0.28, lift * 0.12)
    car.sweep.set(.12 + sweep * 1.26 - overhead * 1.4, lift + .22 * sweep)
    key.intensity = 43 * (motion.matches ? 1 : 0.27 + 0.73 * THREE.MathUtils.smoothstep(shotTime, 0.3, 1.14))
    airflow.update(flowClock, staticCamera ? 1 : THREE.MathUtils.smoothstep(shotTime, .24, 1.12), thrust, launching ? ease(.24,.42)*(1-ease(.44,.515)) : 0)
    if (haze) haze.strength.value = .065 * (1-overhead) * (1-.82*thrust)
    mist.position.x = Math.sin(elapsed * 0.085) * 0.22
    // A little extra clearance at mid-descent keeps both wings inside the frame.
    const clearance = Math.sin(Math.PI * overhead) * Math.max(0.11, (camera.aspect - 1.65) * 0.42)
    const radius = standOff * (1 - .26*dip + .12*chase + 0.17 * overhead + .095 * approach + clearance + settle * .0045 * Math.sin(elapsed*.79 + .3*heave))
    shotTarget.copy(aim)
    shotTarget.x += .28*approach
    shotTarget.x -= .72*dip + 1.85*follow - 2.5*chase
    camera.position.set(
      shotTarget.x + radius * Math.sin(azimuth) * Math.cos(elevation),
      aim.y + radius * Math.sin(elevation),
      radius * Math.cos(azimuth) * Math.cos(elevation),
    )
    shotTarget.x += 1.05*chase - 1.45*follow
    camera.lookAt(shotTarget)
    camera.rotateZ(-.026*chase - .039*dip + .017*follow + .007*recoil + settle * (.0042*Math.sin(elapsed*1.08 + .4*heave) + .0011*Math.sin(elapsed*2.7)))
    // Off-axis projection holds a plane just behind the chassis steady. Near tires and
    // foreground asphalt move against the wake without changing the hero lens or heading.
    const truck = parallax.x * 0.135
    const pedestal = parallax.y * 0.058
    camera.translateX(truck + settle*(.066*sway + .018*Math.sin(elapsed*1.82)))
    camera.translateY(pedestal + .025*recoil + settle*(.036*heave + .009*Math.sin(elapsed*2.09)))
    const lens = camera.projectionMatrix.elements
    lens[8] = -launchShift -lens[0] * truck / (radius + 0.75)
    lens[9] = -lens[5] * pedestal / (radius + 0.75)
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    // Both layers use this render timestamp and the current camera projection.
    const shot = Number(hero?.dataset.flightStart)
    const ownership = returning ? ease(.24,.34) : 0
    // Send one final fully attached frame even if a stall skips the overlap.
    const joining = returning && (!smallTouch || progress < .68 || finishReturnJoin)
    finishReturnJoin = returning && progress < .68
    airflow.beginReturn(joining, returning ? ease(.48,.68) : 1, ownership)
    if ((launching && progress > .19) || joining) {
      let trails: number[][][] | undefined
      let receive: ((row:number,points:number[][],opacity:number)=>void) | undefined
      if (returning || progress < .53) {
        camera.updateMatrixWorld()
        const bounds = canvas.getBoundingClientRect()
        if(returning) receive=(row,points,opacity)=>airflow.receive(row,points,bounds,opacity)
        const screen = returning ? returnScreen : aftScreen
        trails = screen
        const paths = returning ? returnPaths : aftPaths
        paths.forEach((path,row) => path.forEach((point,i) => {
          const age = i/(path.length-1)
          projected.copy(point)
          // Returning tips attach to the vehicle in this frame's camera.
          projected.x += returning ? airflow.group.position.x : launchTravel(progress-age*.24)
          projected.project(camera)
          screen[row][i][0]=bounds.left+(1+projected.x)*bounds.width/2
          screen[row][i][1]=bounds.top+(1-projected.y)*bounds.height/2
        }))
      }
      window.dispatchEvent(new CustomEvent('studio-emission', {detail:{shot,now,trails,ownership,receive,dpr}}))
    }
    shutter.set(0,0)
    if (bloom && direction) {
      camera.updateMatrixWorld()
      center.set(car.group.position.x,.44,0).project(camera)
      const shutterTime=(launching ? 11 + 10*ease(.25,.44) : 25)/Math.max(interval,1)
      const envelope=launching ? 1-ease(.51,.63) : 1-ease(.61,.82)
      nose.set(car.group.position.x+front.x,.44,0).project(camera)
      tail.set(car.group.position.x+rear.x,.44,0).project(camera)
      bloom.shutterProfile(nose,tail,previousSpan,shot===previousShot ? shutterTime*envelope : 0)
      if (shot === previousShot && center.z < 1 && Math.abs(center.x)<2.4) {
        // The car-only shutter tracks projected velocity. Shorten the exposure as the rig catches up.
        shutter.set((center.x-previousCenter.x)*canvas.width,(center.y-previousCenter.y)*canvas.height)
          .multiplyScalar(shutterTime)
          .clampLength(0, (launching ? 54 : 64) * dpr)
          .multiplyScalar(envelope)
        if (shutter.lengthSq() < dpr*dpr) shutter.set(0,0)
        shutter.x/=canvas.width
        shutter.y/=canvas.height
      }
      previousCenter.copy(center)
      previousShot = shot
    }
    const maskStrength = returning ? 1-ease(.74,.96) : 0
    if (maskStrength || shutter.lengthSq()>0) {
      lab?.pass('silhouette')
      const layers = camera.layers.mask, override = scene.overrideMaterial
      camera.layers.set(2)
      scene.overrideMaterial=matte
      renderer.setRenderTarget(silhouette)
      renderer.render(scene,camera)
      scene.overrideMaterial=override
      camera.layers.mask=layers
      renderer.setRenderTarget(null)
      lab?.endPass('silhouette')
    }
    airflow.setSilhouette(silhouette.texture,maskStrength)
    // The illuminated floor spans ±7 m. Keep its reflection through the
    // entire pass, fading only when the back of the car clears that area.
    // Ease adaptive changes so that dropping a reflection pass under load
    // never produces an abrupt flash across the whole studio floor.
    reflectMix = THREE.MathUtils.damp(reflectMix,budget.reflection ? 1 : 0,7,dt)
    const reflected = mirrorWidth && reflectMix > .005 ?
      floor * reflectMix * (1 - THREE.MathUtils.smoothstep(Math.abs(travel), 7, 10)) : 0
    const cut=dirty || !!direction || overhead>0 || interval>70
    const capture=road.reflectVehicle(renderer, scene, camera, reflected, now, cut, shutter, lab, budget.fine)
    detailMix=THREE.MathUtils.damp(detailMix,budget.fine ? 1 : 0,10,dt)
    const transfer=detailMix<.005 ? 0 : detailMix*(1-overhead)*
      (launching ? 1-ease(0,.24) : returning ? ease(.52,.8) : 1)
    if (bloom) bloom.render(scene,camera,shutter,budget.bloom && enabled('bloom'),lab,transfer,
      focus && budget.fine ? dpr*(1.36*thrust+.8*overhead*(1-overhead)) : 0,radius)
    else {
      lab?.pass('body')
      renderer.render(scene,camera)
      lab?.endPass('body')
    }
    lab?.end(budget.scale,[
      assembly ? assembly.count+' fragments' : '', env?'HDR probe':'hemisphere', enabled('banks')&&!compact?'local panels':'',
      shadowSize?(compact?'PCF':'VSM'):'', reflected?'planar HDR':'', capture?'reprojection':'',
      transfer&&bloom&&probes?'depth bounce':'',haze?'haze':'',bloom?quality.msaa+'x MSAA':''
    ].filter(Boolean).join(' · '))
    nodes.update(camera,flowClock,!staticCamera && !direction && shotTime>2.06,airflow.sampleParticle)
    if (!ready) {
      ready = true
      onReady()
    }
    const adapt = !staticCamera && !dirty && !direction && (shotTime > 2.06 || (assembly && seconds > .05)) &&
      quality.tier !== 'low' && budget.observe(interval)
    dirty = false
    if (adapt) resize()
    if (!staticCamera) schedule()
  }
  function refresh() {
    dirty = true
    schedule()
  }
  function handleVisibility() {
    lastFrame = 0
    refresh()
  }
  function inspectLight(event: PointerEvent) {
    if (hero?.dataset.flight || motion.matches || paused || event.buttons !== 0 || event.pointerType === 'touch') return
    nodes.point(event)
    const bounds = lightSurface.getBoundingClientRect()
    pointer.set(
      THREE.MathUtils.clamp((2 * (event.clientX - bounds.left)) / bounds.width - 1, -1, 1),
      THREE.MathUtils.clamp(1 - (2 * (event.clientY - bounds.top)) / bounds.height, -1, 1),
    )
    lastPointerMove = performance.now()
    schedule()
  }
  function releaseLight() {
    nodes.leave()
    pointer.set(0, 0)
    lastPointerMove = -Infinity
  }
  function toggleMotion(event: Event) {
    paused = (event as CustomEvent<boolean>).detail
    lastFrame = 0
    refresh()
  }
  function contextLost() {
    dead = true
    cancelAnimationFrame(frame)
  }
  const viewport = new IntersectionObserver(entries => {
    visible = entries[entries.length-1].isIntersecting
    if (visible) handleVisibility()
  })
  const sizes = new ResizeObserver(resize)
  lightSurface.addEventListener('pointermove', inspectLight as EventListener, { passive: true })
  lightSurface.addEventListener('pointerleave', releaseLight)
  canvas.addEventListener('webglcontextlost', contextLost)
  host.addEventListener('studio-motion', toggleMotion)
  motion.addEventListener('change', refresh)
  document.addEventListener('visibilitychange', handleVisibility)
  viewport.observe(host)
  sizes.observe(host)
  resize()
  void road.contactReady.then(refresh)
  schedule()
  if (bloom) bloom.compile(scene, camera)
  else renderer.compile(scene, camera)
  return () => {
    dead = true
    cancelAnimationFrame(frame)
    lightSurface.removeEventListener('pointermove', inspectLight as EventListener)
    lightSurface.removeEventListener('pointerleave', releaseLight)
    motion.removeEventListener('change', refresh)
    canvas.removeEventListener('webglcontextlost', contextLost)
    host.removeEventListener('studio-motion', toggleMotion)
    document.removeEventListener('visibilitychange', handleVisibility)
    viewport.disconnect()
    sizes.disconnect()
    lab?.dispose()
    assembly?.dispose()
    assembly = undefined
    disposeVehicle(car)
    motes.dispose()
    mistMaterial.dispose()
    haze?.dispose()
    nodes.dispose()
    airflow.dispose()
    road.dispose()
    bloom?.dispose()
    silhouette.dispose()
    matte.dispose()
    rim.shadow.dispose()
    env?.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    canvas.remove()
  }
}
