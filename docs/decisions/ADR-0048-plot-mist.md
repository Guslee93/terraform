# ADR-0048 — Mist around the plot

**Status:** Accepted · 2 Dec 2026
**Context:** Owner request. The misty vignette (#37) faded the edges of the *screen*, so it covered whatever happened to be at the edge of the view, the plot included, and moved with the camera. The owner asked for the mist to lie around the plot instead: the working area clear, the context around it fading into light mist and low cloud.

## Decision

1. **The mist lives in the scene, not on the screen.** The CSS overlay (`ViewportMist`, `.tf-mist`) is removed. A post-processing effect (`src/scene/PlotMistEffect.ts`) runs after ambient occlusion and before tone mapping, in linear light, so solid mist is exactly the viewport background.
2. **Where.** Clear inside the plot's bounding box plus 10 m (study areas are axis-aligned rectangles; an import's is its frame). Outside, the mist thickens with distance from that box (rounded corners) and is solid by the nearest terrain edge, so the edge of the terrain block is never seen. At least 40 m wide when the context is thin. `plotMistFrame` in `src/scene/siteGeometry.ts`, unit-tested.
3. **How it looks.**
   - *Mist on surfaces:* each pixel's surface is rebuilt from the depth buffer and fades towards the background with its distance from the box, broken up by low-frequency noise (banks, wisps); taller things stand out of it a little longer than the ground.
   - *Low cloud:* a layer 40 m deep over the ring, ray-marched in 8 jittered steps along each view ray, clumpy and densest at the ground, so mist lies in front of buildings and not only on them. The march is clipped to the layer and to the ring's outer box, and skips the clear box.
   - Static: no drift, so nothing moves for reduced-motion users and the frame does not change on its own.
4. **Where it runs.** It is part of the composer, which mounts on every profile at every canvas width — phones included — with ambient occlusion only on High and Balanced, and only on canvases ≥ 640 px (ADR-0005 §3). Only a software renderer (no GPU) leaves the composer off, where the camera-distance fog alone softens the far context. *Amended 4 Dec 2026:* the composer used to stay off on Low too, so when the frame-budget watch dropped Auto to Low a few seconds in, the mist switched off in front of the owner; it now stays, and its drift is kept across composer rebuilds.
5. **Exports.** The still is the composer's frame, so it carries the mist as it carries AO; the depth, white-model and analysis passes are rendered directly and do not.

## Consequences

- The plot and anything on it are never misted; analysis results drawn outside the plot (an analysis circle moved into the context) can be.
- One full-screen pass with a short ray march where the ring is in view. The frame-budget watch (ADR-0018) drops Auto to a lower profile on a GPU that cannot keep up; that sheds shadows and ambient occlusion, not the mist.
- The box is the study area's bounding box. A study area that is not a rectangle would leave some context clear near its corners; a distance-field texture is the upgrade if that ever matters.
