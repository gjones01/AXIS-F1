// Deterministic current-frame light transfer, evaluated only on opaque
// bodywork. The existing MSAA resolve supplies linear HDR radiance and depth.
// Never sample the alpha-only background or use the last frame as irradiance.
export const transfer = /* glsl */ `
  uniform sampler2D sceneDepth;
  uniform vec4 lens; // near, far, inverse projection scale x,y
  uniform float transferGain, aperture, focusDistance;
  float eyeDistance(vec2 uv) {
    float d = textureLod(sceneDepth,uv,0.).r;
    return lens.x*lens.y/mix(lens.y,lens.x,d);
  }
  vec3 viewPoint(vec2 uv,float z) {
    return vec3((2.*uv-1.)*lens.zw,-1.)*z;
  }
  // Choose the shorter derivative at silhouette edges. A derivative across
  // the halo and the sky otherwise produces a visible dark fringe.
  vec3 axisDelta(vec2 dir, vec3 p) {
    vec3 a = viewPoint(uvScreen+dir,eyeDistance(uvScreen+dir))-p;
    vec3 b = p-viewPoint(uvScreen-dir,eyeDistance(uvScreen-dir));
    return abs(a.z)<abs(b.z)?a:b;
  }
  vec3 gatherLight(vec3 base, float z) {
    vec3 p=viewPoint(uvScreen,z);
    vec3 dx=axisDelta(vec2(pixel.x,0.),p);
    vec3 dy=axisDelta(vec2(0.,pixel.y),p);
    vec3 n=normalize(cross(dx,dy));
    vec2 axis=vec2(.956,.293);
    vec3 incoming=vec3(0.);
    float blocked=0.;
    for(int i=0;i<PROBES;i++){
      // A short and a long arc per direction. Keep positions stationary
      // under the pixel grid instead of adding stochastic temporal noise.
      float horizon=0.;
      for(int j=0;j<2;j++){
        float radius=j==0?.029:.103;
        vec2 uv=uvScreen+axis*radius/(2.*lens.zw*z);
        float other=eyeDistance(uv);
        vec3 ray=viewPoint(uv,other)-p;
        float r2=dot(ray,ray);
        float local=1.-smoothstep(.013,.089,r2);
        float cosine=max(0.,dot(n,ray)*inversesqrt(max(.00001,r2))-.105);
        float h=local*cosine;
        // Count only the horizon angle newly covered by the farther tap.
        incoming+=max(h-horizon,0.)*min(textureLod(source,uv,0.).rgb,vec3(.65));
        horizon=max(horizon,h);
      }
      blocked+=horizon;
      axis=rotateStep*axis;
    }
    float weight=transferGain/float(PROBES);
    return base*(1.-.57*blocked*weight)+incoming*weight*(.07+.27*min(base,vec3(.65)));
  }
  vec3 rackFocus(vec3 base,float z) {
    // Small circle of confusion confined to the moving camera shot.
    float radius=aperture*smoothstep(.45,3.,abs(z-focusDistance));
    if(radius<.25)return base;
    vec3 value=base;
    float total=1.;
    vec2 offset=vec2(.94,.34);
    for(int i=0;i<6;i++){
      vec2 uv=uvScreen+offset*pixel*radius;
      float coverage=1.-smoothstep(.06,.48,abs(z-eyeDistance(uv)));
      value+=textureLod(source,uv,0.).rgb*coverage;
      total+=coverage;
      offset=mat2(.5,.866,-.866,.5)*offset;
    }
    return value/total;
  }
`
