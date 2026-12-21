// Both the surface and its free particles evaluate this field at the same
// point in studio space. The broken leading edge is fixed to the vehicle,
// never a screen-space dither or a new random pattern every frame.
export const assemblyField = /* glsl */ `
  uniform float uAssembly;
  float facet(vec3 q){
    q = fract(q * vec3(.1031,.11369,.13787));
    q += dot(q,q.yzx+19.19);
    return fract((q.x+q.y)*q.z);
  }
  float landing(vec3 p, float wheel, float pearl){
    float side = abs(p.z);
    float rise = smoothstep(.05, .95, p.y);
    float aft = smoothstep(-1.9, 1.8, p.x);
    // Suspension into floor, sidepods, cockpit crown and rear wing.
    float body = 1.14 + .43*aft + .22*rise;
    body += .23*smoothstep(-1.36,-.45,p.x)*(1.-smoothstep(.48,1.5,p.x));
    body += .15*smoothstep(1.53,2.25,p.x) + .09*rise;
    float wing = 1.24 + .28*side + .13*rise;
    body = mix(body, wing, 1.-smoothstep(-2.3,-1.91,p.x));
    body = mix(body, 1.52 + .48*aft + .11*rise + .08*side, pearl);
    float tyre = .88 + .20*aft + .30*rise + .06*side;
    float wave = .070*sin(7.5*p.x + 9.*p.y + 5.*side) + .045*sin(14.*p.z - 11.*p.x);
    vec3 q = p + vec3(.6*p.y, .3*p.z, -.38*p.x);
    float grain = facet(floor(q*vec3(57.,98.,81.)));
    float scale = facet(floor(q*vec3(18.,26.,32.)));
    return clamp(mix(body,tyre,wheel) + wave + .20*(grain-.5) + .12*(scale-.5), .82, 2.25);
  }
`

