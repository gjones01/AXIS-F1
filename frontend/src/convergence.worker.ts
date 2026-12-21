// The source buffers come from a structured clone, so the renderer always
// retains its own attributes. Only the compact destination buffers transfer.
export interface Surface {
  positions: Float32Array
  normals: Float32Array
  index?: Uint32Array | Uint16Array | Uint8Array
  matrix: number[]
  normalMatrix: number[]
  groups: { start: number; end: number; kind: number }[]
}

export interface Samples {
  targets: Float32Array
  traits: Int8Array
}

function sample(parts: Surface[], count: number): Samples {
  let seed = 0xa815f1
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 0x100000000)
  const targets = new Float32Array(3 * count)
  const traits = new Int8Array(4 * count)

  // Measure world-space area after applying each occurrence's complete GLB
  // transform. Keeping the local attributes intact handles instanced buffers.
  let total = 0
  const runs = parts.flatMap(({ positions, normals, index, matrix: m, normalMatrix, groups }) => {
    const p = new Float32Array(positions.length)
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i], y = positions[i+1], z = positions[i+2]
      p[i] = m[0]*x + m[4]*y + m[8]*z + m[12]
      p[i+1] = m[1]*x + m[5]*y + m[9]*z + m[13]
      p[i+2] = m[2]*x + m[6]*y + m[10]*z + m[14]
    }
    return groups.map(({ start, end, kind }) => {
      const sums = new Float64Array(Math.floor((end - start) / 3))
      for (let t = 0, i = start; t < sums.length; t++, i += 3) {
        const a = 3*(index ? index[i] : i)
        const b = 3*(index ? index[i+1] : i+1)
        const c = 3*(index ? index[i+2] : i+2)
        const x = p[b]-p[a], y = p[b+1]-p[a+1], z = p[b+2]-p[a+2]
        const u = p[c]-p[a], v = p[c+1]-p[a+1], w = p[c+2]-p[a+2]
        const cx = y*w-z*v, cy = z*u-x*w, cz = x*v-y*u
        total += Math.sqrt(cx*cx + cy*cy + cz*cz)
        sums[t] = total
      }
      return { p, normals, index, normalMatrix, start, kind, sums }
    })
  })
  if (!(total > 0) || !Number.isFinite(total)) throw Error('Cannot sample car surface')

  // One stratified pass over the distribution gives O(triangles + samples)
  // work. Shuffle slots so reducing drawRange preserves the whole silhouette.
  const slots = new Uint32Array(count)
  for (let i = 0; i < count; i++) {
    const j = Math.floor(random() * (i + 1))
    slots[i] = slots[j]
    slots[j] = i
  }
  let k = 0
  for (const { p, normals: n, index, normalMatrix: m, start, kind, sums } of runs) {
    for (let t = 0, i = start; t < sums.length; t++, i += 3) {
      while (k < count && ((k + 0.5) / count) * total < sums[t]) {
        const a = 3*(index ? index[i] : i)
        const b = 3*(index ? index[i+1] : i+1)
        const c = 3*(index ? index[i+2] : i+2)
        let u = random(), v = random()
        if (u + v > 1) { u = 1 - u; v = 1 - v }
        const w = 1-u-v, slot = slots[k++]
        for (let j = 0; j < 3; j++) {
          targets[3*slot+j] = u*p[a+j] + v*p[b+j] + w*p[c+j]
        }
        const x = u*n[a] + v*n[b] + w*n[c]
        const y = u*n[a+1] + v*n[b+1] + w*n[c+1]
        const z = u*n[a+2] + v*n[b+2] + w*n[c+2]
        const nx = m[0]*x + m[3]*y + m[6]*z
        const ny = m[1]*x + m[4]*y + m[7]*z
        const nz = m[2]*x + m[5]*y + m[8]*z
        const scale = 127 / (Math.sqrt(nx*nx + ny*ny + nz*nz) || 1)
        traits[4*slot] = Math.round(nx * scale)
        traits[4*slot+1] = Math.round(ny * scale)
        traits[4*slot+2] = Math.round(nz * scale)
        traits[4*slot+3] = kind
      }
    }
  }
  return { targets, traits }
}

self.onmessage = ({ data }: MessageEvent<{ parts: Surface[]; count: number }>) => {
  const result = sample(data.parts, data.count)
  self.postMessage(result, { transfer: [result.targets.buffer, result.traits.buffer] })
}
