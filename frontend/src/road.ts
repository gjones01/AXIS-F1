import * as THREE from 'three'
import type { GraphicsLab } from './graphics-lab'
import contactUrl from './road-ao.bin?url'

// Pack crushed aggregate and low-frequency binder variation into one seamless, mipmapped tile.
function asphaltTexture() {
  const size = 256
  const pixels = new Uint8Array(size * size * 4)
  let seed = 92843
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const stones = Float32Array.from({ length: 64 * 64 }, random)
  const binder = Float32Array.from({ length: 16 * 16 }, random)
  function periodic(field: Float32Array, cells: number, x: number, y: number) {
    const u = (x * cells) / size,
      v = (y * cells) / size
    const i = Math.floor(u),
      j = Math.floor(v)
    const at = (a: number, b: number) => field[(b % cells) * cells + (a % cells)]
    const f = u - i,
      g = v - j
    return THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(at(i, j), at(i + 1, j), f),
      THREE.MathUtils.lerp(at(i, j + 1), at(i + 1, j + 1), f),
      g,
    )
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const grit = random()
      const stone = periodic(stones, 64, x, y)
      const index = (y * size + x) * 4
      pixels[index] = Math.round(255 * (0.32 * grit + 0.55 * stone + 0.13 * grit ** 6))
      pixels[index + 1] = Math.round(255 * periodic(binder, 16, x, y))
      pixels[index + 2] = Math.round(255 * grit)
      pixels[index + 3] = 255
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.anisotropy = 2
  texture.needsUpdate = true
  return texture
}

