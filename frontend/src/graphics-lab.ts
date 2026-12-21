import type * as THREE from 'three'

// All callers are behind Vite's DEV constant. No inspector, timer queries,
// quality overrides or URL parsing are shipped in the production chunks.
type SceneName = 'hero' | 'circuit'
type Sample = Record<string, unknown>
type Options = Partial<Record<'inspect' | 'off' | SceneName, string>>
type Lab = Partial<Record<SceneName, Sample>> & { configure: (changes: Options) => void }
declare global { interface Window {axisGraphics?: Lab} }

function configure(changes: Options) {
  const url = new URL(location.href)
  for(const [key,value] of Object.entries(changes)) {
    if(value) url.searchParams.set(key,value)
    else url.searchParams.delete(key)
  }
  location.href = url.href
}

// Count unique resident attribute buffers once. Textures and targets are
// budgeted by the owning scene. Driver bookkeeping and swap chains are opaque.
function geometryBytes(scene: THREE.Scene) {
  const arrays = new Set<ArrayBufferLike>()
  scene.traverse(obj => {
    const g = (obj as THREE.Mesh).geometry
    if(!g) return
    if(g.index) arrays.add(g.index.array.buffer)
    for(const a of Object.values(g.attributes)) arrays.add(a.array.buffer)
  })
  let bytes=0
  for(const a of arrays) bytes+=a.byteLength
  return bytes
}

export function graphicsLab(name: SceneName, renderer: THREE.WebGLRenderer, scene: THREE.Scene,
                            tier: string, targetBytes: () => number) {
  const inspect = new URLSearchParams(location.search).get('inspect')
  if(!inspect) return
  const lab = window.axisGraphics ??= {configure}
  const gl = renderer.getContext() as WebGL2RenderingContext
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  const device = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
  const hud = inspect==='hud' ? document.createElement('pre') : null
  if(hud) {
    hud.style.cssText = 'position:fixed;z-index:99999;right:6px;bottom:6px;max-width:94vw;padding:10px;margin:0;color:#eee;background:#050607eb;white-space:pre-wrap;pointer-events:none;font:11px/1.5 monospace'
    document.body.appendChild(hud)
  }
  const stats: Sample = {renderer:'Three.js WebGLRenderer', backend:'WebGL 2', device,
    tier:tier==='low'?'performance':tier}
  const pending: {query: WebGLQuery; label: string}[]=[]
  const gpu:Record<string,number>={},cpu:Record<string,number>={}
  const frameTimes:number[]=[],cpuTimes:number[]=[]
  let start=0, last=0, frames=0, passStart=0, active=false
  let idleTimer=0
  function markIdle() {
    if(performance.now()-last<480) {
      idleTimer=window.setTimeout(markIdle,500)
      return
    }
    stats.fps=null
    stats.frames=frames
    if(hud) hud.textContent=hud.textContent?.replace(/^.* FPS .*$/m,'Idle') ?? ''
  }
  const rounded=(x:number)=>Math.round(x*100)/100
  const record=(out:Record<string,number>,pass:string,value:number)=>{
    out[pass]=rounded(pass in out ? .85*out[pass]+.15*value : value)
  }
  // A prime stride also samples the half- and quarter-rate mirror.
  const cadence=7
  function poll() {
    if(!pending.length) return
    const invalid=gl.getParameter(ext.GPU_DISJOINT_EXT)
    if(invalid) for(const k of Object.keys(gpu)) delete gpu[k]
    while(pending.length) {
      const {query,label}=pending[0]
      if(!invalid && !gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE)) break
      if(!invalid) record(gpu,label,gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6)
      gl.deleteQuery(query)
      pending.shift()
    }
  }
  renderer.info.autoReset=false
  return {
    begin() {
      start=performance.now()
      if(last && start-last<500) {
        frameTimes.push(start-last)
        if(frameTimes.length>180) frameTimes.shift()
      } else {
        frameTimes.length=cpuTimes.length=0
      }
      last=start
      frames++
      renderer.info.reset()
      if(frames%cadence===1) poll()
    },
    pass(label:string) {
      passStart=performance.now()
      if(!ext || frames%cadence!==1 || pending.length>=18) return
      const query=gl.createQuery()
      if(!query) return
      gl.beginQuery(ext.TIME_ELAPSED_EXT,query)
      pending.push({query,label})
      active=true
    },
    endPass(label:string) {
      if(active) gl.endQuery(ext.TIME_ELAPSED_EXT)
      active=false
      record(cpu,label,performance.now()-passStart)
    },
    end(scale:number, techniques:string) {
      cpuTimes.push(performance.now()-start)
      if(cpuTimes.length>180) cpuTimes.shift()
      lab[name]=stats
      if(frames>2 && frames%15 && frameTimes.length>1) return
      window.clearTimeout(idleTimer)
      idleTimer=window.setTimeout(markIdle,500)
      const ordered=frameTimes.slice().sort((a,b)=>a-b)
      const pct=(p:number)=>ordered.length ? rounded(ordered[Math.floor((ordered.length-1)*p)]) : null
      const average=(a:number[])=>a.reduce((s,v)=>s+v,0)/a.length
      const {calls,triangles,points,lines}=renderer.info.render
      const {textures,geometries}=renderer.info.memory
      const canvas=renderer.domElement
      Object.assign(stats,{
        fps:ordered.length ? rounded(1000/average(ordered)) : null,
        frameMs:{p50:pct(.5),p95:pct(.95),p99:pct(.99)},frames,
        resolution:canvas.width+' × '+canvas.height,scale,calls,triangles,lines,points,textures,geometries,
        estimatedMiB:rounded((geometryBytes(scene)+targetBytes())/1048576),
        submitMs:rounded(average(cpuTimes)),cpuPassMs:cpu,gpuPassMs:ext?gpu:'unavailable',techniques
      })
      if(hud) hud.textContent=[
        name+' / '+stats.tier+' / WebGL 2 / '+stats.resolution, String(device).slice(0,78),
        (stats.fps??'idle')+' FPS · p50/95/99 '+[pct(.5),pct(.95),pct(.99)].join('/')+' ms',
        calls+' calls · '+triangles+' triangles · ~'+stats.estimatedMiB+' MiB',
        'CPU submit '+stats.submitMs+' ms · GPU '+(ext?JSON.stringify(gpu)+' ms':'unavailable'),techniques,
      ].join('\n')
    },
    dispose(){
      window.clearTimeout(idleTimer)
      if(active) gl.endQuery(ext.TIME_ELAPSED_EXT)
      for(const item of pending) gl.deleteQuery(item.query)
      if(lab[name]===stats) delete lab[name]
      hud?.remove()
      renderer.info.autoReset=true
    }
  }
}
export type GraphicsLab = ReturnType<typeof graphicsLab>
