import * as THREE from 'three'

// Supplement the distant PMREM with three finite banks in the studio. Evaluate the
// reflected ray at the diffuser, broadening its footprint by the GGX lobe width.
// This keeps the strip's parallax on the nose independent of the rear wing.
const localBanks = /* glsl */ `
  uniform vec2 studioSweep;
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

  vec3 studioRadiance(vec3 ray, float roughness) {
    vec3 p = cameraPosition - vViewPosition * mat3(viewMatrix);
    float spread = .012 + roughness * roughness * 1.32;
    float top = (3.45 - p.y) / max(.02, ray.y);
    vec2 ceiling = p.xz + ray.xz * top;
    ceiling.y += .16 * ceiling.x - studioSweep.x;
    float strip = diffuser(ceiling - vec2(.2, -.52), vec2(3.8,.22), top, spread);
    // A graduated flag cuts the tail end of the overhead strip. This prevents
    // the rear aerofoil and the nose from reading as the same bright paint.
    strip *= (1. - .87 * smoothstep(.65, 2.8, ceiling.x)) *
      (.42 + .58*smoothstep(-.88,-.18,ceiling.y));
    float kicker = diffuser(ceiling - vec2(.45,.63), vec2(2.95,.055), top, spread);
    kicker *= smoothstep(-1.2,1.8,ceiling.x);
    float end = (4.6 - p.x) / max(.02, ray.x);
    vec2 back = p.zy + ray.zy * end;
    back.y -= .16 * back.x + studioSweep.y;
    float bank = diffuser(back - vec2(-2.15,2.32), vec2(1.92,.48), max(end,0.), spread);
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
    return vec3(1.,.992,.976) * (rake*7.9*step(.02,-ray.x)*step(.01,front) + (strip * 10.2 + kicker * 8.2) * step(.02,ray.y)
      + (edge * 4.4 + sill * 8.9) * step(.02,ray.z))
      + vec3(.94,.97,1.) * bank * 1.8 * step(.02,ray.x) * step(.01,end);
  }
`

const studioIBL = THREE.ShaderChunk.envmap_physical_pars_fragment.replace(
  'return envMapColor.rgb * envMapIntensity;',
  'return envMapColor.rgb * envMapIntensity + studioRadiance(reflectVec, roughness);',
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
  diffuseColor.rgb *= mix(1.12,.65,wall) * (1. + .52*mould);
  roughnessFactor += wall*(.09-.085*mould)-.043*shoulder;
`

export function installStudioLighting(material: THREE.MeshPhysicalMaterial, sweep: THREE.Vector2, compact: boolean) {
  const paint = material.name === 'Pearl ceramic white' || material.name === 'Obsidian lacquer'
  const carbon = !compact && material.name === 'Satin carbon composite'
  const tyre = material.name === 'Scrubbed slick rubber'
  const local = !compact && (paint || carbon)
  material.customProgramCacheKey = () => carbon ? 'studio-weave' : tyre ? 'studio-slick' :
    local ? 'studio-banks' : 'studio-ambient'
  material.onBeforeCompile = shader => {
    shader.uniforms.studioSweep = { value: sweep }
    shader.vertexShader = 'attribute float visibility; varying float vVisibility;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvVisibility = visibility;')
    shader.fragmentShader = shader.fragmentShader.replace('#include <envmap_physical_pars_fragment>',
      local ? localBanks + studioIBL : 'varying float vVisibility;\n#include <envmap_physical_pars_fragment>')
    if (tyre) {
      shader.vertexShader = 'varying vec2 vTyre;\n' +
        shader.vertexShader.replace('#include <begin_vertex>',
          '#include <begin_vertex>\nvTyre = vec2(length(position.xy),abs(normal.z));')
      shader.fragmentShader = 'varying vec2 vTyre;\n' + shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + tyreFinish)
    }
    if (carbon) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        float weave = texelRoughness.r * 2. - 1.;
        float strand = texelRoughness.b - .5;
        diffuseColor.rgb *= 1. + .1*weave + .32*strand;
        roughnessFactor += .018*weave - .088*strand;
      `).replace('#include <lights_physical_fragment>', THREE.ShaderChunk.lights_physical_fragment.replace(
        'vec2 anisotropyV = anisotropyVector;', `
          // Blend transverse fibre directions across a 2x2 twill.
          vec2 anisotropyV = mix(anisotropyVector,vec2(-anisotropyVector.y,anisotropyVector.x),.3+.4*texelRoughness.r);
        `))
    }
    // A real diffuser subtends an angle. Broaden direct GGX highlights
    // without blurring the much sharper indirect clearcoat reflections.
    if (local) shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_begin>', `
      float baseWidth=material.roughness;
      float coatWidth=material.clearcoatRoughness;
      material.roughness=sqrt(baseWidth*baseWidth+.055);
      material.clearcoatRoughness=sqrt(coatWidth*coatWidth+.064);
      #include <lights_fragment_begin>
      material.roughness=baseWidth;
      material.clearcoatRoughness=coatWidth;
    `)
    shader.fragmentShader = shader.fragmentShader.replace('#include <aomap_fragment>', `
      #include <aomap_fragment>
      // A small diffuse floor preserves secondary bounce inside the suspension.
      float ambient = mix(.12, 1., vVisibility * vVisibility);
      // The broad direct source is partially occluded around the halo,
      // wishbones and wheel hubs. Give adjacent white panels a small bounce.
      reflectedLight.directDiffuse *= mix(.44,1.,vVisibility);
      reflectedLight.directSpecular *= mix(.38,1.,ambient);
      float bounce = vVisibility * (1. - vVisibility);
      reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(.084,.082,.078) * bounce;
      reflectedLight.indirectDiffuse *= ambient;
      reflectedLight.indirectSpecular *= ambient;
      #ifdef USE_CLEARCOAT
        clearcoatSpecularIndirect *= ambient;
        clearcoatSpecularDirect *= mix(.35,1.,ambient);
      #endif
    `)
  }
}
