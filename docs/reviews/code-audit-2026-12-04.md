# Whole-codebase audit, 2026-12-04

Scope: everything under `src/` at `origin/main` de0c2a3, plus `scripts/wind-wasm/lbm.rs`. Six read-only
reviewers (wind; sun and other analyses; import, sites and lib; scene core; editor, massing and
scenarios; UI and app) each traced their area. Every finding below was checked against the code
before it was fixed. Lead: Claude Opus 5.5.

Baseline before the changes: lint, typecheck, 1,255 unit tests, build and 49 Playwright specs passed.

## Fixed — correctness

| Area | Defect | Fix | Evidence |
|---|---|---|---|
| Import | A water relation with two or more outer rings gave every ring the same id; `assemble` then threw "Duplicate package feature IDs" and the whole import failed. | Each ring gets `relation/<id>#n`. | `water.test.ts` |
| Import | One pond or fountain in the OpenStreetMap answer turned off the tile-water fallback, so the sea (`natural=coastline`, never an area) and lakes or riverbanks that reach past the frame (their relations cannot close) vanished. | When the OSM areas cover less than half the tiles' water, the tile outline is used, with the `water-coarse` warning. OSM data is kept for the mapped trees. | `assemble.test.ts` |
| Sun hours | Roof cells had no back-face test: the north pitch of a 45° gable got the full 5.75 h on 21 December, as much as the south pitch. | The roof normal, from the roof's slope, removes sun behind it. Now 0 h. | `circleSunHours.test.ts` |
| Sun hours | Façade vertices inside a neighbouring building (party walls, a tier's lower part) counted as 0 h, which pulled the façade median down on terraced blocks. | Buried vertices are left out of the median. The mesh is unchanged. | `circleSunHours.test.ts` |
| Wind | Upsampling the upper slices read solid coarse cells as still air, so the lifted map showed false calm along façades and hid corner speed-ups (−23 % mean on fluid cells next to a building). | Solid taps are left out and the weights renormalised. | `flowRunner.test.ts` |
| Wind | 3D streamlines were drawn as soon as the ground had settled, sampling the highest *solved* slice; lines above a roof stopped at buildings beneath them until the stack completed. Roof colours had the same fallback. | 3D lines wait for the complete stack; a roof uses the top slice only once the stack is complete. | reading; scene tests |
| Wind | Flat streamlines at 2 m used the slice without downwash, so they disagreed with the heatmap at tower bases. | At 2 m the lines use the ground field. | reading |
| Wind | With reduced motion, still trails kept their old colours when the reference wind changed. | `lut` added to the effect's dependencies. | reading |
| Editor | A roof drag past 1 or 40 storeys previewed an inside-out block, and on release the whole drag was refused. | The storey count is clamped to the scenario's limits. | `interaction.test.ts` |
| Water card | When the 1 m terrain failed to load, the card, the panel and the viewport said "Tracing…" forever. | The failure is shown in all three places. | reading |
| Sun card | Roof solar showed "Computing…" forever on a frame with no buildings. | An empty result reads "No roofs to assess". | reading |
| Keyboard | While "Move circle" was on, arrow keys in the radius or time slider also moved the circle. | Arrows in a focused form control are left to that control. | reading |
| App | A stray `%` in the URL hash (`/about#%zz`) crashed the app into its error boundary. | The hash is decoded inside `try`. | reading |
| Screen readers | Sun playback queued an announcement every 50 ms. | The readout is not live while playing. | reading |
| Snow | `period.to` was wrong when a winter with gaps was dropped. | Last winter + 1. | reading |

## Fixed — smoothness

| Defect | Fix | Measured |
|---|---|---|
| The point-cloud trees (115k points on Compact Infill) were rebuilt and re-uploaded on every pointer move while drawing or dragging, because they were memoised on the whole editor state. That also pushed Auto quality down to Low for the session. | Memoised on the committed document; trees re-cull once on release. | 22 ms + ~2.7 MB upload per pointer move → none. |
| Crossing a tree LOD distance re-created and re-uploaded the point buffers. | Three geometries built once; the band swaps between them. | |
| Sky view (VSC) ran on the main thread on every pointer move of a drag. | The drag holds the last committed result; it updates on release. | ~70–100 ms per pointer move → none. |
| The wind demo set React state every animation frame, re-rendering the whole studio 60 times a second. | The orbit angle is a ref read in `useFrame`. | |
| The flow worker copied the whole velocity stack every 60 ms tick, then threw most copies away. | Unfinished upper-slice ticks return nothing. | ~140 MB of garbage per solve → a copy per posted result. |
| Every slice the worker posted re-traced the flat streamlines (~50 ms on the main thread) although their field had not changed. | The trace is keyed on the field it draws. | |
| Wind trails uploaded their full 1.5 MB buffers every frame and allocated an array per particle per frame. | Upload only the drawn range; write the six floats directly. | |
| Sweep cell selection ran a bare polygon test against every building. | Bounding boxes first (`footprintTester`). | 434 ms → 40 ms at r = 250 m (worker). |
| `wayPoints` rebuilt the node index for every way. | One index per response. | 12,768 ms → 13 ms on a 30k-node, 4k-way frame (main thread, during import). |
| The mist pass created a `MediaQueryList` every frame. | One list, read every frame. | |

## Rust / WebAssembly

The LBM wind kernel is already Rust → Wasm (ADR-0045). `lbm.rs` was checked line by line against
`lbm.ts`: same operation order, f64 intermediates and f32 stores, in-bounds indexing, and views
re-read after memory growth. No other kernel justifies a port. The remaining hot spots (sun-hours rays,
VSC, imports) were algorithmic and are fixed above, or already off the main thread and debounced. A
port of the sun-hours ray loop was estimated at 1.5–2×, not worth a second toolchain.

## Not changed

- `updateTier` shifts any tier above the edited one's old top, stacked or not. No UI makes multi-tier
  volumes yet.
- Backup import does not check that a scenario id belongs to the target site. Import is not wired in.
- The worker hooks (sun hours, roof solar, runoff) set no `onerror`. No input that throws was found.
- `frameloop="always"`: the plot mist drifts continuously by design (ADR-0048), so demand rendering
  would freeze it.
- Toggling Ground during the imagery inset load re-requests the base tiles, and an export re-sets the
  drape UVs. Both are minor.
- `src/scene/Trees.tsx` is no longer imported anywhere.

## After the changes

Lint and typecheck are clean, 1,261 unit tests pass (4 skipped), the build passes, and the Playwright
suite against the production build passes 49 with 12 skipped, the same as the baseline.
