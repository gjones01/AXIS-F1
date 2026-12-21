import * as THREE from 'three'

// A small, deterministic mip chain for chips, rubber streaks and large-scale
// colour variation. All coordinates on the track are world metres.
function variation() {
  const size=128
  let seed=353
  const pixels=new Uint8Array(size*size*4)
  for(let i=0;i<pixels.length;i++) pixels[i]=(seed=(1664525*seed+1013904223)>>>0)>>>24
  const tex=new THREE.DataTexture(pixels,size,size)
  tex.wrapS=tex.wrapT=THREE.RepeatWrapping
  tex.minFilter=THREE.LinearMipmapLinearFilter
  tex.magFilter=THREE.LinearFilter
  tex.generateMipmaps=true
  tex.needsUpdate=true
  return tex
}

// Reproject a second, rotated copy at a different scale. The noise selects
// patches, never UVs, so the derivatives for mip selection stay continuous.
const common = /* glsl */ `
  uniform sampler2D pigment, relief, variationMap;
  uniform float loaded, detail;
  varying vec2 field;
  const mat2 turnUV=mat2(.8,.6,-.6,.8);
  void materialAt(vec2 uv,float patchMix,vec3 base,out vec3 albedo,out vec3 bump){
    #ifdef FAST
      albedo=mix(base,texture2D(pigment,uv).rgb,loaded);
      bump=vec3(0.,0.,.85);
    #else
      vec2 crossUV=turnUV*uv*.473+vec2(.34,.27);
      vec3 col=mix(texture2D(pigment,uv).rgb,texture2D(pigment,crossUV).rgb,patchMix);
      albedo=mix(base,col,loaded);
      vec3 n=texture2D(relief,uv).rgb, m=texture2D(relief,crossUV).rgb;
      bump=vec3(mix(n.xy*2.-1.,(m.xy*2.-1.)*turnUV,patchMix),mix(n.z,m.z,patchMix));
      bump=mix(vec3(0.,0.,.8),bump,loaded);
    #endif
  }
`

