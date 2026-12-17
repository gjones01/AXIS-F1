import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

// The three paint channels belong to the session constructor, never to a driver.
type Livery = [shell: number, stripe: number, nose: number]
const liveries = new Map<string, Livery>([
  ['Alpine', [0x267bff, 0xff86ce, 0xffaddd]],
  ['Aston Martin', [0x008468, 0xc1f12d, 0x0abc93]],
  ['Ferrari', [0xe81220, 0xf7efec, 0xf9cc33]],
  ['Haas F1 Team', [0xf0eff0, 0xbd1328, 0x272932]],
  ['Kick Sauber', [0x65ee20, 0x161919, 0xa1ff48]],
  ['McLaren', [0xff8000, 0x191c23, 0xffb626]],
  ['Mercedes', [0xc0c8ce, 0x00e4c6, 0x141b20]],
  ['Racing Bulls', [0xf8f9fc, 0x304eff, 0xee282a]],
  ['Red Bull Racing', [0x182d65, 0xf31a37, 0xffc928]],
  ['Williams', [0x1759ef, 0x39c6ff, 0xf0f4ff]],
])
const neutral: Livery = [0xb1b7bf, 0x485465, 0xfafafb]
const shell = 0, stripe = 1, nose = 2, carbon = 3, vent = 4, pearl = 5, trim = 6, visor = 7
const radius = .36, frontX = 1.69, rearX = -1.82
type XYZ = [number, number, number]

