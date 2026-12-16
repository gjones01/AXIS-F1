// Run from frontend with node tools/bake-visibility.mjs after exporting either vehicle.
// Trace the decoded (quantized) mesh so the byte order matches the shipped Draco LOD.
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInThisContext } from 'node:vm'
import { BufferAttribute, BufferGeometry, DoubleSide, Ray, Vector3 } from 'three'
import { MeshBVH } from 'three-mesh-bvh'

const require = createRequire(import.meta.url)
const decoderRoot = 'three/examples/jsm/libs/draco/gltf/'
// Three ships the decoder as a classic worker script, without an ESM export.
const wrapper = readFileSync(require.resolve(decoderRoot + 'draco_wasm_wrapper.js'), 'utf8')
const createDecoder = runInThisContext('(function(require, __dirname){' + wrapper + '\nreturn DracoDecoderModule;})')
const draco = await createDecoder(require, '.')({
  wasmBinary: readFileSync(require.resolve(decoderRoot + 'draco_decoder.wasm')),
})
const decoder = new draco.Decoder()

function decode(name) {
  const bytes = readFileSync('public/' + name + '.glb')
  const end = 20 + bytes.readUInt32LE(12)
  const gltf = JSON.parse(bytes.subarray(20, end))
  const vertices = [], normals = [], triangles = []
  for (const node of gltf.nodes) {
    const translation = new Vector3().fromArray(node.translation ?? [0, 0, 0])
    for (const primitive of gltf.meshes[node.mesh].primitives) {
      const compressed = primitive.extensions.KHR_draco_mesh_compression
      const view = gltf.bufferViews[compressed.bufferView]
      const start = end + 8 + (view.byteOffset ?? 0)
      const mesh = new draco.Mesh()
      const buffer = new draco.DecoderBuffer()
      buffer.Init(new Int8Array(bytes.buffer, bytes.byteOffset + start, view.byteLength), view.byteLength)
      if (!decoder.DecodeBufferToMesh(buffer, mesh).ok()) throw Error('Cannot decode ' + name)
      const face = new draco.DracoInt32Array()
      const base = vertices.length / 3
      for (let i = 0; i < mesh.num_faces(); i++) {
        decoder.GetFaceFromMesh(mesh, i, face)
        for (let j = 0; j < 3; j++) triangles.push(base + face.GetValue(j))
      }
      for (const channel of ['POSITION', 'NORMAL']) {
        const attribute = decoder.GetAttributeByUniqueId(mesh, compressed.attributes[channel])
        const data = new draco.DracoFloat32Array()
        decoder.GetAttributeFloatForAllPoints(mesh, attribute, data)
        for (let i = 0; i < data.size(); i++) {
          if (channel === 'POSITION') vertices.push(data.GetValue(i) + translation.getComponent(i % 3))
          else normals.push(data.GetValue(i))
        }
        draco.destroy(data)
      }
      draco.destroy(face)
      draco.destroy(buffer)
      draco.destroy(mesh)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(vertices), 3))
  geometry.setIndex(triangles)
  return { bvh: new MeshBVH(geometry), vertices, normals }
}

// Cosine-weighted Fibonacci hemisphere. A small origin bias clears quantization noise.
const ray = new Ray(), tangent = new Vector3(), bitangent = new Vector3()
const samples = Array.from({ length: 48 }, (_, i) => {
  const r = Math.sqrt((i + .5) / 48), angle = i * 2.39996323
  return new Vector3(r * Math.cos(angle), r * Math.sin(angle), Math.sqrt(1 - r*r))
})
function visibility(bvh, p, n, range) {
  tangent.set(0, 1, 0)
  if (Math.abs(n.y) > .97) tangent.set(1, 0, 0)
  tangent.cross(n).normalize()
  bitangent.crossVectors(n, tangent)
  ray.origin.copy(p).addScaledVector(n, .002)
  let blocked = 0
  for (const sample of samples) {
    ray.direction.copy(n).multiplyScalar(sample.z)
      .addScaledVector(tangent, sample.x).addScaledVector(bitangent, sample.y)
    const hit = bvh.raycastFirst(ray, DoubleSide, .001, range)
    if (hit) blocked += (1 - hit.distance / range) ** 2
  }
  return Math.round(255 * (1 - blocked / samples.length))
}

const p = new Vector3(), n = new Vector3()
for (const name of ['vehicle-compact', 'vehicle']) {
  const { bvh, vertices, normals } = decode(name)
  const bytes = new Uint8Array(vertices.length / 3)
  for (let i = 0; i < bytes.length; i++) {
    p.fromArray(vertices, 3*i)
    n.fromArray(normals, 3*i).normalize()
    bytes[i] = visibility(bvh, p, n, .62)
  }
  writeFileSync('src/' + name + '-ao.bin', bytes)
  console.log(name, bytes.length, 'vertices')
  if (name === 'vehicle') {
    const floor = new Uint8Array(256 * 128)
    n.set(0, 1, 0)
    for (let i = 0; i < floor.length; i++) {
      p.set(((i % 256 + .5) / 256 - .5) * 7, 0, ((Math.floor(i / 256) + .5) / 128 - .5) * 3.5)
      floor[i] = visibility(bvh, p, n, 1.65)
    }
    writeFileSync('src/road-ao.bin', floor)
  }
}
draco.destroy(decoder)
