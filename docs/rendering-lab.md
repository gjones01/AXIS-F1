# AXIS F1 rendering lab

Run the API as described in the [project README](../README.md). In `frontend`, run `npm ci` if needed and `npm run dev`. Append the following query to the Vite URL, before the session hash.

```text
/?hero=ultra&circuit=ultra&inspect=hud
```

Each scene accepts `ultra`, `high`, `balanced` or `performance`. Omit a parameter to let the browser choose. Software rendering, unsupported HDR targets and constrained hardware still trigger conservative settings. Without WebGL 2 the home page shows the existing poster and replay uses the SVG plan.

| Tier | Studio | Circuit |
|---|---|---|
| Ultra | 2.88 MP cap, 1152 px planar capture with history, 2048 px variance shadows, 16 depth taps | 1.05 MP cap, 1536 px shadows, up to 36,000 instanced tufts |
| High | 1.42 MP, 768 px planar capture, 1024 px shadows, 10 depth taps | 0.61 MP, 768 px shadows, up to 21,000 tufts |
| Balanced | Compact GLB, 0.42 MP, 384 px planar capture, filtered shadows | Compact cars, 0.32 MP, daylight probe and textured terrain |
| Performance | Compact GLB, 0.32 MP, no reflection pass or postprocessing, 30 FPS cap | 0.15 MP, simplified materials and contact footprints |

The caps are per canvas. Two slow one-second windows reduce pixel cost. Recovery takes six consecutive healthy windows per step. Quality changes leave the camera and telemetry clock alone.

## Inspect a frame

Use `inspect=1` for console access without the overlay. The following commands work in a Vite development build. Configuration reloads the page and keeps the route.

```js
window.axisGraphics.hero
window.axisGraphics.circuit
window.axisGraphics.configure({hero: 'high', circuit: 'balanced', off: 'history,bounce'})
window.axisGraphics.configure({hero: 'ultra', circuit: 'ultra', off: ''})
```

The comma-separated `off` list accepts `shadows` for both scenes, `banks,mirror,history,bounce,focus,bloom,haze,post` for the studio and `clouds,probe,grass,vapor` for replay. Switch off one effect at a time. Compare the same camera pose or seek to the same replay time. The controls and timer queries are omitted from production.

Frame intervals cover the last 180 active submissions. CPU pass times include command submission. GPU timings use asynchronous disjoint timer queries when available. Pass values are moving averages of sampled executions. Memory estimates include geometry buffers, texture budgets and render targets. Driver overhead, browser compositing, transient allocations and shared GPU memory are outside that estimate.

## Rendering decisions

- Both interactive scenes use Three.js r174 and WebGL 2. The [WebGPU migration guide](https://threejs.org/manual/pages/webgpurenderer.html) requires porting custom GLSL hooks. The [PMNDRS reflection integration](https://pmndrs.github.io/reflections/guides/three) targets r187 or newer. Its [first two showcase videos](https://github.com/pmndrs/reflections) average 64 renders per saved frame. An isolated comparison of the two backends with stock physical shading cannot establish parity for the production shaders.
- The floor has a known plane. A reflected camera can capture offscreen bodywork that [screen-space ray marching](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/tsl/display/SSRNode.js) misses. Ultra reprojects one previous capture, checks its depth and clips its radiance. Cuts, gaps and navigation invalidate history. Body shading uses current-frame horizon samples for local occlusion and a short diffuse bounce. Full [temporal AA](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/tsl/display/TRAANode.js), [SSGI](https://threejs.org/docs/pages/SSGINode.html) and [temporal denoising](https://github.com/pmndrs/denoiser) would need reliable motion and visibility for spinning wheels, transparent strands and seeking. The separate `/studio-still.html` page uses [progressive path tracing](https://github.com/gkjohnson/three-gpu-pathtracer) for a stationary reference only.
- The circuit uses filtered sunlight with a stable shadow grid, a prefiltered daylight sky and world-space surface detail. Grass bends around fixed roots, a principle also explored in [Bruno Simon’s grass shader](https://github.com/brunosimon/folio-2025/blob/main/sources/Game/World/Grass.js). The [surface textures](../frontend/src/circuit-textures/credits.md) are CC0. [FIA cross sections](https://www.fia.com/sites/default/files/list_of_requirements_for_the_circuit_drawing_2024.pdf#page=6) inform the profiles. Widths, barriers, markings, vegetation and runoff are illustrative.
- Each car samples its own recorded times. The [archive exporter](https://github.com/TracingInsights-Archive/2025/blob/main/tel.py#L314) reduces open DRS codes to a binary signal. Unknown events never activate the wing. Wheel phase integrates speed over actual sample intervals. Steering, trails and brake glow are visual cues. The renderer never feeds values back to the analysis.
