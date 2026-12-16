import * as THREE from 'three'

// Supplement the distant PMREM with three finite banks in the studio. Evaluate the
// reflected ray at the diffuser, broadening its footprint by the GGX lobe width.
// This keeps the strip's parallax on the nose independent of the rear wing.
const localBanks = /* glsl */ `
  uniform vec2 studioSweep;
  varying float vVisibility;

  float diffuser(vec2 offset, vec2 halfSize, float distanceToLight, float alpha) {
    vec2 blur = halfSize * vec2(.13, .32) + alpha * distanceToLight;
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
    float strip = diffuser(ceiling - vec2(.2, -.52), vec2(3.8,.218), top, spread);
    // A graduated flag cuts the tail end of the overhead strip. This prevents
    // the rear aerofoil and the nose from reading as the same bright paint.
    strip *= 1. - .92 * smoothstep(.65, 2.8, ceiling.x);
    float end = (4.6 - p.x) / max(.02, ray.x);
    vec2 back = p.zy + ray.zy * end;
    back.y -= .16 * back.x + studioSweep.y;
    float bank = diffuser(back - vec2(-2.15,2.32), vec2(1.92,.48), max(end,0.), spread);
    float side = (3.45 - p.z) / max(.02, ray.z);
    vec2 flank = p.xy + ray.xy * side;
    flank.y += .12 * flank.x;
    float edge = diffuser(flank - vec2(.65,1.22), vec2(3.7,.16), side, spread);
    return vec3(1.,.992,.976) * (strip * 11.5 * step(.02,ray.y) + edge * 3.6 * step(.02,ray.z))
      + vec3(.94,.97,1.) * bank * 1.8 * step(.02,ray.x) * step(.01,end);
  }
`

const studioIBL = THREE.ShaderChunk.envmap_physical_pars_fragment.replace(
  'return envMapColor.rgb * envMapIntensity;',
  'return envMapColor.rgb * envMapIntensity + studioRadiance(reflectVec, roughness);',
)

export function installStudioLighting(material: THREE.MeshPhysicalMaterial, sweep: THREE.Vector2, local: boolean) {
  material.customProgramCacheKey = () => local ? 'studio-banks' : 'studio-ambient'
  material.onBeforeCompile = shader => {
    shader.uniforms.studioSweep = { value: sweep }
    shader.vertexShader = 'attribute float visibility; varying float vVisibility;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvVisibility = visibility;')
    shader.fragmentShader = shader.fragmentShader.replace('#include <envmap_physical_pars_fragment>',
      local ? localBanks + studioIBL : 'varying float vVisibility;\n#include <envmap_physical_pars_fragment>')
    shader.fragmentShader = shader.fragmentShader.replace('#include <aomap_fragment>', `
      #include <aomap_fragment>
      // A small diffuse floor preserves secondary bounce inside the suspension.
      float ambient = mix(.14, 1., vVisibility * vVisibility);
      reflectedLight.indirectDiffuse *= ambient;
      reflectedLight.indirectSpecular *= ambient;
      #ifdef USE_CLEARCOAT
        clearcoatSpecularIndirect *= ambient;
      #endif
    `)
  }
}
