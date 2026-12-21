import * as THREE from 'three'

// Supplement the distant PMREM with finite banks in the studio. Evaluate the
// reflected ray at the diffuser, broadening its footprint by the GGX lobe width.
// This keeps the strip's parallax on the nose independent of the rear wing.
const localBanks = /* glsl */ `
  uniform vec2 studioSweep;
  uniform vec4 studioAxles;
  varying vec3 vChassis;
  varying float vVisibility;

  float diffuser(vec2 offset, vec2 halfSize, float distanceToLight, float alpha) {
    vec2 blur = halfSize * vec2(.13, .26) + alpha * distanceToLight;
    // Integrate at least one pixel of the reflected light to keep its
    // narrow edge stable as the camera moves across curved carbon.
    blur += min(halfSize, .45*fwidth(offset));
    vec2 profile = 1. - smoothstep(halfSize - blur, halfSize + blur, abs(offset));
    vec2 attenuation = halfSize / max(halfSize, blur);
    return profile.x * profile.y * attenuation.x * attenuation.y;
  }

  // A PMREM only sees the studio. Intersect its reflection cone with
  // the four slicks to let them interrupt the cards on the nose and wings.
  // Work in the chassis frame so the occlusion travels with the vehicle.
  float occlusion(vec3 d, float t, float spread) {
    float cone = .043 + t * spread;
    return smoothstep(.0,.26,t) * (1.-smoothstep(.36-cone,.36+cone,length(d))) *
      (.36 / max(.36,cone));
  }

  float tyreMask(vec3 ray, float spread, vec2 axle, float width) {
    float scale = .36 / width;
    ray.z *= scale;
    vec3 q = vec3(axle.x,.36,axle.y) - vChassis;
    q.z *= scale;
    float l = 1./dot(ray,ray);
    float t = max(.0,dot(q,ray)*l);
    float nearWheel = occlusion(q - ray*t,t,spread);
    q.z -= 2.*axle.y*scale;
    t = max(.0,dot(q,ray)*l);
    return max(nearWheel,occlusion(q - ray*t,t,spread));
  }

  vec3 studioRadiance(vec3 distant, vec3 ray, float roughness) {
    vec3 p = cameraPosition - vViewPosition * mat3(viewMatrix);
    float spread = .009 + roughness * roughness * 1.28;
    float shadow = max(tyreMask(ray,spread,studioAxles.xy,.185),
                       tyreMask(ray,spread,studioAxles.zw,.224));
    float top = (3.45 - p.y) / max(.02, ray.y);
    vec2 ceiling = p.xz + ray.xz * top;
    ceiling.y += .16 * ceiling.x - studioSweep.x;
    float strip = diffuser(ceiling - vec2(.2, -.52), vec2(3.8,.265), top, spread);
    // A graduated flag cuts the tail end of the overhead strip. This prevents
    // the rear aerofoil and the nose from reading as the same bright paint.
    strip *= (1. - .87 * smoothstep(.65, 2.8, ceiling.x)) *
      (.42 + .58*smoothstep(-.88,-.18,ceiling.y));
    // This broad bank has a hard flag on its outside edge and a graded
    // inside edge, revealing the compound curvature across the nose.
    vec2 blade = ceiling - vec2(.75,-1.84);
    blade.y += .07 * blade.x;
    float arc = diffuser(blade,vec2(3.45,.31),top,spread);
    arc *= .25+.75*smoothstep(-.46,.34,blade.y);
    float kicker = diffuser(ceiling - vec2(.45,.63), vec2(2.95,.055), top, spread);
    kicker *= smoothstep(-1.2,1.8,ceiling.x);
    float end = (4.6 - p.x) / max(.02, ray.x);
    vec2 back = p.zy + ray.zy * end;
    back.y -= .16 * back.x + studioSweep.y;
    float bank = diffuser(back - vec2(-2.15,2.32), vec2(1.92,.48), max(end,0.), spread);
    // Graduated rear cove. Rays just above the horizon are the grazing
    // reflections on the engine cover and sidepod.
    vec2 cove = back - vec2(-2.25,1.6);
    float sweep = diffuser(cove,vec2(2.7,.29),max(end,0.),spread);
    sweep *= smoothstep(-.42,.36,cove.y);
    // A tall, narrow vertical bank sweeps across the engine cover.
    float front = (-4.2 - p.x) / min(-.02,ray.x);
    vec2 upright = p.zy + ray.zy*front;
    upright.x += .34*upright.y;
    float rake = diffuser(upright-vec2(-.6,2.5),vec2(.43,1.95),max(front,0.),spread);
    float side = (3.45 - p.z) / max(.02, ray.z);
    vec2 flank = p.xy + ray.xy * side;
    flank.y += .12 * flank.x;
    float edge = diffuser(flank - vec2(.65,1.22), vec2(3.7,.16), side, spread);
    float sill = diffuser(flank - vec2(-.68,.59),vec2(1.95,.06),side,spread);
    vec3 local = vec3(1.,.992,.976) * (rake*8.7*step(.02,-ray.x)*step(.01,front) + (strip * 8.4 + kicker * 9.4 + arc * 11.5) * step(.02,ray.y)
      + (edge * 7.4 + sill * 11.6) * step(.02,ray.z))
      + vec3(.94,.97,1.) * (bank * 2.45 + sweep * 3.6) * step(.02,ray.x) * step(.01,end);
    return (local + distant) * (1. - .85*shadow);
  }
`