const trackShader = /* glsl */ `
  vec4 grit=texture2D(variationMap,field*.087);
  vec4 stone=texture2D(variationMap,field*.023);
  vec4 macroTone=texture2D(variationMap,field*.0013);
  vec3 rock, micro;
  materialAt(field/5.25,.17+.45*stone.r,vec3(.1,.081,.061),rock,micro);
  float grain=clamp(dot(rock,vec3(2.5,7.5,2.)),.38,1.85);
  vec3 base=rock*vec3(.48,.59,.75);
  vec3 surface=base*(.81+.22*macroTone.r+.14*stone.g);
  float arc=station.x, lateral=station.y;
  float outer=abs(lateral)-6.5;
  float aa=clamp(fwidth(lateral),.01,.55);
  float width=aa*.62;
  float lengthAA=clamp(fwidth(arc)*.57,.022,.42);
  float wear=0., paint=0.;
  float reliefGain=.8;
  float scuff=smoothstep(.52,.87,grit.a*.46+stone.a*.24+.3*(1.55-grain));
  if(outer<0.) {
    float offset=lateral-station.z*2.45;
    float tyres=abs(abs(offset)-.82);
    float braking=smoothstep(.06,.57,station.w);
    float striation=texture2D(variationMap,vec2(arc*.0009,lateral*.062)).a;
    wear=(.19*exp(-offset*offset*.165)+.34*exp(-tyres*tyres*1.55))*(.31+.69*braking);
    wear*=.74+.64*striation;
    // Repeated braking polishes two narrow runs inside the broad racing
    // groove. A few offset streaks follow the road, not the camera.
    float skid=smoothstep(.21,.65,station.w)*smoothstep(.24,.73,striation);
    float drift=.22*sin(.18*arc+.45*stone.g);
    float dark=abs(abs(offset+.36+drift)-.82);
    wear+=skid*.31*(1.-smoothstep(.08,.24+width,dark));
    surface*=.85+.19*stone.a+.11*striation;
    // Pickup and worn longitudinal patches alongside the braking grooves.
    float pickup=smoothstep(.74,.89,.45*grit.b+.55*stone.b)*smoothstep(2.5,5.6,abs(offset));
    surface*=(.79+.42*grit.g)*(1.-min(.68,wear+.45*pickup));
    float stripe=1.-smoothstep(.105-width,.105+width,abs(outer+.22+.022*(grit.r-.5)));
    // Distance along a closed lap, in metres. An 8 m stagger alternates
    // sides. These markings illustrate a grid, not a surveyed layout.
    if(lapLength>0. && (arc<1. || lapLength-arc<161.)) {
      float back=lapLength-arc;
      float timingLine=1.-smoothstep(.175-lengthAA,.175+lengthAA,min(arc,back));
      float row=mod(back+1.-8.*step(0.,lateral),16.)-6.;
      float side=abs(abs(lateral)-3.18);
      float rail=(1.-smoothstep(.068-width,.068+width,abs(side-1.27)))*
        smoothstep(-.12,.02,row)*(1.-smoothstep(1.6,1.75,row));
      float stop=(1.-smoothstep(.085-lengthAA,.085+lengthAA,abs(row)))*
        (1.-smoothstep(1.28-width,1.28+width,side));
      float gridMask=(1.-smoothstep(159.,160.,back))*(1.-smoothstep(.07,.35,abs(station.z)));
      stripe=max(stripe,max(timingLine,max(rail,stop)*gridMask)*.88);
      float launchRubber=exp(-pow(abs(side-.82)*2.6,2.))*exp(-abs(row-1.1)*.32);
      surface*=1.-.41*gridMask*launchRubber*(.4+striation);
    }
    paint=stripe*(.96-.58*scuff);
    surface=mix(surface,vec3(.73,.735,.695)*(.64+.36*grain),paint);
    reliefGain*=1.-.48*paint;
  } else if(borderInfo.y< -1.5) {
    surface=vec3(.075,.081,.086)*borderInfo.z;
    reliefGain=.035;
  } else if(borderInfo.y<0.) {
    // A concrete base, formwork joints, an abrasion strip and a pale cap.
    float h=borderInfo.x;
    float seam=abs(fract(arc/4.8+.5)-.5)*4.8;
    float joint=1.-smoothstep(.025,.06+lengthAA,seam);
    float toe=1.-smoothstep(.18,.34,h);
    float cap=smoothstep(.93,.98,h);
    surface=mix(vec3(.27,.253,.228),vec3(.045,.049,.058),toe);
    float band=smoothstep(.34,.43,h)*(1.-smoothstep(.82,.9,h));
    surface=mix(surface,wallColor,band*.88);
    surface=mix(surface,vec3(.39,.4,.41),cap);
    surface*=borderInfo.z*(.76+.28*grain+.12*stone.g)*(1.-.66*joint);
    surface*=1.-.28*scuff;
    paint=band;
    reliefGain=.47;
  } else {
    float joint=abs(fract(arc/2.4)-.5);
    float gutter=1.-smoothstep(.02,.145,abs(outer-1.63));
    float edgeLine=1.-smoothstep(.045,.045+width,abs(outer-2.6));
    float inner=1.-smoothstep(2.44,2.55,outer);
    vec3 concrete=vec3(.085,.084,.079)*(.65+.53*grain)*(.74+.35*macroTone.b+.14*stone.b);
    surface=mix(concrete,vergePaint*(.67+.45*grain),inner*(1.-.37*scuff));
    surface=mix(surface,vec3(.5),edgeLine*.78);
    float slab=smoothstep(.448-lengthAA*.16,.5,joint);
    float stripe=smoothstep(-lengthAA,lengthAA,sin(arc*3.14159265/2.4));
    float mask=smoothstep(.01,.08,outer)*(1.-smoothstep(1.51,1.6,outer));
    float block=smoothstep(.12,.87,borderInfo.x)*mask;
    vec3 kerb=mix(vec3(.65,.019,.012),alternate,stripe)*(.62+.39*grain);
    float gap=1.-smoothstep(.035,.11+lengthAA,abs(fract(arc/3.6+.5)-.5)*3.6);
    surface*=1.-gap*.27*smoothstep(2.65,2.75,outer);
    #ifdef GRAVEL
      // Use the outside of broad, tapered runoff only. Store no grass or
      // extra geometry in the gravel bed. The mipped noise reads as stones
      // nearby and becomes the warm base material at a distance.
      float outside=smoothstep(.025,.37,-sign(lateral)*station.z);
      float bed=smoothstep(3.,3.34,outer+.18*(stone.g-.5))*outside;
      float rake=sin(dot(field,vec2(8.25,5.9))+.5*stone.g);
      vec3 pebbles=vec3(.192,.146,.104)*(.37+.96*grit.r+.22*stone.a+.088*rake);
      surface=mix(surface,pebbles,bed);
      micro.xy+=bed*(grit.rb-.5)*.64;
      micro.z=mix(micro.z,1.,bed);
    #endif
    float scrub=texture2D(variationMap,vec2(arc*.0025,outer*.085)).g;
    float transfer=smoothstep(.48,.94,scrub)*(.22+.5*grit.a)*exp(-outer*.63);
    surface=mix(surface,kerb,block*(1.-.73*scuff));
    float high=smoothstep(.08,.55,borderInfo.y)*smoothstep(1.67,1.82,outer)*(1.-smoothstep(2.4,2.56,outer));
    surface=mix(surface,vec3(.95,.53,.025),high*(1.-.45*scuff));
    paint=max(.5*inner,block+high);
    // Bevel occlusion, rib joints and the hairline seam at the verge.
    float slots=smoothstep(.23,.68,sin(arc*14.))*(1.-smoothstep(.085,.205,lengthAA));
    surface*=pow(borderInfo.z,1.68)*(1.-(.56+.26*slots)*gutter)*(1.-.65*slab*block)*(1.-transfer);
    surface*=1.-.36*smoothstep(.85,1.,borderInfo.w+.045*stone.g);
    surface*=1.-.22*exp(-abs(outer-2.63)*5.);
    #ifdef TURF
      float edge=smoothstep(.95,1.035,borderInfo.w+.085*(grit.a-.5));
      surface=mix(surface,vec3(.047,.083,.022)*(.48+stone.r),edge);
    #endif
    reliefGain=.61-.29*paint;
  }
  diffuseColor.rgb=surface;
  float rough=clamp(.285+.70*micro.b-.19*paint-.12*wear,.48,.96);
`

