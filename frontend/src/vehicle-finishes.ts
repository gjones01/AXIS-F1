import * as THREE from 'three'
import { installStudioLighting } from './paint-lighting'

type Surface = 'rubber' | 'carbon' | 'paint' | 'clear' | 'metal'

// All relief is periodic and in linear space. The normal and roughness channels
// share the same relief field, except the varnish which has its own orange peel.
function surfaceMaps(kind: Surface) {
  const size = 128
  const height = new Float32Array(size * size)
  const roughness = new Uint8Array(size * size * 4)
  const normals = new Uint8Array(roughness.length)
  let seed = 217
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const grain = seed / 4294967296 - .5
    const u = 2 * Math.PI * x / size, v = 2 * Math.PI * y / size
    const warp = Math.cos(8 * u), weft = Math.cos(8 * v)
    const over = (Math.floor(x / 16) - Math.floor(y / 16) + 8) % 4 < 2
    const tow = over ? -warp : -weft
    const filament = Math.sin(48 * (over ? u : v))
    // Rounded carbon tows and narrow resin-filled valleys. Keep a second
    // channel for the crown so the baked-in relief survives mip filtering.
    const crown = Math.sqrt(.5 + .5 * tow)
    const twill = .95 * (crown - .6) + .055 * filament * crown + .11 * Math.sin(2 * (u + v))
    const i = y * size + x
    switch (kind) {
      case 'carbon': height[i] = twill + .075 * grain; break
      case 'metal': height[i] = .32 * Math.sin(47 * v) + .11 * grain; break
      case 'rubber': height[i] = .19 * Math.sin(27*v + .32*Math.sin(u)) + .56 * grain; break
      case 'clear': height[i] = .49 * Math.sin(6*u + Math.sin(v)) * Math.sin(7*v) + .23 * grain; break
      case 'paint': height[i] = .21 * grain + (grain>.41 ? .54 : 0); break
    }
    // Pack tow orientation and the filament glint in the unused channels.
    // Their mip levels converge to a neutral weave at grazing angles.
    roughness[4*i] = over ? 255 : 0
    roughness[4*i+1] = THREE.MathUtils.clamp(214 + Math.round(52 * height[i]), 0, 255)
    roughness[4*i+2] = Math.round(128 + 95*tow + 27*filament)
    roughness[4*i+3] = Math.round(255 * (kind === 'carbon' ? crown : grain + .5))
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x
    normals[4*i] = 128 + 56 * (height[i] - height[y*size + (x+1)%size])
    normals[4*i+1] = 128 + 56 * (height[i] - height[((y+1)%size)*size+x])
    normals[4*i+2] = normals[4*i+3] = 255
  }
  function tile(bytes: Uint8Array) {
    const map = new THREE.DataTexture(bytes, size, size)
    map.wrapS = map.wrapT = THREE.RepeatWrapping
    map.magFilter = THREE.LinearFilter
    map.minFilter = THREE.LinearMipmapLinearFilter
    map.generateMipmaps = true
    map.anisotropy = 4
    map.needsUpdate = true
    return map
  }
  return { normal: tile(normals), rough: tile(roughness) }
}

function finish(m: THREE.MeshPhysicalMaterial): Surface | undefined {
  m.clearcoat = 0
  switch (m.name) {
    case 'Pearl ceramic white':
      m.color.setRGB(.43,.438,.45)
      m.metalness = .06
      m.ior = 1.5
      m.specularIntensity = .64
      m.roughness = .43
      m.clearcoat = .985
      m.clearcoatRoughness = .11
      return 'paint'
    // The wing elements and halo use a deeper lacquer over the weave.
    case 'Obsidian lacquer':
      m.color.setScalar(.009)
      m.metalness = .015
      m.ior = 1.5
      m.specularIntensity = .55
      m.roughness = .54
      m.clearcoat = .48
      m.clearcoatRoughness = .18
      return 'carbon'
    case 'Satin carbon composite':
      m.color.setRGB(.021,.022,.024)
      m.ior = 1.49
      m.metalness = 0
      m.roughness = .55
      m.clearcoat = .34
      m.clearcoatRoughness = .235
      return 'carbon'
    case 'Cockpit upholstery':
      m.roughness = .96
      m.specularIntensity = .28
      return 'carbon'
    case 'Scrubbed slick rubber':
      m.color.setRGB(.021,.021,.0215)
      m.ior = 1.48
      m.specularIntensity = .76
      m.roughness = .78
      return 'rubber'
    case 'Graphite alloy':
    case 'Machined titanium':
      m.metalness = .92
      m.roughness = m.name === 'Graphite alloy' ? .575 : .47
      return 'metal'
    default:
      return
  }
}

// The wheels spin about local Z. The stock planar UV projection gives the
// entire rim one rotating brush direction, making the whole face flash in
// the softbox. Follow the lathe marks around the axle instead. Supply the
// tangent explicitly so the angular UV seam can't flip the highlight.
function surfaceTangents(g: THREE.BufferGeometry, wheel: boolean) {
  const pos = g.getAttribute('position')
  const normals = g.getAttribute('normal')
  const tangents = new THREE.BufferAttribute(new Float32Array(pos.count * 4), 4)
  const n = new THREE.Vector3(), t = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    n.fromBufferAttribute(normals, i).normalize()
    // Carbon and suspension have no exported UVs. Project their grain
    // direction onto each curved part before GGX stretches the lobe.
    if (wheel) t.set(-pos.getY(i), pos.getX(i), 0)
    else t.set(3, 1.4, 1.1)
    t.projectOnPlane(n)
    // A hub vertex on the axle has no unique circumferential direction.
    if (t.lengthSq() < 1e-8) {
      if (Math.abs(n.x) < .9) t.set(1, 0, 0)
      else t.set(0, 1, 0)
      t.projectOnPlane(n)
    }
    t.normalize()
    tangents.setXYZW(i, t.x, t.y, t.z, 1)
  }
  g.setAttribute('tangent', tangents)
}