export const particleVertex = /* glsl */ `
  ${assemblyField}
  attribute vec4 traits;
  uniform vec4 viewportPx;
  uniform sampler2D lanes;
  uniform float densityScale;
  uniform float laneCount;
  uniform float released;
  varying vec3 vFlake;
  varying vec2 vAxis;

  vec3 air(float s, float lane){
    // The same 100 equally spaced arc-length stations as the hero's wake.
    float u = clamp(s,0.,1.)*99.;
    int x = min(98,int(u));
    int y = int(lane);
    return mix(texelFetch(lanes,ivec2(x,y),0).xyz,
               texelFetch(lanes,ivec2(x+1,y),0).xyz, u-float(x));
  }
  void main(){
    float t = uAssembly;
    float id = float(gl_VertexID);
    float kind = round(abs(traits.w)*127.);
    float wheel = step(traits.w,0.);
    float pearl = float(kind == 3.);
    float arrival = landing(position,wheel,pearl);
    float age = t - arrival;
    bool wake = id < released && laneCount > 0.;
    // Cull inactive points before evaluating the velocity field.
    float life = 1.-smoothstep(.06,.235,age);
    if ((life == 0. && !wake) || t <= 0.) {
      gl_Position = vec4(2.,2.,2.,1.);
      gl_PointSize = 1.;
      return;
    }

    vec3 key = vec3(mod(id,251.),floor(id/251.),17.);
    float a = facet(key), b = facet(key+5.), c = facet(key+48.);
    float d = facet(key+13.);
    vec3 n = traits.xyz;
    float flight = .80 + .64*c;
    float u = clamp(1.+age/flight,0.,1.);
    float settle = u*u*(3.-2.*u);
    float spread = 1.-settle;
    float side = position.z < 0. ? -1. : 1.;
    // Streamlets slide along the chassis, and arc around the wheel axes.
    // The analytic path and its derivative are functions of the same clock.
    float rate = 6.*u*(1.-u)/flight;
    float phase = side*(position.x*1.9 + .49*t + 1.62*settle) + 1.65*(b-.5);
    float spin = side*(.49 + 1.62*rate);
    float cp = cos(phase), sp = sin(phase);
    float radius = .72 + 1.85*d;
    vec3 outwards = vec3(2.3*(a-.5),.35+.9*b,side*radius);
    vec3 sweep = vec3(.9*cp, .56*sp, .69*cp);
    vec3 orbit = radius*vec3(cp,sp,side*.6);
    vec3 offset = mix(outwards+sweep,orbit+vec3(a-.5,.38,b-.5),.79*wheel);
    vec3 velocity = spin*mix(vec3(-.9*sp,.56*cp,-.69*sp), radius*vec3(-sp,cp,0.),.79*wheel);
    // A divergence-free sum of cross-axis waves adds local curl without
    // perturbing either position or velocity once a fragment has landed.
    vec3 q = position*3.8 + outwards*1.9 + 1.56*t;
    offset += .24*sin(q.yzx) + .50*n + vec3(1.1*(c-.5),.88*(d-.5),a-.5);
    velocity += .24*1.56*cos(q.yzx);
    vec3 p = position + spread*offset;
    // Project the actual derivative along each sliver. Once stationary, the
    // normal supplies a stable direction without advancing a second clock.
    vec3 axis = spread*velocity - rate*offset + .02*n;
    float moving = spread;
    float peel = 0.;
    float visible = smoothstep(.0,.24,t)*smoothstep(.036,.24,t-.25*b);
    visible *= smoothstep(-.04,.071,.009 + .98*settle*settle - d);
    float sparkle = .5+.5*sin(7.*t + 21.*a + phase);
    float alpha = visible * life * (.26+.60*b);

    if (wake && age > .05){
      // A few embedded flecks lift directly from the body into the nearest
      // family of actual aerodynamic traces and accelerate down the stream.
      float local = t - 2.33 - .29*a;
      peel = smoothstep(0.,.44,local);
      float halfRows = laneCount*.5;
      float row = abs(p.z) > .64 && p.y < .49 ? floor(4.*b)
                : abs(p.z) > .39 ? 4.+floor(3.*b) : 7.+floor(2.*b);
      row = min(halfRows-1.,row) + (side > 0. ? halfRows : 0.);
      float s = (position.x+3.65)/7.2 + (.33+.17*c)*pow(max(0.,local),2.);
      vec3 flow = air(s,row);
      p = mix(p,flow,peel);
      axis = mix(axis,normalize(air(s+.008,row)-air(s-.008,row)+vec3(.0001)),peel);
      moving += peel;
      float tail = (1.-smoothstep(.88,1.,s)) * (1.-smoothstep(3.20,3.70,t));
      alpha = max(alpha, (.25+.39*peel) * tail);
    }
    vec4 eye = modelViewMatrix * vec4(p,1.);
    gl_Position = projectionMatrix * eye;
    vec2 axisPx = (mat3(modelViewMatrix)*axis).xy;
    vAxis = normalize(axisPx+vec2(.0001));
    float magnify = .5*viewportPx.w*projectionMatrix[1][1]/max(.18,-eye.z);
    float accent = smoothstep(.942,.999,c);
    float diameter = (.0049 + .0069*a + .010*accent)*densityScale;
    float lengthen = 1. + spread*.46 + rate*(1.15 + 1.40*c) + 4.4*peel;
    gl_PointSize = clamp(diameter*magnify*lengthen,1.55,24.);

    // Narrow flashes of the strip lights on tumbling metal settle into the
    // sampled normal and the finish of the actual panel underneath.
    vec3 h = normalize(normalize(cameraPosition-p)+vec3(-.32,.89,.29));
    float light = max(0., dot(h,n));
    float value = kind == 1. ? .065 : kind == 2. ? .15 : kind == 3. ? .62 : .33;
    float surface = value*(.38+.7*light)+.64*pow(light,21.);
    float flutter = .09+.31*a+.24*sparkle+2.4*pow(sparkle,16.)*(.29+.71*accent);
    float intensity = mix(surface,flutter,smoothstep(.0,.55,moving)) + .20*peel;
    intensity += .24*(1.-smoothstep(0.,.11,abs(age)));
    // Feather the dispersed cloud near the studio bounds. Keep the landed
    // fragments at full strength all the way out to the endplates.
    vec2 edge = abs(gl_Position.xy / gl_Position.w);
    float feather = smoothstep(.63, 1., max(edge.x, edge.y));
    vFlake = vec3(intensity,alpha*(1.-feather*smoothstep(.02,.4,spread)),lengthen);
  }
`

export const particleFragment = /* glsl */ `
  varying vec3 vFlake;
  varying vec2 vAxis;
  void main(){
    vec2 q = gl_PointCoord*2.-1.;
    q.y *= -1.;
    float u = dot(q,vAxis);
    float v = dot(q,vec2(-vAxis.y,vAxis.x));
    float width = abs(v) * vFlake.z;
    float edge = max(abs(u),width+.34*abs(u));
    float alpha = vFlake.y*(1.-smoothstep(.45,1.,edge));
    float facetLight = .62 + .70*step(0.,v+.15*u);
    gl_FragColor = vec4(vec3(.9,.951,1.)*vFlake.x*facetLight,alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`
