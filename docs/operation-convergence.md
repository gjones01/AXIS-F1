# AXIS F1 · Operation Convergence

Two rendering experiments on the automotive rendering branch. Both run in the existing Three.js WebGL 2 scenes. No changes to the database, comparison API, alignment or recorded time series are required.

## Convergence

Open Home on a fresh page load. The worker transforms the existing GLB’s triangles into studio space, measures their areas and samples a stratified distribution. Each target stores a position, a transformed normal and a signed finish identifier. The sign distinguishes the rolling assemblies. The worker transfers these buffers and exits.

One point draw evaluates flight and projected velocity from elapsed time. A cross-axis wave field introduces curl. The particles and physical materials evaluate the same arrival function at each surface location. Wheels, wings, chassis, cockpit and paint have overlapping arrival times. The surface gains its existing clearcoat as the fragments settle. The last flecks follow the studio’s actual airflow curves.

| Elapsed from first drawable frame | Browser capture |
|---|---|
| 1.54 s | [Front wing, wheels and chassis assembling](media/convergence/assembly.png) |
| 2.02 s | [Paint and carbon surfaces forming](media/convergence/surface.png) |
| 2.87 s | [Ignition and the handoff to airflow](media/convergence/ignition.png) |

The shot runs for 4.73 seconds after preparation. Skip, keyboard input, navigation and reduced motion bypass it. A slow fetch has a 4.7 second startup cutoff. The browser can play the existing sound cue only after audio is unlocked and if sound is enabled. Returning Home uses the normal navigation shot.

## Spacetime

Compare qualifying laps, then select **Spacetime** in the circuit panel. Drag to orbit, scroll or pinch to zoom, and use the driver buttons to prioritize overlapping cars. Hover to inspect a moment on all five charts. Click a car or use the time slider and **Time lens** to inspect a corner. Use **Seek** to return paused, **Play from here** to resume, or **Replay** to discard the inspection.

[Pullback](media/convergence/reconstruction.png) · [Full lap](media/convergence/overview.png) · [Time lens](media/convergence/lens.png) · [Speed](media/convergence/speed.png) · [DRS](media/convergence/drs.png) · [Estimated delta](media/convergence/delta.png)

The 1, 0.5 and 0.25 second intervals start at lap time zero. Restricting the chart range clips that grid. Each lap uses its own timestamp sequence and existing replay pose function. The lens adds samples within two seconds of the selected station on each lap, at 0.25 or 0.125 second spacing. Screen-size compensation enlarges cars at a distance while their centres stay on their recorded trajectories. Dense overlaps can hide the other car.

Speed and throttle interpolate between available samples. Brake, gear and DRS stay discrete. Missing positions split the path. The delta compares equal lap progress, with measured sector boundaries and estimated differences inside each sector. The charts show that station, while a complete replay advances both cars on one elapsed clock. A partial replay seeks by aligned progress.

## Measurements

Chromium on Windows, NVIDIA GeForce RTX 5060 Ti, ANGLE D3D11. The desktop viewport was 1536 × 864 for Home and 1920 × 1080 for replay. These figures describe browser frame submissions on one machine. The mobile checks emulated a 390 × 844 touch viewport on that GPU.

| Studio tier | Fragments | Point buffers | Estimated scene memory during assembly | Warm frame interval, p95 |
|---|---:|---:|---:|---:|
| Ultra | 250,000 | 3.81 MiB | 224.63 MiB | 16.8 ms |
| High | 140,000 | 2.14 MiB | 97.93 MiB | 16.8 ms |
| Balanced | 62,000 | 0.95 MiB | 34.17 MiB | 16.8 ms |
| Performance | 25,000 | 0.38 MiB | 5.74 MiB | 33.5 ms |

The browser inspector estimates geometry and render targets. It excludes the driver, browser compositor and transient working memory. The point buffers use 16 bytes per target and are released after 3.7 seconds or on skip. GPU pressure reduces resolution and point count. A cold run can still stall during setup. A warm Ultra run sustained about 60 FPS during the full-density phase.

At Spa, two 2025 laps produced 202 ghosts at 1 second and 808 at 0.25 seconds. The dense overview used seven draw calls and an estimated 62.3 MiB. A 2.1 second continuous keyboard orbit submitted 505 frames with a 4.3 ms p95 interval. Initial reconstruction had a 75 ms worst frame. A settled inspection waits for input. Browser tests also covered Suzuka and the Hungaroring.

The comparisons used saved API responses. A separate check matched the position and yaw of 13,052 quarter-second samples across 19 comparisons from 17 weekends against the replay functions. No live database was needed. See the [rendering lab](rendering-lab.md) for development quality controls and measurements. Add `off=convergence` to bypass the assembly in development.

## Implementation references

- The [Three.js compute demo](https://github.com/mrdoob/three.js/blob/dev/examples/webgpu_compute_particles.html) and [linked particles](https://github.com/mrdoob/three.js/blob/dev/examples/webgpu_tsl_vfx_linkedparticles.html) store and advance particle state on the GPU. These shots have known endpoints. Evaluating their paths directly in the vertex shader supports skipping and avoids a second renderer. The [WebGPU migration guide](https://threejs.org/manual/pages/webgpurenderer.html) describes the port required for the studio’s GLSL hooks.
- [MeshSurfaceSampler](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/math/MeshSurfaceSampler.js) uses a cumulative face distribution. The worker walks a combined distribution for all transformed meshes, shuffles output slots and retains material groups. [Curl noise](https://www.cs.ubc.ca/~rbridson/docs/bridson-siggraph2007-curlnoise.pdf) and [Gommage](https://tympanus.net/codrops/2026/01/28/webgpu-gommage-effect-dissolving-msdf-text-into-dust-and-petals-with-three-js-tsl/) informed the motion and shared dissolve boundary.
- [TripsLayer](https://github.com/visgl/deck.gl/blob/master/modules/geo-layers/src/trips-layer/trips-layer.ts) interpolates timestamps along segments. Here the time field drives a reversible wave, and separate segment endpoints keep DRS and braking edges sharp. Projected wheelbase hit tests avoid synchronous [GPU picking](https://threejs.org/manual/en/picking.html). Selected-driver depth priority keeps the chosen car readable at crossings without the extra targets of [weighted blended transparency](https://jcgt.org/published/0002/02/09/). This is an approximation for overlapping translucent surfaces.
- The project retains its [MIT-licensed Three.js dependency](https://github.com/mrdoob/three.js/blob/dev/LICENSE) and existing car permissions. The shaders and sampling code were written for AXIS F1. No assets or code from third-party showcases were imported.