const vergeShader = /* glsl */ `
  vec4 shade=texture2D(variationMap,field*.0011);
  vec4 tuft=texture2D(variationMap,field*.009);
  vec3 tint, micro;
  materialAt(field/tile,.2+.48*tuft.r,fallbackTint,tint,micro);
  float rough=clamp(.45+.49*micro.b,.49,.97);
  float reliefGain=.74;
  vec3 surface;
  #ifdef TURF
    float cut=sin(dot(field,vec2(.77,.38))+.6*shade.a);
    float stripe=1.+.17*smoothstep(-.17,.17,cut);
    float mottling=texture2D(variationMap,field*.054).a;
    float thin=smoothstep(.44,.91,.55*shade.r+.28*tuft.g+.17*mottling);
    vec3 root=tint*vec3(.68,.77,.83)*(.48+.51*shade.b+.32*tuft.b);
    vec3 straw=tint*vec3(1.37,1.02,.96);
    surface=mix(root,straw,smoothstep(.45,.97,.6*shade.g+.4*tuft.g)*.68)*stripe;
    surface*=vec3(.94,.99,1.01)*(.70+.35*mottling+.20*tuft.r);
    surface=mix(surface,straw*vec3(1.,.94,.82),thin*.45);
    rough=max(rough,.85);
  #else
    vec2 cell=field/vec2(4.,3.);
    vec2 seams=abs(fract(cell+.5)-.5)/max(fwidth(cell),vec2(.001));
    float slab=1.-.38*(1.-smoothstep(.15,1.,min(seams.x,seams.y)));
    surface=tint*vergeTint*slab*(.75+.34*shade.g+.16*tuft.g);
  #endif
  diffuseColor.rgb=surface;
`

