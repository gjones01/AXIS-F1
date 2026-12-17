// Pick the mesh and shader family once. Change only pixel cost while the hero
// is live, so a quality change never restarts the camera or recompiles the car.
export function studioQuality(gl: WebGL2RenderingContext, smallTouch: boolean) {
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  const device = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : ''
  const software = /swiftshader|llvmpipe|softpipe|basic render|software rasterizer|lavapipe/i.test(device)
  const discrete = /geforce rtx|radeon rx [67]\d{3}|radeon rx 9\d{3}|apple m\d+ (pro|max|ultra)/i.test(device)
  const cores = navigator.hardwareConcurrency || 4
  const half = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))
  const samples: Int32Array = half ? gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) : new Int32Array()
  const constrained = software || !half || cores <= 2 || gl.getParameter(gl.MAX_TEXTURE_SIZE) < 4096
  const integrated = /intel|mali|adreno|apple gpu|powervr|radeon\(tm\) graphics/i.test(device)
  const tier = constrained ? 'low' : smallTouch || integrated || cores <= 4 ? 'balanced'
    : discrete && samples[0] >= 4 && cores >= 8 ? 'ultra' : 'high'
  const compact = tier === 'balanced' || tier === 'low'
  const shadowSize = { low: 0, balanced: 512, high: 1024, ultra: 2048 }[tier]
  const mirrorWidth = { low: 0, balanced: 384, high: 640, ultra: 896 }[tier]
  const budget = { low: 320000, balanced: 420000, high: 1200000, ultra: 2100000 }[tier]
  const density = { low: .9, balanced: smallTouch ? 1.65 : 1, high: 1.3, ultra: 1.75 }[tier]
  const post = !constrained && (!compact || !!samples[0])
  const msaa = post && (!compact || cores >= 6) ? Math.min(samples[0] || 0, 4) : 0
  return { tier, software, compact, half, shadowSize, mirrorWidth, post, msaa, budget, density }
}

// Time windows avoid reacting to isolated shader, navigation or resize stalls.
// Recovery needs six healthy seconds, versus two slow ones to shed work.
export function frameBudget() {
  let cost = 0, count = 0, pressure = 0, level = 0
  return {
    get scale() { return [1, .84, .69, .56][level] },
    get reflection() { return level === 0 },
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