const studioIBL = THREE.ShaderChunk.envmap_physical_pars_fragment.replace(
  'return envMapColor.rgb * envMapIntensity;',
  'return studioRadiance(envMapColor.rgb * envMapIntensity, reflectVec, roughness);',
)

// The face and shoulder of an unmarked racing slick have different
// finishes. Ring masks are independent of wheel rotation and camera angle.
const tyreFinish = /* glsl */ `
  float wall = smoothstep(.18,.87,vTyre.y);
  float shoulder = smoothstep(.334,.358,vTyre.x);
  float fw = max(.0002,fwidth(vTyre.x));
  vec2 grooves = abs(vTyre.xx-vec2(.268,.332));
  vec2 rings = 1.-smoothstep(vec2(.0006),vec2(.001+fw),grooves);
  float mould = (rings.x+rings.y) * clamp(.003/fw,0.,1.);
  // Shoulder polish and fine witness rings on vulcanized rubber.
  float scuff = smoothstep(.31,.33,vTyre.x) * (1.-smoothstep(.34,.356,vTyre.x));
  diffuseColor.rgb *= mix(1.22,.67,wall) * (1. + .61*mould + .17*scuff);
  roughnessFactor += wall*(.09-.14*mould)-.048*shoulder+.028*scuff;
`