export function createRollingRoad(axles: THREE.Vector4, mirrorWidth: number, temporal: boolean) {
  // A separate, vehicle-only camera also captures off-screen bodywork. Depth
  // determines the width of the reflection lobe at each point on the floor.
  const height = mirrorWidth / 2
  const idleInterval = mirrorWidth >= 1024 ? 0 : mirrorWidth >= 512 ? 32 : 60
  const target = () => new THREE.WebGLRenderTarget(mirrorWidth, height, {
    type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter,
    depthTexture: new THREE.DepthTexture(mirrorWidth, height),
  })
  let mirror = mirrorWidth ? target() : undefined
  let previous = mirror && temporal ? target() : undefined
  const reflectionMap = { value: mirror?.texture }
  const depthMap = { value: mirror?.depthTexture }
  const previousMap = { value: previous?.texture }
  const previousDepth = { value: previous?.depthTexture }
  const history = { value: 0 }
  const reprojection = new THREE.Matrix4()
  let canReuse = false
  const lens = new THREE.PerspectiveCamera()
  lens.layers.set(2)
  const mirrorProjection = new THREE.Matrix4()
  const reflection = { value: 0 }
  const clipRange = new THREE.Vector2()
  const reflectionMotion = new THREE.Vector2()
  const floorHeight = -.002
  let lastCapture = -Infinity
  const asphalt = asphaltTexture()
  const visibility = new THREE.DataTexture(new Uint8Array([255]), 1, 1, THREE.RedFormat)
  visibility.minFilter = visibility.magFilter = THREE.LinearFilter
  visibility.needsUpdate = true
  const request = new AbortController()
  // In chassis space, the ambient footprint stays in register during launch and return.
  const contactReady = fetch(contactUrl, { signal: request.signal }).then(async response => {
    if (!response.ok) return
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length !== 256 * 128 || request.signal.aborted) return
    visibility.dispose()
    visibility.image = { data: bytes, width: 256, height: 128 }
    visibility.needsUpdate = true
  }).catch(() => { /* The analytical tire contacts also work on their own. */ })
  const distance = { value: 0 }
  const exposure = { value: 0 }
  const vehicleOffset = { value: 0 }
  const pulse = { value: -1 }
  const material = new THREE.MeshPhysicalMaterial({
    color: 0x161619,
    metalness: 0,
    roughness: .225,
    specularIntensity: .65,
    transparent: true,
    depthWrite: false,
  })
  material.onBeforeCompile = (shader) => {
    if (mirror) {
      shader.defines = { ...shader.defines, ROAD_MIRROR: 1, POLISHED_GLOSS: mirrorWidth >= 640 ? 1 : 0, DUAL_MIRROR: previous ? 1 : 0 }
      shader.uniforms.reflectionMotion = { value: reflectionMotion }
      shader.uniforms.floorHeight = { value: floorHeight }
      shader.uniforms.mirrorDepth = depthMap
      if (previous) Object.assign(shader.uniforms, {previousMap,previousDepth,history,reprojection:{value:reprojection}})
      shader.uniforms.clipRange = { value: clipRange }
      shader.uniforms.roadMirror = reflectionMap
      shader.uniforms.mirrorProjection = { value: mirrorProjection }
      shader.uniforms.reflection = reflection
    }
    shader.uniforms.footprintMap = { value: visibility }
    shader.uniforms.roadTexture = { value: asphalt }
    shader.uniforms.axles = { value: axles }
    shader.uniforms.travel = distance
    shader.uniforms.roadExposure = exposure
    shader.uniforms.vehicleOffset = vehicleOffset
    shader.uniforms.roadPulse = pulse
    shader.vertexShader = 'varying vec2 roadPosition;\n' + shader.vertexShader
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nroadPosition = position.xz;',
    )
    shader.fragmentShader =
      `
      #ifdef ROAD_MIRROR
        uniform mat4 mirrorProjection;
        uniform sampler2D roadMirror, mirrorDepth;
        uniform vec2 clipRange, reflectionMotion;
        uniform float reflection, floorHeight;
        #if DUAL_MIRROR
          uniform sampler2D previousMap, previousDepth;
          uniform float history;
          uniform mat4 reprojection;
        #endif
      #endif
      varying vec2 roadPosition;
      uniform sampler2D roadTexture, footprintMap;
      uniform vec4 axles;
      uniform float travel;
      uniform float roadExposure;
      uniform float roadPulse, vehicleOffset;
    ` + shader.fragmentShader
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `
      #include <color_fragment>
      vec2 p = roadPosition;
      vec2 asphaltUv = vec2(p.x - travel, p.y);
      vec3 grit = texture2D(roadTexture, asphaltUv * vec2(0.72, 1.12)).rgb;
      float binder = texture2D(roadTexture, asphaltUv * vec2(0.09, 0.54) + 0.37).g;
      float lanes = 1.0 - smoothstep(0.05, 0.31, abs(abs(p.y) - mix(axles.y, axles.w, smoothstep(axles.x, axles.z, p.x))));
      float streak = texture2D(roadTexture, asphaltUv * vec2(0.045, 1.12)).r;
      // Two staggered scales break up the repeated longitudinal streaks.
      float fines = texture2D(roadTexture, asphaltUv * vec2(.135, 2.36) + .23).r;
      float grain = mix(grit.r, mix(streak, fines, .35), roadExposure * .84);
      // Subtle changes in the coating at two scales, independently of the
      // asphalt pigment. Stretched in the direction of belt movement.
      float polish = texture2D(roadTexture, asphaltUv*vec2(.015,.126)+.48).g;
      float aggregate = (.42 + 1.51 * grain) * (.82 + .36 * binder);
      // Occasional flecks sit on the belt border. The broken line and grain share the same travel.
      float marker = (1.0 - smoothstep(0.012, 0.028, abs(p.y + 1.53)))
        * (1.0 - smoothstep(0.20, 0.24, abs(mod(asphaltUv.x + 1.6, 3.2) - 1.6)));
      diffuseColor.rgb *= aggregate * (1.0 - 0.18 * lanes) + marker * (1.1 + 2.5 * grit.b);
      // Keep the studio wash under both axles during lateral camera moves.
      vec2 litArea = p - vec2(clamp(vehicleOffset, -3., 3.) * .5, 0.);
      float edge = 1.0 - smoothstep(.62, 1.0, length(litArea / vec2(5.4, 3.12)));
      diffuseColor.a *= edge;
    `,
    )
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      `
      #include <roughnessmap_fragment>
      roughnessFactor = clamp(roughnessFactor + (binder-.5)*.07 + (grain-.5)*.054 + (polish-.5)*.078 - lanes*.039, .153, .34);
    `,
    )
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      `
      #include <normal_fragment_maps>
      vec2 grainUv = asphaltUv * vec2(0.72,1.12);
      vec2 slope = vec2(texture2D(roadTexture,grainUv+vec2(1.0/256.0,0.0)).r,
                        texture2D(roadTexture,grainUv+vec2(0.0,1.0/256.0)).r)-grit.rr;
      slope = mix(slope, vec2((fines-.5)*.24, streak-fines), roadExposure * .82);
      normal = normalize(normal - mat3(viewMatrix)*vec3(slope.x,0.0,slope.y)*.027);
    `,
    )
    // Apply contact occlusion after physical lighting, so highlights cannot lift the tire patches.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      float chassisX = p.x - vehicleOffset;
      vec2 hub = abs(chassisX - axles.x) < abs(chassisX - axles.z) ? axles.xy : axles.zw;
      vec2 axle = vec2(chassisX, abs(p.y)) - hub;
      vec2 footprint = axle / vec2(0.17, 0.22);
      float contact = exp(-dot(footprint, footprint));
      vec2 hull = (p - vec2(0.16 + vehicleOffset, -0.06)) / vec2(2.05, 0.69);
      float bodyShade = exp(-dot(hull, hull));
      vec2 penumbra = (axle - vec2(0.06, 0.016)) / vec2(0.41, 0.31);
      float tireShade = exp(-dot(penumbra, penumbra));
      vec2 uv = vec2(chassisX, p.y) / vec2(7.,3.5) + .5;
      float openSky = texture2D(footprintMap, clamp(uv,0.,1.)).r;
      openSky = mix(openSky, 1., smoothstep(.44,.5,max(abs(uv.x-.5),abs(uv.y-.5))));
      // Wider grazing spill from the rear diffuser across the polished lanes.
      vec3 ray = reflect(normalize(-vViewPosition), normal) * mat3(viewMatrix);
      float t = (4.6 - p.x) / max(.05, ray.x);
      vec2 panel = vec2(p.y, 0.) + ray.zy*t - vec2(-2.15, 2.32);
      float width = roughnessFactor * max(t, 0.);
      vec2 falloff = panel / (vec2(1.92, .48) + width * .62);
      float reflectedBank = exp(-dot(falloff,falloff)*1.4) * smoothstep(.05,.5,ray.x);
      // The low, horizontal studio strip returns a second, narrower glint.
      vec2 strip = vec2(p.y,0.) + ray.zy*t - vec2(-.46,1.51);
      vec2 stripFalloff = strip / (vec2(1.75,.09) + width*.44);
      float reflectedStrip = exp(-dot(stripFalloff, stripFalloff)) * smoothstep(.35,.7,ray.x);
      outgoingLight += vec3(.93,.96,1.) * (.056 * reflectedBank + .08 * reflectedStrip)
        * (1.+(aggregate-1.)*.38) * (1. - roughnessFactor);
      outgoingLight *= mix(.08, 1., openSky * openSky) * (1. - .5 * tireShade) * (1. - .43 * bodyShade);
      #ifdef ROAD_MIRROR
        if (reflection > 0.) {
          vec4 projected = mirrorProjection * vec4(p.x, floorHeight, p.y, 1.);
          vec2 coords = .5 + .5 * projected.xy / projected.w;
          vec2 margin = min(coords, 1.-coords);
          float fade = smoothstep(.0,.02,min(margin.x,margin.y));
          float grazing = 1. - saturate(dot(normal,normalize(vViewPosition)));
          // Schlick falloff of the polished coating, strongest at grazing angles.
          float fresnel = .14 + .86 * pow(grazing, 5.);
          // Light from a long low card grazes the polished belt behind the car.
          float grazingStrip = exp(-pow2((ray.y-.23+.035*ray.z)/(.028+roughnessFactor*.35)))
            * smoothstep(.55,.94,ray.x) * exp(-pow2((p.y+.64)/1.6));
          outgoingLight += .038 * grazingStrip * vec3(.9,.94,1.) * openSky * aggregate;
          // Invert perspective depth before subtracting the floor distance;
          // the lobe stays tight against the tires and broadens towards the wing.
          float depth = texture2D(mirrorDepth,coords).r;
          float cameraZ = clipRange.x * clipRange.y / mix(clipRange.y,clipRange.x,depth);
          float gap = clamp(cameraZ - projected.w, 0., 3.5);
          vec2 mapSize = vec2(textureSize(roadMirror,0));
          // Empty pixels outside a tyre have no hit distance. Blend toward
          // their surroundings instead of jumping straight to the last mip.
          gap = mix(gap,1.4,smoothstep(.997,1.,depth));
          float spread = mapSize.x * roughnessFactor * roughnessFactor * (.0055 + .029 * gap);
          float lod = log2(1. + spread);
          vec2 uvMirror = coords + slope * (.0018 + .003*min(gap,1.));
          // Tail the reflected exposure along the shutter's current screen
          // velocity. The mirrored camera flips the vertical component.
          // Slightly elongate the lobe along the reflected vertical axis.
          // A stable tent kernel avoids temporal sparkle during slow drift.
          vec4 bounce = textureLod(roadMirror, uvMirror, lod);
          #if POLISHED_GLOSS
            // A narrow specular core over an elongated lobe. Stable offsets
            // avoid noise when a sharp reflected strip crosses a mip boundary.
            vec2 dy = vec2(0.,1.24*spread/mapSize.y);
            vec2 dx = vec2(.58*spread/mapSize.x,0.);
            vec4 hi = textureLod(roadMirror, uvMirror+dy, lod+.3);
            vec4 lo = textureLod(roadMirror, uvMirror-dy, lod+.3);
            vec4 core = textureLod(roadMirror, uvMirror, max(0.,lod-.9));
            bounce = bounce*.22 + .14*(hi+lo) + .3*core +
              .1*(textureLod(roadMirror,uvMirror-dx,lod)+textureLod(roadMirror,uvMirror+dx,lod));
            #if DUAL_MIRROR
              // Reproject the reflected surface, not the plane. The prior
              // capture is unfiltered history, so an error cannot accumulate.
              if(history>0. && depth<1.) {
                vec4 prior = reprojection * vec4(vec3(coords,depth)*2.-1.,1.);
                vec3 prev = .5+.5*prior.xyz/prior.w;
                vec2 bound = min(prev.xy,1.-prev.xy);
                float z = textureLod(previousDepth,prev.xy,0.).r;
                float dz = abs(z-prev.z)*cameraZ*cameraZ/clipRange.x;
                float valid = step(.004,min(bound.x,bound.y))*(1.-smoothstep(.012,.072,dz));
                vec4 past = textureLod(previousMap,prev.xy+uvMirror-coords,lod);
                vec4 lower = min(core,min(hi,lo)), upper = max(core,max(hi,lo));
                vec4 clipped = clamp(past, lower-.008, upper+.008);
                bounce = mix(bounce, clipped, history*valid*(1.-smoothstep(.1,.32,abs(past.a-bounce.a))));
              }
            #endif
          #endif
          if (dot(reflectionMotion,reflectionMotion) > 0.) {
            bounce *= .32;
            for (int i=1; i<=4; i++) {
              float age = float(i)*.25;
              bounce += textureLod(roadMirror,uvMirror + reflectionMotion*age,lod+.6) * (.245-.12*age);
            }
          }
          bounce.rgb /= 1. + .43*bounce.rgb;
          // Occlusion and the contact footprint must affect the reflection
          // too. Otherwise the floor emits light at the tire contact patch.
          bounce.rgb *= (.55+.45*openSky)*(1.-.23*tireShade);
          outgoingLight *= 1.-.87*bounce.a*fade*reflection;
          outgoingLight += bounce.rgb * reflection * fade * fresnel * 1.44 * (1.+.18*(aggregate-1.));
        }
      #endif
      outgoingLight *= 1.-.92*contact;
      // A pulse of grazing light travels across the aggregate once on entry.
      if (roadPulse >= 0.0 && roadPulse < 1.0) {
        float radius = 5.8 * (1.0 - pow(1.0 - roadPulse, 2.0));
        float band = abs(length(p - vec2(-0.55, 0.0)) - radius);
        float core = exp(-band * 62.0) + 0.16 * exp(-band * 9.0);
        outgoingLight += vec3(0.23,0.25,0.26) * core * sin(roadPulse*3.14159) * (0.5+grit.r);
      }
      #include <opaque_fragment>
    `,
    )
  }
  const geometry = new THREE.PlaneGeometry(14, 6.6)
  geometry.rotateX(-Math.PI / 2)
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'rolling-road'
  mesh.position.y = floorHeight
  mesh.renderOrder = -5
  return {
    mesh, contactReady,
    mirrorBytes: mirrorWidth * height * (8*4/3+4)*(previous ? 2 : 1),
    reflectVehicle(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, weight: number, now: number, moving: boolean, shutter: THREE.Vector2, lab: GraphicsLab, fine: boolean) {
      reflection.value = weight
      if (!mirror || !weight) { canReuse=false; return }
      // Reuse each idle capture with its original projection. Launch, return
      // and reveal always sample the current vehicle and lens.
      if (!moving && now - lastCapture < (fine ? idleInterval : Math.max(idleInterval,45))) return history.value>0
      const stable = !!previous && fine && !moving && now-lastCapture < 65 && weight>.96
      history.value = stable && canReuse ? .36 : 0
      canReuse=stable
      lastCapture = now
      if(previous){
        const spare=previous
        previous=mirror
        mirror=spare
        reflectionMap.value=mirror.texture
        depthMap.value=mirror.depthTexture
        previousMap.value=previous.texture
        previousDepth.value=previous.depthTexture
        reprojection.copy(mirrorProjection)
      }
      // Reflect the camera basis and invert local Y a second time to retain
      // handedness. Mirror the off-axis lens shift too, including during shake.
      reflectionMotion.set(shutter.x, -shutter.y)
      clipRange.set(camera.near,camera.far)
      lens.position.copy(camera.position)
      lens.position.y = 2 * mesh.position.y - lens.position.y
      const q = camera.quaternion
      lens.quaternion.set(-q.x, q.y, -q.z, q.w)
      lens.projectionMatrix.copy(camera.projectionMatrix)
      lens.projectionMatrix.elements[9] *= -1
      lens.projectionMatrixInverse.copy(lens.projectionMatrix).invert()
      lens.updateMatrixWorld()
      mirrorProjection.multiplyMatrices(lens.projectionMatrix, lens.matrixWorldInverse)
      if (history.value) reprojection.multiply(lens.matrixWorld).multiply(lens.projectionMatrixInverse)
      const target = renderer.getRenderTarget()
      const oldIntensity = scene.environmentIntensity
      lab?.pass('mirror')
      try {
        renderer.setRenderTarget(mirror)
        // Lift the indirect fill on the underside for this capture only.
        scene.environmentIntensity = 1.6
        renderer.render(scene, lens)
      } finally {
        scene.environmentIntensity = oldIntensity
        renderer.setRenderTarget(target)
        lab?.endPass('mirror')
      }
      return history.value>0
    },
    setVehicleOffset(x: number) { vehicleOffset.value = x },
    setPulse(progress: number) {
      pulse.value = progress
    },
    advance(step: number, speed: number) {
      // 800 m is a shared whole number of periods for both grain scales and the paint.
      distance.value = (distance.value + step) % 800
      exposure.value = THREE.MathUtils.smoothstep(speed, 2, 12)
    },
    dispose() {
      geometry.dispose()
      material.dispose()
      mirror?.dispose()
      previous?.dispose()
      request.abort()
      visibility.dispose()
      asphalt.dispose()
    },
  }
}
