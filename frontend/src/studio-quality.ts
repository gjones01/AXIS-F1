// Pick the mesh and shader family once. Change only pixel cost while the hero
// is live, so a quality change never restarts the camera or recompiles the car.
export function studioQuality(gl: WebGL2RenderingContext, smallTouch: boolean, scene: 'hero'|'circuit' = 'hero') {
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  const device = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : ''
  const software = /swiftshader|llvmpipe|softpipe|basic render|software rasterizer|lavapipe/i.test(device)
  const discrete = /geforce rtx|radeon rx [67]\d{3}|radeon rx 9\d{3}|apple m\d+ (pro|max|ultra)/i.test(device)
  const cores = navigator.hardwareConcurrency || 4
  const half = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))
  const samples: Int32Array = half ? gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) ?? new Int32Array() : new Int32Array()
  const constrained = software || !half || cores <= 2 || gl.getParameter(gl.MAX_TEXTURE_SIZE) < 4096
  const integrated = /intel|mali|adreno|apple gpu|powervr|radeon\(tm\) graphics/i.test(device)
  const params = import.meta.env.DEV ? new URLSearchParams(location.search) : null
  const requested = params?.get(scene)
  const disabled = params?.get('off')?.split(',')
  const enabled = (name:string) => !disabled?.includes(name)
  // Overrides never require unsupported render targets or MSAA.
  const tier = constrained || requested==='performance' ? 'low'
    : requested==='balanced' || requested==='high' || requested==='ultra' ? requested
    : smallTouch || integrated || cores <= 4 ? 'balanced'
    : discrete && samples[0] >= 4 && cores >= 8 ? 'ultra' : 'high'
  const compact = tier === 'balanced' || tier === 'low'
  const shadowSize = !enabled('shadows') ? 0 : { low: 0, balanced: 512, high: 1024, ultra: 2048 }[tier]
  const mirrorWidth = !enabled('mirror') ? 0 : { low: 0, balanced: 384, high: 768, ultra: 1152 }[tier]
  const budget = { low: 320000, balanced: 420000, high: 1420000, ultra: 2880000 }[tier]
  const density = { low: .9, balanced: smallTouch ? 1.65 : 1, high: 1.4, ultra: 2 }[tier]
  const post = tier !== 'low' && enabled('post') && (!compact || !!samples[0])
  const msaa = post && (!compact || cores >= 6) ? Math.min(samples[0] || 0, 4) : 0
  const circuit = {
    low: { pixels: 150000, density: 1.1, shadow: 0, grass: false },
    balanced: { pixels: 320000, density: 1.65, shadow: 0, grass: false },
    high: { pixels: 610000, density: 2, shadow: 768, grass: true },
    ultra: { pixels: 1050000, density: 2.5, shadow: 1536, grass: true },
  }[tier]
  return { tier, circuit, enabled, software, compact, half, shadowSize, mirrorWidth, post, msaa, budget, density }
}

// Time windows avoid reacting to isolated shader, navigation or resize stalls.
// Recovery needs six healthy seconds, versus two slow ones to shed work.
export function frameBudget() {
  let cost = 0, count = 0, pressure = 0, level = 0
  return {
    get scale() { return [1, .84, .69, .56][level] },
    get reflection() { return level < 2 },
    get fine() { return level === 0 },
    get bloom() { return level < 2 },
    observe(ms: number) {
      if (ms <= 0 || ms > 500) return false
      cost += ms
      count++
      if (cost < 1000) return false
      const mean = cost / count
      cost = count = 0
      if (mean > 23 && level < 3) pressure = Math.max(0, pressure) + 1
      else if (mean < 18.5 && level > 0) pressure = Math.min(0, pressure) - 1
      else pressure = 0
      if (pressure < 2 && pressure > -6) return false
      level += pressure > 0 ? 1 : -1
      pressure = 0
      return true
    },
  }
}