export function installStudioLighting(material: THREE.MeshPhysicalMaterial, sweep: THREE.Vector2, compact: boolean, axles: THREE.Vector4, lighting: boolean) {
  const paint = material.name === 'Pearl ceramic white'
  const carbon = !compact && (material.name === 'Satin carbon composite' || material.name === 'Obsidian lacquer')
  const tyre = material.name === 'Scrubbed slick rubber'
  const local = lighting && !compact && (paint || carbon)
  material.customProgramCacheKey = () => carbon ? 'studio-weave' : tyre ? 'studio-slick' :
    local ? 'studio-banks' : 'studio-ambient'
  material.onBeforeCompile = shader => {
    shader.uniforms.studioSweep = { value: sweep }
    shader.uniforms.studioAxles = { value: axles }
    shader.vertexShader = 'attribute float visibility; varying float vVisibility;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvVisibility = visibility;')
    if (local) shader.vertexShader = 'varying vec3 vChassis;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvChassis=position;')
    shader.fragmentShader = shader.fragmentShader.replace('#include <envmap_physical_pars_fragment>',
      local ? localBanks + studioIBL : 'varying float vVisibility;\n#include <envmap_physical_pars_fragment>')
    if (tyre) {
      shader.vertexShader = 'varying vec2 vTyre;\n' +
        shader.vertexShader.replace('#include <begin_vertex>',
          '#include <begin_vertex>\nvTyre = vec2(length(position.xy),abs(normal.z));')
      shader.fragmentShader = 'varying vec2 vTyre;\n' + shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + tyreFinish)
    }
    if (!compact && paint) shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', `
      #include <roughnessmap_fragment>
      // Mips integrate the metallic flakes in the binder underneath a
      // separately roughened varnish. Sparkle stays on the body in motion.
      float pearl = smoothstep(.86,.995,texelRoughness.a);
      roughnessFactor -= .075*pearl;
      diffuseColor.rgb *= .997+.064*pearl;
    `)
    if (carbon) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        float weave = texelRoughness.r * 2. - 1.;
        float strand = texelRoughness.b - .5;
        float crown = texelRoughness.a - .63;
        diffuseColor.rgb *= 1. + .17*weave + .28*strand + .45*crown;
        roughnessFactor += .028*weave - .11*strand - .095*crown;
      `).replace('#include <lights_physical_fragment>', THREE.ShaderChunk.lights_physical_fragment.replace(
        'vec2 anisotropyV = anisotropyVector;', `
          // Blend transverse fibre directions across a 2x2 twill.
          vec2 anisotropyV = mix(anisotropyVector,vec2(-anisotropyVector.y,anisotropyVector.x),.15+.7*texelRoughness.r);
        `))
    }
    // A real diffuser subtends an angle. Broaden direct GGX highlights
    // without blurring the much sharper indirect clearcoat reflections.
    if (local) shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_begin>', `
      // Bound the coat's subpixel normal variance at ridges. Only broad
      // pixel footprints soften the sharp card reflections.
      vec3 dx=dFdx(clearcoatNormal), dy=dFdy(clearcoatNormal);
      float variance=min(.065,.22*(dot(dx,dx)+dot(dy,dy)));
      material.clearcoatRoughness=min(1.,sqrt(pow2(material.clearcoatRoughness)+variance));
      float baseWidth=material.roughness;
      float coatWidth=material.clearcoatRoughness;
      material.roughness=sqrt(baseWidth*baseWidth+.055);
      material.clearcoatRoughness=sqrt(coatWidth*coatWidth+.064);
      #ifdef USE_ANISOTROPY
        float tangentialWidth=material.alphaT;
        material.alphaT=mix(pow2(material.roughness),1.,pow2(material.anisotropy));
      #endif
      #include <lights_fragment_begin>
      #ifdef USE_ANISOTROPY
        material.alphaT=tangentialWidth;
      #endif
      material.roughness=baseWidth;
      material.clearcoatRoughness=coatWidth;
    `)
    shader.fragmentShader = shader.fragmentShader.replace('#include <aomap_fragment>', `
      #include <aomap_fragment>
      // A small diffuse floor preserves secondary bounce inside the suspension.
      float ambient = mix(.13, 1., vVisibility * vVisibility);
      // The broad direct source is partially occluded around the halo,
      // wishbones and wheel hubs. Give adjacent white panels a small bounce.
      reflectedLight.directDiffuse *= mix(.44,1.,vVisibility);
      reflectedLight.directSpecular *= mix(.38,1.,ambient);
      float bounce = vVisibility * (1. - vVisibility);
      reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(.132,.128,.122) * bounce;
      reflectedLight.indirectDiffuse *= ambient;
      reflectedLight.indirectSpecular *= ambient;
      #ifdef USE_CLEARCOAT
        clearcoatSpecularIndirect *= ambient;
        clearcoatSpecularDirect *= mix(.35,1.,ambient);
      #endif
    `)
  }
}
