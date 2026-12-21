import assert from 'node:assert/strict'
import test from 'node:test'
import { Matrix3, Matrix4 } from 'three'

// Exercise the actual worker message boundary with a pair of known triangles.
const worker = {}
globalThis.self = worker
await import('../src/convergence.worker.ts')

function face(x, width, kind) {
  const matrix = new Matrix4().makeScale(width, 1, 1).setPosition(x, 2, 3)
  return {
    positions: new Float32Array([0,0,0, 1,0,0, 0,1,0]),
    normals: new Float32Array([1,1,0, 1,1,0, 1,1,0]),
    index: new Uint16Array([0,1,2]),
    groups: [{ start: 0, end: 3, kind }],
    matrix: matrix.toArray(),
    normalMatrix: new Matrix3().getNormalMatrix(matrix).toArray(),
  }
}

function sample(parts, count) {
  let result
  worker.postMessage = (data, options) => { result = structuredClone(data, options) }
  worker.onmessage({data:{parts,count}})
  return result
}

test('material and wheel groups receive samples proportional to transformed area', () => {
  const parts = [face(0,1,3), face(10,3,-1)]
  const {targets, traits} = sample(parts, 400)
  let wheels = 0
  for (let i=0; i<400; i++) {
    const wheel = traits[4*i+3] === -1
    if (wheel) wheels++
    else assert.equal(traits[4*i+3], 3)
    const u = (targets[3*i] - (wheel ? 10 : 0)) / (wheel ? 3 : 1)
    const v = targets[3*i+1] - 2
    assert.ok(u>=0 && v>=0 && u+v<=1.000001)
    assert.equal(targets[3*i+2], 3)
    assert.ok(Math.abs(traits[4*i+1]/traits[4*i] - (wheel ? 3 : 1)) < .05)
  }
  assert.equal(wheels, 300)
  assert.deepEqual(sample(parts,400), {targets, traits})
})

test('non-indexed material ranges respect the requested faces and reject empty surfaces', () => {
  const part = face(0,1,3)
  part.index = undefined
  part.positions = new Float32Array([...part.positions, 4,0,0, 5,0,0, 4,1,0])
  part.normals = new Float32Array([...part.normals,...part.normals])
  part.groups = [{ start: 3, end: 6, kind: 4 }]
  const {targets} = sample([part],100)
  for(let i=0;i<targets.length;i+=3) assert.ok(targets[i]>=4)
  assert.throws(()=>sample([face(0,0,1)],10), /surface/)
})
