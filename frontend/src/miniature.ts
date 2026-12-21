import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Series } from './api'
import { wheelMotion } from './wheel-motion'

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
  ['Red Bull Racing', [0x182958, 0xff1b36, 0xffc425]],
  ['Williams', [0x1759ef, 0x39c6ff, 0xf0f4ff]],
])
const neutral: Livery = [0xb1b7bf, 0x485465, 0xfafafb]
const shell = 0, stripe = 1, nose = 2, carbon = 3, vent = 4, pearl = 5, trim = 6, visor = 7
const marker = 8, cameraPod = 9, paintCount = 10
const radius = .36, frontX = 1.69, rearX = -1.82
type XYZ = [number, number, number]

// The shared chassis stores one swatch address per surface. Changing a team
// only swaps a tiny palette material, with no rebuild or extra draw groups.
function paletteFor(livery: Livery, role: number) {
  // Helmet and on-board camera repeat the lap key even for two teammates.
  return [...livery, 0x181a1d, 0x050608, 0xf7f5f3, 0xa9b3bd, 0x153358,
    role ? 0xff8615 : 0x289afa, role ? 0xffb137 : 0x5ebfff]
}
function paint(livery: Livery, role: number) {
  const bytes = new Uint8Array(paintCount * 4)
  const palette = paletteFor(livery,role)
  palette.forEach((c, i) => bytes.set([c >> 16, c >> 8 & 255, c & 255, 255], 4*i))
  const map = new THREE.DataTexture(bytes, paintCount, 1)
  map.colorSpace = THREE.SRGBColorSpace
  map.needsUpdate = true
  const material=new THREE.MeshPhysicalMaterial({map,metalness:.18,roughness:.34,
    clearcoat:.86,clearcoatRoughness:.137})
  // Use the same palette coordinate to vary the material response. Bare
  // floor, vents and suspension mustn't reflect like clear-coated paint.
  material.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <roughnessmap_fragment>',`
        float swatch=floor(vMapUv.x*${paintCount}.);
        float coated=float(swatch<3. || swatch==5. || swatch>=7.);
        float roughnessFactor=swatch==4. ? .96 : swatch==6. ? .41 : swatch==7. ? .16 : mix(.51,roughness,coated);
      `)
      .replace('#include <metalnessmap_fragment>',
        'float metalnessFactor=swatch==6. ? .83 : swatch==7. ? .46 : coated*metalness;')
      .replace('#include <lights_physical_fragment>',`
        #include <lights_physical_fragment>
        material.clearcoat*=swatch==3. ? .16 : coated;
        if(swatch==3.)material.clearcoatRoughness=max(.29,material.clearcoatRoughness);
        if(swatch==3. || swatch==4.)material.specularColor*=.48;
      `)
      .replace('#include <aomap_fragment>',`
        #include <aomap_fragment>
        // The lower body and underside of the wing have little sky visibility.
        float up=inverseTransformDirection(normal,viewMatrix).y;
        float skyAccess=mix(.36,1.,smoothstep(-1.,.48,up))*vMapUv.y;
        reflectedLight.indirectDiffuse*=skyAccess;
        reflectedLight.indirectSpecular*=skyAccess;
        clearcoatSpecularIndirect*=skyAccess;
      `)
  }
  return material
}

// Closed cross sections from the rear to the nose, measured in metres.
// Each section specifies X, lower and upper height, half-width and lateral centre.
type Section = [number, number, number, number, number?]
function loft(sections: Section[], exponent = .62, count = 12) {
  const positions: number[] = [], indices: number[] = []
  const edge = (v: number) => Math.sign(v) * Math.pow(Math.abs(v), exponent)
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

function chassis(overview=false, compact=false, frozen=false) {
  const pieces: THREE.BufferGeometry[] = []
  function add(g: THREE.BufferGeometry, swatch: number) {
    const pos=g.getAttribute('position')
    const uv = new Float32Array(pos.count * 2)
    for (let i=0; i<pos.count; i++) {
      uv[2*i] = (swatch+.5)/paintCount
      uv[2*i+1] = .53+.47*THREE.MathUtils.smoothstep(pos.getY(i),.02,.53)
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    pieces.push(g)
  }
  function box(swatch: number, size: XYZ, centre: XYZ, pitch = 0) {
    add(new THREE.BoxGeometry(...size).rotateZ(pitch).translate(...centre), swatch)
  }
  function wing(swatch: number, x: number, y: number, halfSpan: number, chord: number, pitch: number) {
    // Arc the planes rearward outboard. Keep their tips nested in the endplates.
    const plane = new THREE.BoxGeometry(chord,.047,halfSpan*2,compact?1:3,1,8)
    const p = plane.getAttribute('position')
    for (let i = 0; i < p.count; i++) {
      const t = Math.abs(p.getZ(i) / halfSpan)
      const sweep = x > 0 ? Math.sin(t*Math.PI) : t*t
      const k=p.getX(i)/chord+.5
      const camber=chord*.054*(1.-4.*(k-.5)*(k-.5))
      p.setXYZ(i, p.getX(i) - .064*sweep, p.getY(i)*(.55+.45*k) + .051*sweep - camber, p.getZ(i))
    }
    plane.rotateZ(pitch)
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
    box(marker,[.42,.22,.41],[0,.78,0])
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
  add(loft([[-2.04,.32,.524,.07],[-1.49,.4,.61,.13],[-1.12,.42,.774,.175],[-.84,.47,.93,.22],[-.47,.52,1.04,.17],[-.33,.55,1.01,.14]],.76,compact?12:20), shell)
  add(loft([[-1.94,.51,.66,.013],[-1.42,.55,.787,.02],[-.87,.793,.976,.021],[-.55,.929,1.03,.018]],.27,8),stripe)
  add(new THREE.SphereGeometry(1,10,6).scale(.042,.106,.112).translate(-.332,.898,0), vent)
  box(carbon,[.14,.084,.084],[-.49,1.052,0])
  box(cameraPod,[.166,.081,.362],[-.49,1.125,0])
  if(!compact){
    box(vent,[.036,.059,.167],[-.402,1.125,0])
    add(loft([[.846,.551,.594,.052],[1.14,.539,.567,.061],
      [1.722,.447,.477,.03],[2.175,.315,.357,.018]],.27,8),stripe)
    // Exhaust shroud, rear light housing and stepped diffuser fences.
    add(new THREE.CylinderGeometry(.077,.093,.26,12).rotateZ(Math.PI/2).translate(-2.26,.419,0),trim)
    add(new THREE.CircleGeometry(.064,12).rotateY(-Math.PI/2).translate(-2.393,.419,0),vent)
    for(const z of [-.46,-.23,0,.23,.46])box(carbon,[.58,.122,.031],[-2.215,.142,z],-.217)
    box(vent,[.087,.186,.122],[-2.457,.24,0])
  }

  // Cockpit recess, driver helmet, visor and three-point halo.
  add(new THREE.SphereGeometry(1,14,6).scale(.493,.114,.269).translate(.07,.6,0),vent)
  add(new THREE.SphereGeometry(.189,compact?12:20,10).translate(-.043,.749,0),marker)
  add(new THREE.SphereGeometry(1,14,8).scale(.148,.07,.18).translate(.053,.799,0),visor)
  if(!compact){
    add(new THREE.SphereGeometry(1,12,6).scale(.151,.042,.05).translate(-.061,.899,0),pearl)
    rod([.107,.622,-.19],[.107,.622,.19],.032,trim)
  }
  const halo = new THREE.CatmullRomCurve3([
    [-.32,.605,-.29],[.03,.895,-.29],[.37,.864,-.229],[.5,.849,0],
    [.37,.864,.229],[.03,.895,.29],[-.32,.605,.29],
  ].map(p => new THREE.Vector3(...p)))
  add(new THREE.TubeGeometry(halo,compact?16:24,.042,compact?6:8), carbon)
  rod([.5,.85,0],[.55,.605,0],.031)

  for (const s of [-1,1]) {
    add(loft([[-1.72,.18,.29,.072,s*.266],[-1.07,.16,.405,.199,s*.393],
      [-.76,.165,.489,.277,s*.483],[-.56,.165,.536,.304,s*.535],
      [-.175,.175,.575,.332,s*.572],[.29,.207,.556,.334,s*.576],
      [.46,.283,.52,.28,s*.564]],.54,compact?12:20), shell)
    add(loft([[-1.1,.289,.322,.027,s*.57],[-.56,.399,.48,.059,s*.797],
      [.26,.424,.494,.065,s*.858],[.418,.427,.496,.046,s*.787]]), stripe)
    box(vent,[.026,.154,.389],[.462,.404,s*.594])
    // Louver openings and dark inset between the spine and sidepod shoulder.
    for (let i = 0; i < 5; i++) {
      box(carbon,[.057,.025,.192],[.151-.111*i,.563-.004*Math.abs(3-i),s*.587],.18)
    }
    if(!compact){
      // Floor lips and sidepod undercuts catch the light as the car turns.
      add(loft([[-1.38,.098,.184,.025,s*.669],[-.947,.096,.179,.039,s*.87],
        [-.42,.1,.18,.038,s*.933],[.681,.094,.136,.03,s*.93]],.3,8),carbon)
      box(stripe,[.82,.041,.045],[.043,.134,s*.947])
      rod([.16,.587,s*.289],[.28,.652,s*.632],.024)
      box(visor,[.028,.056,.155],[.33,.689,s*.627])
      rod([.388,.639,s*.624],[.415,.498,s*.705],.016)
      box(carbon,[.4,.11,.041],[2.413,.149,s*.812],-.108)
      box(stripe,[.455,.055,.055],[2.427,.198,s*.969],-.09)
      box(carbon,[.46,.189,.049],[-2.503,.727,s*.56],-.119)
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
    add(loft([[-2.799,.754,1.043,.019,s*.561],[-2.639,.649,1.053,.029,s*.563],
      [-2.363,.559,.965,.027,s*.559],[-2.235,.83,.908,.015,s*.549]],.37,8),shell)
    box(stripe,[.448,.078,.063],[-2.523,.887,s*.557],-.104)
    box(shell,[.574,.193,.043],[2.445,.18,s*.968],-.11)
  }

  // Cascaded wing elements and contrasting tips keep the silhouette readable
  // when the complete car is only a few tens of screen pixels long.
  wing(carbon,-2.39,.862,.558,.357,-.165)
  wing(stripe,-2.29,.898,.558,.117,-.24)
  wing(carbon,2.45,.121,.968,.59,-.113)
  wing(shell,2.221,.222,.968,.17,-.221)
  if(!compact){
    wing(carbon,2.116,.272,.912,.104,-.325)
    wing(carbon,-2.314,.483,.465,.191,-.245)
  }
  wing(stripe,2.398,.176,.968,.109,-.188)
  add(loft([[2.17,.222,.364,.122],[2.53,.128,.255,.108],[2.639,.098,.177,.075]]), nose)

  // Time slices share a single static mesh, including the tires. The
  // moving cars still draw their independently animated wheels and flap.
  if(frozen) {
    for (const side of [-1,1]) for(const axle of [frontX,rearX]) {
      const width=axle===frontX?.31:.394
      add(new THREE.CylinderGeometry(radius,radius,width,12).rotateX(Math.PI/2)
        .translate(axle,radius,side*(.99-width/2)),carbon)
      add(new THREE.CylinderGeometry(.22,.22,.02,10).rotateX(Math.PI/2)
        .translate(axle,radius,side*.99),trim)
    }
    box(shell,[.29,.055,1.06],[-2.59,.99,0])
  }
  return merge()
}

export function ghostBody(detailed:boolean) {
  return chassis(!detailed,true,true)
}

export function ghostPalette(team:string,role:number) {
  return paletteFor(liveries.get(team) ?? neutral,role).map(hex=>new THREE.Color(hex))
}

// One revolved mesh with an inboard brake ring and outboard cover. The
// remaining channels hold metal, rotor and spoke masks for all four wheels.
function slick(compact:boolean) {
  const profile = [
    [0,-.52,0x181819,1],[.11,-.525,0x4c4c50,1],[.17,-.527,0x565557,1,1],
    [.22,-.51,0x252729,1],[.307,-.5,0x222226],[.348,-.422,0x28292d],
    [radius,-.33,0x18191a],[radius,.33,0x1d1d1f],[.35,.412,0x2b2b30],
    [.308,.5,0x1c1c22],[.256,.516,0x171819],[.235,.518,0xa6aebb,1],
    [.22,.483,0x36383a,1],[.188,.476,0x1a1b22,1,1],[.119,.49,0x25272b,1,.15],
    [.073,.505,0x37383d,1],[.056,.536,0xa4a6af,1],[0,.536,0x171719,1]
  ]
  const count=compact?16:28
  const g = new THREE.LatheGeometry(profile.map(([r,z]) => new THREE.Vector2(r,z)), count).rotateX(Math.PI/2)
  const colors:number[] = [], masks:number[] = []
  const c = new THREE.Color()
  for (let i = 0; i <= count; i++) profile.forEach(([, ,value,metal=0,disc=0],j) => {
    c.setHex(value)
    colors.push(c.r,c.g,c.b)
    masks.push(metal,disc,j>=12 && j<=14 && i%4===0 ? 1 : 0)
  })
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors,3))
  g.setAttribute('surface',new THREE.Float32BufferAttribute(masks,3))
  return g
}

function wheelFinish() {
  const material = new THREE.MeshStandardMaterial({vertexColors:true,envMapIntensity:.61})
  const braking={value:0}, blur={value:0}
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,{braking,blur})
    shader.vertexShader='attribute vec3 surface; varying vec3 vSurface;\n'+shader.vertexShader
      .replace('#include <begin_vertex>','#include <begin_vertex>\nvSurface=surface;')
    shader.fragmentShader='uniform float braking,blur; varying vec3 vSurface;\n'+shader.fragmentShader
      .replace('#include <color_fragment>',`
        #include <color_fragment>
        // At speed integrate the fine spokes towards their angular mean.
        float ribs=mix(vSurface.z,.25*vSurface.x,blur);
        diffuseColor.rgb+=vec3(.113,.122,.132)*ribs;
      `)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(.78,.39,vSurface.x);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=.82*vSurface.x;')
      .replace('#include <emissivemap_fragment>',`
        #include <emissivemap_fragment>
        totalEmissiveRadiance+=vec3(.94,.074,.008)*vSurface.y*braking;
      `)
  }
  return {material,braking,blur}
}

function footprint() {
  const pixels = new Uint8Array(96*42*4)
  const shade = (u: number, v: number) => Math.exp(-u*u - v*v)
  for (let i=0; i<96*42; i++) {
    const x = (i%96+.5)/15-3.2, z = Math.abs((Math.floor(i/96)+.5)/15-1.4)
    const tyre = 1.22*shade((x-(x<0 ? rearX : frontX))/.322,(z-.8)/.233)
    const chassis = 1.15*shade((x+.28)/1.64,z/.797)+.31*shade(x/2,z/.28)
    const wing = shade((x-2.44)/.37,z/.834)+.68*shade((x+2.36)/.47,z/.558)
    const feather = 1 - THREE.MathUtils.smoothstep(Math.max(Math.abs(x)/3.2,z/1.4),.75,1)
    pixels[4*i+3] = Math.round(235*feather*Math.min(1,tyre+chassis+.55*wing))
  }
  const map = new THREE.DataTexture(pixels,96,42)
  map.minFilter = map.magFilter = THREE.LinearFilter
  map.needsUpdate = true
  return map
}

export function createMiniatures(telemetry: Series[] = [], compact=false) {
  const body = chassis(false,compact), plan = chassis(true), wheel = slick(compact)
  // The flap rotates around its trailing edge. Reuse the body paint.
  const flapGeometry=new THREE.BoxGeometry(.294,.042,1.06).translate(.147,0,0)
  const uv=flapGeometry.getAttribute('uv')
  for(let i=0;i<uv.count;i++) uv.setXY(i,(shell+.5)/paintCount,1)
  const base = new THREE.PlaneGeometry(6.4,2.8).rotateX(-Math.PI/2)
  const shadow = new THREE.MeshBasicMaterial({ map: footprint(), transparent:true, depthWrite:false, toneMapped:false })
  function model(role:number) {
    const motion=telemetry[role] && wheelMotion(telemetry[role])
    const group = new THREE.Group()
    const frame = new THREE.Mesh(body,paint(neutral,role))
    const finish=wheelFinish()
    const wheels = new THREE.InstancedMesh(wheel,finish.material,4)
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
    function pose(distanceMetres: number, steerRadians: number, time?: number) {
      if (!Number.isFinite(distanceMetres) || !Number.isFinite(steerRadians)) return
      const state=motion?.(time ?? NaN)
      const phase = -(state?.distance ?? distanceMetres) / radius % (2*Math.PI)
      finish.braking.value=state?.glow ?? 0
      finish.blur.value=THREE.MathUtils.smoothstep(state?.speed ?? 0,26,112)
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
      const team=liveries.get(name) ?? neutral
      const map=frame.material.map!
      team.forEach((value,i)=>map.image.data.set([value>>16,value>>8&255,value&255,255],4*i))
      map.needsUpdate=true
    }
    function setOverview(overview: boolean) {
      frame.geometry = overview ? plan : body
      wheels.visible = flap.visible = !overview
    }
    return { group, pose, setTeam, setOverview, wheels, flap }
  }
  const cars = [model(0),model(1)]
  function dispose() {
    cars.forEach(car => {
      car.wheels.dispose()
      car.wheels.material.dispose()
      car.flap.material.map?.dispose()
      car.flap.material.dispose()
    })
    body.dispose(); plan.dispose(); wheel.dispose(); base.dispose(); flapGeometry.dispose()
    shadow.map?.dispose(); shadow.dispose()
  }
  return { cars,dispose }
}
