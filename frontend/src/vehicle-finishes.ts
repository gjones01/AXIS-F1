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
    const over = (Math.floor(x / 16) + Math.floor(y / 16)) % 4 < 2
    const twill = (over ? -warp : -weft) * .52 + .17 * Math.sin(2 * (u + v))
    const i = y * size + x
    switch (kind) {
      case 'carbon': height[i] = twill + .075 * grain; break
      case 'metal': height[i] = .32 * Math.sin(47 * v) + .11 * grain; break
      case 'rubber': height[i] = .26 * Math.sin(19 * v + .7 * Math.sin(3 * u)) + .8 * grain; break
      case 'clear': height[i] = .4 * Math.sin(6*u + Math.sin(v)) * Math.sin(7*v) + .2 * grain; break
      case 'paint': height[i] = .52 * grain; break
    }
    roughness[4*i+1] = 214 + Math.round(48 * height[i])
    roughness[4*i+3] = 255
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
    case 'Obsidian lacquer': {
      const pearl = m.name === 'Pearl ceramic white'
      if (pearl) m.color.setRGB(.54,.56,.58)
      else m.color.setScalar(.005)
      m.metalness = pearl ? .06 : .015
      m.ior = 1.5
      m.specularIntensity = pearl ? .64 : .84
      m.roughness = pearl ? .42 : .34
      m.clearcoat = .94
      m.clearcoatRoughness = pearl ? .155 : .125
      return 'paint'
    }
    case 'Satin carbon composite':
      m.color.setRGB(.012,.013,.015)
      m.ior = 1.49
      m.metalness = 0
      m.roughness = .54
      m.clearcoat = .14
      m.clearcoatRoughness = .29
      return 'carbon'
    case 'Cockpit upholstery':
      m.roughness = .96
      m.specularIntensity = .28
      return 'carbon'
    case 'Scrubbed slick rubber':
      m.color.setRGB(.021,.0215,.022)
      m.ior = 1.48
      m.specularIntensity = .86
      m.roughness = .70
      return 'rubber'
    case 'Graphite alloy':
    case 'Machined titanium':
      m.metalness = .92
      m.roughness = m.name === 'Graphite alloy' ? .6 : .5
      return 'metal'
    default:
      return
  }
}

export function finishVehicle(group: THREE.Group, compact: boolean, visibility: Uint8Array | undefined, sweep: THREE.Vector2) {
  const maps = new Map<Surface, ReturnType<typeof surfaceMaps>>()
  function mapFor(surface: Surface) {
    let pair = maps.get(surface)
    if (!pair) { pair = surfaceMaps(surface); maps.set(surface, pair) }
    return pair
  }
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
    const surface = finish(m)
    installStudioLighting(m, sweep, !compact && (surface === 'paint' || surface === 'carbon'))
    if (!surface || compact) return

    const uv = new Float32Array(pos.count * 2)
    for (let i=0; i<pos.count; i++) {
      const x=pos.getX(i), y=pos.getY(i), z=pos.getZ(i)
      if (surface === 'rubber') {
        uv[2*i] = Math.atan2(y,x) * 3 / Math.PI
        uv[2*i+1] = 2.2*z + 2.3*Math.hypot(x,y)
      } else {
        uv[2*i] = 3*x + 1.4*y + 1.1*z
        uv[2*i+1] = 3*z - 2*y - 1.1*x
      }
    }
    g.setAttribute('uv',new THREE.BufferAttribute(uv,2))
    const textures = mapFor(surface)
    m.roughnessMap = textures.rough
    m.normalMap = textures.normal
    m.normalScale.setScalar({ rubber: .48, carbon: .19, metal: .048, paint: .038, clear: 0 }[surface])
    if (surface !== 'paint') {
      m.anisotropy = surface === 'carbon' ? .44 : surface === 'metal' ? .32 : .14
      m.anisotropyRotation = surface === 'carbon' ? Math.PI / 4 : 0
    } else {
      const varnish = mapFor('clear')
      m.clearcoatNormalMap = varnish.normal
      m.clearcoatRoughnessMap = varnish.rough
      m.clearcoatNormalScale.setScalar(.053)
    }
  })
  return [...maps.values()].flatMap(pair => [pair.normal, pair.rough])
}
