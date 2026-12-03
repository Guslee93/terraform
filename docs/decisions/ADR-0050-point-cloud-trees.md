# ADR-0050 — Point-cloud trees

**Status:** Accepted · 3 Dec 2026
**Context:** Owner request. The instanced leaf-cluster trees read as solid objects. The owner asked for trees that read as a point cloud, the look first tried on `run7/identity-lab` (`TF-VIS-029`). Handoff: `docs/handoffs/point-cloud-trees.md`.

## Decision

1. **Trees are one `THREE.Points` object** (`src/scene/PointVegetation.tsx`). Each tree is 120 seeded points on a porous shell of its canopy ellipsoid plus 4 trunk points (`src/scene/vegetationPoints.ts`, renderer-free and unit-tested). The same trees always give the same points.
2. **Placement and size are unchanged.** Water and proposed masses still remove trees (ADR-0024, D29), and each tree is sized by `treeFrame`, so laser-measured trees keep their measured height and crown (ADR-0047).
3. **Look.** Screen-stable 2.5 px round dots in six foliage greens, dark to light (`VEGETATION_GREENS`). Each tree leans to its own shade, so some trees read dark and some light; inside a tree the points mix shades up to 1.5 steps either side, a little lighter at the top of the crown, with a small brightness jitter. Trunk points take the darkest green. Colours go into the vertex buffer in linear space; gamma colours read as washed-out dust.
4. **Cost.** Distance thinning: full density within 600 m of the site origin, 40 % to 1200 m, 15 % beyond. Points take no raycasts, so they never block picking or orbiting. All render profiles draw the same points.
5. **Exports.** The depth, white-model and analysis passes hide the points, as they hide fat lines; the still keeps them.
6. **The image's look applies to the trees.** While the satellite image is shown, its Brightness, Contrast and Saturation sliders (ADR-0046 §12) apply to the tree points too, through the same GLSL (`IMAGERY_LOOK_GLSL`, `patchLookShader`), so photo and trees stay in one key. Transparency stays the image's own: the trees never fade. Without the image, and in exports, the trees take the default look.

## Consequences

- Trees cast no shadows in the viewport. The sun analyses never counted trees (ADR-0021), so no analysis number changes.
- `Trees.tsx` and `foliage.ts` stay in the tree, unused by the viewport: swapping the one line in `ViewportCanvas.tsx` back restores the mesh trees.
- From the default camera the dots of one tree merge, so trees read as soft clusters; the porous look shows close up. `CANOPY_POINTS` and `POINT_SIZE_PX` are the knobs.