export function roadFinish(sessionId:string, invalidate:()=>void,tier='high') {
  const spa=sessionId.includes('-belgian-')
  const alternate=spa ? 0xffc52a : 0xe9e8df
  const desert=/bahrain|qatar|abu-dhabi/.test(sessionId)
  const turf=!desert && !/azerbaijan|las-vegas|saudi-arabian|monaco|singapore/.test(sessionId)
  const apron=desert ? 0x346579 : 0x24614f
  const gravel=/italian|belgian|dutch|spanish|japanese|australian/.test(sessionId)
  const wall=sessionId.includes('azerbaijan') ? 0x303b45 : desert ? 0x347883 : 0x374652
  const detail={value:0}, lapLength={value:0}
  const variationMap=variation()
  const textures:THREE.Texture[]=[variationMap]
  let disposed=false
  const loader=new THREE.TextureLoader()
  function pair(colorURL:string, detailURL:string) {
    const loaded={value:0}
    const cheap=tier==='low'
    let count=0
    function ready(){
      if(!disposed && ++count===(cheap ? 1 : 2)) {loaded.value=1;invalidate()}
    }
    function load(url:string,color:boolean) {
      const map=loader.load(url,ready)
      map.colorSpace=color ? THREE.SRGBColorSpace : THREE.NoColorSpace
      map.wrapS=map.wrapT=THREE.RepeatWrapping
      map.anisotropy=tier==='ultra' ? 8 : tier==='low' ? 1 : 4
      textures.push(map)
      return {value:map}
    }
    const pigment=load(colorURL,true)
    return {pigment,relief:cheap ? pigment : load(detailURL,false),loaded}
  }
  const asphaltMaps=pair(new URL('./circuit-textures/asphalt-color.webp',import.meta.url).href,
                         new URL('./circuit-textures/asphalt-detail.webp',import.meta.url).href)
  const landMaps=turf ? pair(new URL('./circuit-textures/grass-color.webp',import.meta.url).href,
                            new URL('./circuit-textures/grass-detail.webp',import.meta.url).href) : asphaltMaps

  function surface(land:boolean) {
    const mat=new THREE.MeshStandardMaterial({roughness:.84})
    if(turf) mat.defines.TURF=1
    if(gravel && !land) mat.defines.GRAVEL=1
    if(tier==='low') mat.defines.FAST=1
    mat.customProgramCacheKey=()=>land ? 'verge' : 'track'
    mat.onBeforeCompile=shader=>{
      Object.assign(shader.uniforms,land ? landMaps : asphaltMaps,{
        variationMap:{value:variationMap}, detail, tile:{value:turf ? 5.4 : 5},
        fallbackTint:{value:turf ? new THREE.Color(.06,.109,.023) : new THREE.Color(.1,.081,.061)},
        wallColor:{value:new THREE.Color(wall)},lapLength,
        alternate:{value:new THREE.Color(alternate)},vergePaint:{value:new THREE.Color(apron)},
        vergeTint:{value:desert ? new THREE.Color(1.65,1.59,1.39) : new THREE.Color(.79,1.,1.31)},
      })
      const vary='varying vec2 field;\n'+(land ? '' : 'varying vec4 station, borderInfo;\n')
      shader.vertexShader=vary+(land ? '' : 'attribute vec4 course, border;\n')+shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\nfield=position.xz;'+(land ? '' : 'station=course; borderInfo=border;'))
      const uniforms=land ? 'uniform float tile; uniform vec3 fallbackTint,vergeTint;\n' :
        'varying vec4 station, borderInfo; uniform vec3 alternate,vergePaint,wallColor; uniform float lapLength;\n'
      shader.fragmentShader=uniforms+common+shader.fragmentShader
        .replace('#include <color_fragment>',land ? vergeShader : trackShader)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=rough;')
        .replace('#include <normal_fragment_maps>',`
          #include <normal_fragment_maps>
          normal=normalize(normal+mat3(viewMatrix)*vec3(micro.x,0.,micro.y)*reliefGain);
        `)
      if(land) shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
        vec2 unit=field/80.;
        vec2 grid=abs(fract(unit+.5)-.5)/max(fwidth(unit),vec2(.0001));
        float line=1.-smoothstep(.0,1.3,min(grid.x,grid.y));
        vec3 charcoal=vec3(.012,.014,.017)+line*.008;
        outgoingLight=mix(charcoal,outgoingLight,detail);
        #include <opaque_fragment>
      `)
    }
    return mat
  }
  const asphalt=surface(false), verge=surface(true)
  return {asphalt,verge,alternate,detail,turf,lapLength,dispose(){
    disposed=true
    asphalt.dispose();verge.dispose()
    for(const t of textures) t.dispose()
  }}
}