// The shared chassis stores one swatch address per surface. Changing a team
// only swaps a tiny palette material, with no rebuild or extra draw groups.
function paint(livery: Livery) {
  const bytes = new Uint8Array(8 * 4)
  const palette = [...livery, 0x202229, 0x08090d, 0xf7f5f3, 0x848e9c, 0x16334a]
  palette.forEach((c, i) => bytes.set([c >> 16, c >> 8 & 255, c & 255, 255], 4*i))
  const map = new THREE.DataTexture(bytes, 8, 1)
  map.colorSpace = THREE.SRGBColorSpace
  map.needsUpdate = true
  const material=new THREE.MeshPhysicalMaterial({map,metalness:.22,roughness:.3,
    clearcoat:.64,clearcoatRoughness:.15})
  // Use the same palette coordinate to vary the material response. Bare
  // floor, vents and suspension mustn't reflect like clear-coated paint.
  material.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <roughnessmap_fragment>',`
        float swatch=floor(vMapUv.x*8.);
        float coated=float(swatch<3. || swatch==5. || swatch==7.);
        float roughnessFactor=swatch==4. ? .94 : mix(.52,roughness,coated);
      `)
      .replace('#include <metalnessmap_fragment>',
        'float metalnessFactor=swatch==6. ? .77 : coated*metalness;')
      .replace('#include <lights_physical_fragment>',`
        #include <lights_physical_fragment>
        material.clearcoat*=coated;
      `)
  }
  return material
}

// Closed cross sections from the rear to the nose, measured in metres.
// Each section specifies X, lower and upper height, half-width and lateral centre.
type Section = [number, number, number, number, number?]
function loft(sections: Section[], exponent = .62) {
  const positions: number[] = [], indices: number[] = []
  const edge = (v: number) => Math.sign(v) * Math.pow(Math.abs(v), exponent)
  const count = 12
  sections.forEach(([x, low, high, width, offset = 0], row) => {
    for (let i = 0; i < count; i++) {
      const a = i * Math.PI * 2 / count
      positions.push(x, (low + high + (high - low) * edge(Math.sin(a))) / 2, offset + width * edge(Math.cos(a)))
      if (row) {
        const j = (row - 1) * count + i, k = (row - 1) * count + (i + 1) % count
        indices.push(j,j+count,k, k,j+count,k+count)
      }
    }
  })
  const end = (sections.length-1)*count
  for (let i = 1; i < count-1; i++) indices.push(0,i,i+1, end,end+i+1,end+i)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}

function chassis(overview=false) {
  const pieces: THREE.BufferGeometry[] = []
  function add(g: THREE.BufferGeometry, swatch: number) {
    const uv = new Float32Array(g.getAttribute('position').count * 2)
    for (let i = 0; i < uv.length; i += 2) uv[i] = (swatch+.5)/8
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    pieces.push(g)
  }
  function box(swatch: number, size: XYZ, centre: XYZ, pitch = 0) {
    add(new THREE.BoxGeometry(...size).rotateZ(pitch).translate(...centre), swatch)
  }
  function wing(swatch: number, x: number, y: number, halfSpan: number, chord: number, pitch: number) {
    // Arc the planes rearward outboard. Keep their tips nested in the endplates.
    const plane = new THREE.BoxGeometry(chord,.048,halfSpan*2,1,1,8).rotateZ(pitch)
    const p = plane.getAttribute('position')
    for (let i = 0; i < p.count; i++) {
      const t = Math.abs(p.getZ(i) / halfSpan)
      const sweep = x > 0 ? Math.sin(t*Math.PI) : t*t
      p.setXYZ(i, p.getX(i) - .064*sweep, p.getY(i) + .051*sweep, p.getZ(i))
    }
    plane.computeVertexNormals()
    add(plane.translate(x,y,0), swatch)
  }
  function rod(a: XYZ, b: XYZ, r: number, swatch = carbon) {
    const from = new THREE.Vector3(...a), to = new THREE.Vector3(...b)
    const axis = to.clone().sub(from)
    const length = axis.length()
    const mid = from.lerp(to,.5)
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0), axis.normalize())
    add(new THREE.CylinderGeometry(r,r,length,5,1,true)
      .applyQuaternion(q).translate(mid.x,mid.y,mid.z), swatch)
  }

  function merge() {
    const batch = mergeGeometries(pieces)
    pieces.forEach(piece => piece.dispose())
    return batch
  }
  // A single draw for the entire car when it is less than 20 pixels long.
  if (overview) {
    box(shell,[1.95,.56,1.48],[-.35,.32,0])
    box(shell,[4.3,.5,.51],[-.14,.32,0])
    box(stripe,[2,.1,.19],[-1.19,.62,0])
    box(nose,[.8,.36,.33],[2.12,.25,0])
    box(vent,[.76,.13,.55],[.09,.65,0])
    box(pearl,[.36,.22,.35],[0,.78,0])
    box(shell,[.46,.43,1.4],[-2.46,.81,0])
    box(shell,[.56,.17,1.99],[2.42,.12,0])
    for(const side of [-1,1]) for(const axle of [frontX,rearX])
      box(carbon,[.78,.66,.45],[axle,.33,side*.8])
    return merge()
  }

  // Floor, monocoque, engine cover and air intake.
  add(loft([[-2.47,.07,.2,.49],[-1.47,.055,.12,.56],[-1.2,.055,.12,.96],[.86,.055,.13,.96],[1.17,.08,.14,.26]], .25), carbon)
  add(loft([[-2.435,.147,.345,.19],[-1.46,.1,.49,.36],[-.42,.1,.66,.39],[.5,.11,.62,.38],
    [1.12,.22,.56,.25],[1.73,.27,.47,.16],[2.26,.17,.33,.119],[2.56,.14,.22,.084]]), shell)
  add(loft([[-2.04,.32,.524,.07],[-1.49,.4,.61,.13],[-.84,.47,.93,.22],[-.47,.52,1.04,.17],[-.33,.55,1.01,.14]]), shell)
  box(stripe,[1.48,.104,.058],[-1.3,.75,0],.31)
  add(new THREE.SphereGeometry(1,10,6).scale(.042,.106,.112).translate(-.332,.898,0), vent)
  box(trim,[.18,.053,.3],[-.47,1.04,0])

  // Cockpit recess, driver helmet, visor and three-point halo.
  add(new THREE.SphereGeometry(1,14,6).scale(.493,.114,.269).translate(.07,.6,0),vent)
  add(new THREE.SphereGeometry(.167,12,8).translate(-.038,.715,0),pearl)
  add(new THREE.SphereGeometry(1,10,6).scale(.128,.055,.155).translate(.034,.758,0),visor)
  const halo = new THREE.CatmullRomCurve3([
    [-.32,.605,-.29],[.03,.895,-.29],[.37,.864,-.229],[.5,.849,0],
    [.37,.864,.229],[.03,.895,.29],[-.32,.605,.29],
  ].map(p => new THREE.Vector3(...p)))
  add(new THREE.TubeGeometry(halo,16,.034,6), carbon)
  rod([.5,.85,0],[.55,.605,0],.025)

  for (const s of [-1,1]) {
    add(loft([[-1.72,.18,.29,.072,s*.266],[-1.07,.16,.405,.199,s*.393],
      [-.56,.165,.536,.304,s*.535],[.29,.207,.556,.334,s*.576],[.46,.283,.52,.28,s*.564]],.48), shell)
    add(loft([[-1.1,.289,.322,.027,s*.57],[-.56,.399,.48,.059,s*.797],
      [.26,.424,.494,.065,s*.858],[.418,.427,.496,.046,s*.787]]), stripe)
    box(vent,[.026,.154,.389],[.462,.404,s*.594])
    // Louver openings and dark inset between the spine and sidepod shoulder.
    for (let i = 0; i < 4; i++) {
      box(carbon,[.041,.033,.184],[.155-.112*i,.548-.003*i,s*.583],.023)
    }
    rod([.38,.535,s*.363],[-.68,.5,s*.296],.035)
    rod([.36,.61,s*.235],[.39,.69,s*.61],.018)
    box(stripe,[.103,.079,.205],[.388,.689,s*.627])

    for (const axle of [rearX,frontX]) {
      for (const height of [.27,.394]) {
        for (const side of [-1,1]) {
          const lower = side*axle > 0
          rod([axle+side*.324,lower ? height-.076 : height,s*.051],[axle,height,s*.8],.027)
        }
      }
      rod([axle+.09,.425,s*.078],[axle,.222,s*.72],.023,trim)
    }
    box(carbon,[.107,.686,.053],[-2.37,.54,s*.125],.128)
    box(shell,[.525,.452,.055],[-2.525,.813,s*.558],-.104)
    box(stripe,[.5,.079,.058],[-2.525,.893,s*.557],-.104)
    box(shell,[.574,.193,.043],[2.445,.18,s*.968],-.11)
  }

  // Cascaded wing elements and contrasting tips keep the silhouette readable
  // when the complete car is only a few tens of screen pixels long.
  wing(carbon,-2.39,.862,.558,.357,-.165)
  wing(stripe,-2.29,.898,.558,.117,-.24)
  wing(carbon,2.45,.121,.968,.59,-.113)
  wing(shell,2.245,.222,.968,.18,-.221)
  wing(stripe,2.398,.176,.968,.109,-.188)
  add(loft([[2.17,.222,.364,.122],[2.53,.128,.255,.108],[2.639,.098,.177,.075]]), nose)

  return merge()
}

// Revolve the rim and rounded slick profile around +Z. Alternating wheel cover
// ribs give the rolling spokes a visible phase without any separate spoke draws.
function slick() {
  const profile = [[0,-.52],[.22,-.51],[.307,-.5],[.348,-.422],[radius,-.33],[radius,.33],
    [.348,.422],[.307,.5],[.249,.516],[.232,.518],[.218,.498],[.09,.502],[.057,.536],[0,.536]]
  const g = new THREE.LatheGeometry(profile.map(([r,z]) => new THREE.Vector2(r,z)), 20).rotateX(Math.PI/2)
  const values = [0x151517,0x181819,0x28282a,0x2b2c30,0x242528,0x242528,0x2c2d31,
    0x1d1e22,0x252629,0xa4a8ae,0x303238,0x25272b,0x858990,0x222328]
  const colors: number[] = []
  const c = new THREE.Color()
  for (let i = 0; i <= 20; i++) values.forEach((value,j) => {
    c.setHex((j === 10 || j === 11) && i % 4 === 0 ? 0x696c71 : value)
    colors.push(c.r,c.g,c.b)
  })
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors,3))
  return g
}

function footprint() {
  const pixels = new Uint8Array(96*42*4)
  const shade = (u: number, v: number) => Math.exp(-u*u - v*v)
  for (let i=0; i<96*42; i++) {
    const x = (i%96+.5)/15-3.2, z = Math.abs((Math.floor(i/96)+.5)/15-1.4)
    const tyre = shade((x-(x<0 ? rearX : frontX))/.265,(z-.8)/.231)
    const chassis = shade(x/2.15,z/.796)
    const wing = shade((x-2.44)/.37,z/.834)
    const feather = 1 - THREE.MathUtils.smoothstep(Math.max(Math.abs(x)/3.2,z/1.4),.75,1)
    pixels[4*i+3] = Math.round(235*feather*Math.min(1,tyre+chassis+.55*wing))
  }
  const map = new THREE.DataTexture(pixels,96,42)
  map.minFilter = map.magFilter = THREE.LinearFilter
  map.needsUpdate = true
  return map
}

export function createMiniatures() {
  const body = chassis(), plan = chassis(true), wheel = slick()
  const rubber = new THREE.MeshStandardMaterial({vertexColors:true,roughness:.74,envMapIntensity:.42})
  // The flap rotates around its trailing edge. Reuse the body paint.
  const flapGeometry=new THREE.BoxGeometry(.294,.042,1.06).translate(.147,0,0)
  const uv=flapGeometry.getAttribute('uv')
  for(let i=0;i<uv.count;i++) uv.setXY(i,(shell+.5)/8,0)
  const base = new THREE.PlaneGeometry(6.4,2.8).rotateX(-Math.PI/2)
  const shadow = new THREE.MeshBasicMaterial({ map: footprint(), transparent:true, depthWrite:false, toneMapped:false })
  const paints = new Map<Livery, THREE.MeshStandardMaterial>()
  function finish(livery: Livery) {
    let material = paints.get(livery)
    if (!material) { material = paint(livery); paints.set(livery,material) }
    return material
  }
  function model() {
    const group = new THREE.Group()
    const frame = new THREE.Mesh(body,finish(neutral))
    const wheels = new THREE.InstancedMesh(wheel,rubber,4)
    wheels.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    const contact = new THREE.Mesh(base,shadow)
    contact.position.y = .008
    const flap=new THREE.Mesh(flapGeometry,frame.material)
    flap.name='rear-wing-flap'
    flap.position.set(-2.74,1.051,0)
    flap.rotation.z=-.61
    frame.castShadow=wheels.castShadow=flap.castShadow=true
    group.add(contact,frame,wheels,flap)

    const matrix = new THREE.Matrix4(), scale = new THREE.Vector3()
    const turn = new THREE.Euler(0,0,0,'YXZ')
    // Reconstruct from absolute travel so pause, seek and restart have no drift.
    function pose(distanceMetres: number, steerRadians: number) {
      if (!Number.isFinite(distanceMetres) || !Number.isFinite(steerRadians)) return
      const phase = -distanceMetres / radius % (2*Math.PI)
      for (let i=0; i<4; i++) {
        const front = i<2, side = i%2 ? 1 : -1, width = front ? .31 : .394
        turn.set(0,(front ? steerRadians : 0) + (side<0 ? Math.PI : 0),phase*side)
        matrix.makeRotationFromEuler(turn).scale(scale.set(1,1,width))
        matrix.setPosition(front ? frontX : rearX,radius,side*(.99-width/2))
        wheels.setMatrixAt(i,matrix)
      }
      wheels.instanceMatrix.needsUpdate = true
    }
    pose(0,0)
    function setTeam(name: string) {
      frame.material = flap.material = finish(liveries.get(name) ?? neutral)
    }
    function setOverview(overview: boolean) {
      frame.geometry = overview ? plan : body
      wheels.visible = flap.visible = !overview
    }
    return { group, pose, setTeam, setOverview, wheels, flap }
  }
  const cars = [model(),model()]
  function dispose() {
    cars.forEach(car => car.wheels.dispose())
    body.dispose(); plan.dispose(); wheel.dispose(); base.dispose(); flapGeometry.dispose()
    shadow.map?.dispose(); shadow.dispose(); rubber.dispose()
    paints.forEach(material => { material.map?.dispose(); material.dispose() })
  }
  return { cars,dispose }
}