// Both GLB detail levels leave two isolated patches of the intake shoulders
// in the black lacquer batch. Their jagged triangle edges cut through a
// continuous white surface. Reuse the existing paint for just these islands
// without moving vertices or changing the order of the baked AO samples.
function paintIntakes(mesh: THREE.Mesh, pearl: THREE.MeshPhysicalMaterial) {
  const g = mesh.geometry, index = g.index
  if (!index || g.groups.length || Array.isArray(mesh.material)) return
  const positions = g.getAttribute('position'), uv = g.getAttribute('uv')
  const shoulder = new Uint8Array(positions.count)
  for (let i=0; i<positions.count; i++) {
    const x=positions.getX(i), y=positions.getY(i), z=Math.abs(positions.getZ(i))
    if (x>-.35 && x<.13 && y>.41 && y<.65 && z>.59 && z<.73) shoulder[i]=1
  }
  // Skip the correction if a future export crosses the bounds. Only
  // reassign complete, disconnected islands and preserve all triangles.
  const ids=index.array.slice()
  let front=0, back=ids.length
  for (let i=0; i<index.count; i+=3) {
    const a=index.getX(i), b=index.getX(i+1), c=index.getX(i+2)
    if (shoulder[a]!==shoulder[b] || shoulder[a]!==shoulder[c]) return
    if (shoulder[a]) back-=3
    const start=shoulder[a] ? back : front
    ids[start]=a
    ids[start+1]=b
    ids[start+2]=c
    if (!shoulder[a]) front+=3
  }
  if (!front || front===ids.length) return
  index.array.set(ids)
  if (uv) for (let i=0; i<positions.count; i++) {
    if (shoulder[i]) uv.setXY(i,uv.getX(i)/weaveScale,uv.getY(i)/weaveScale)
  }
  g.addGroup(0,front,0)
  g.addGroup(front,ids.length-front,1)
  mesh.material=[mesh.material,pearl]
}

const weaveScale = 3.35

export function finishVehicle(group: THREE.Group, compact: boolean, visibility: Uint8Array | undefined, sweep: THREE.Vector2, lighting = true) {
  const maps = new Map<Surface, ReturnType<typeof surfaceMaps>>()
  function mapFor(surface: Surface) {
    let pair = maps.get(surface)
    if (!pair) { pair = surfaceMaps(surface); maps.set(surface, pair) }
    return pair
  }
  const front = group.getObjectByName('wheel-front-left')!.position
  const rear = group.getObjectByName('wheel-rear-left')!.position
  const axles = new THREE.Vector4(front.x, front.z, rear.x, rear.z)
  let pearl: THREE.MeshPhysicalMaterial | undefined, lacquer: THREE.Mesh | undefined
  let offset = 0
  group.traverse(mesh => {
    if (!(mesh instanceof THREE.Mesh)) return
    const g = mesh.geometry
    const pos = g.getAttribute('position')
    const end = offset + pos.count
    const ao = visibility && end <= visibility.length
      ? visibility.subarray(offset, end) : new Uint8Array(pos.count).fill(255)
    g.setAttribute('visibility', new THREE.BufferAttribute(ao, 1, true))
    offset = end
    const m = mesh.material
    if (!(m instanceof THREE.MeshPhysicalMaterial)) return
    if (m.name === 'Pearl ceramic white') pearl=m
    if (m.name === 'Obsidian lacquer') lacquer=mesh
    const surface = finish(m)
    installStudioLighting(m, sweep, compact, axles, lighting)
    if (!surface || compact) return

    // The chassis shares both metal materials. Only change wheel geometry.
    const wheel = mesh.parent?.userData.rollingRadius > 0
    if (surface !== 'paint') surfaceTangents(g, wheel)
    const uv = new Float32Array(pos.count * 2)
    for (let i=0; i<pos.count; i++) {
      const x=pos.getX(i), y=pos.getY(i), z=pos.getZ(i)
      if (wheel) {
        uv[2*i] = Math.atan2(y,x) * 2 / Math.PI
        uv[2*i+1] = 1.45*z + 3.1*Math.hypot(x,y)
      } else {
        const scale = surface === 'carbon' ? weaveScale : 1
        uv[2*i] = (3*x + 1.4*y + 1.1*z)*scale
        uv[2*i+1] = (3*z - 2*y - 1.1*x)*scale
      }
    }
    g.setAttribute('uv',new THREE.BufferAttribute(uv,2))
    const textures = mapFor(surface)
    m.roughnessMap = textures.rough
    m.normalMap = textures.normal
    m.normalScale.setScalar({ rubber: .31, carbon: .19, metal: .048, paint: .095, clear: 0 }[surface])
    if (surface !== 'paint') {
      m.anisotropy = surface === 'carbon' ? .34 : surface === 'metal' ? .32 : .14
      m.anisotropyRotation = surface === 'carbon' ? Math.PI / 4 : 0
    } else {
      const varnish = mapFor('clear')
      m.clearcoatNormalMap = varnish.normal
      m.clearcoatRoughnessMap = varnish.rough
      m.clearcoatNormalScale.setScalar(.065)
    }
  })
  if (lacquer && pearl) paintIntakes(lacquer,pearl)
  return [...maps.values()].flatMap(pair => [pair.normal, pair.rough])
}
