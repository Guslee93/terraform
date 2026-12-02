# ADR-0047 — Trees from Kartverket's laser data

**Status:** Accepted · 2 Dec 2026
**Context:** Owner request: real vegetation. Google's imagery may not be traced or machine-read (ADR-0046), so the trees come from open data we are allowed to measure. Imported Norwegian frames already download Kartverket's 1 m surface model (DOM) for roofs (ADR-0022).

## Decision

1. **Source.** Kartverket's national laser height models, CC BY 4.0, from the same WCS as the roofs:
   - surface (DOM, first return): `wcs.hoyde-dom-nhm-25833`, coverage `nhm_dom_topo_25833` — already fetched;
   - terrain (DTM, ground): `wcs.hoyde-dtm-nhm-25833`, coverage `nhm_dtm_topo_25833` — one more request per import, same bounds and size, so the two rasters share a grid.
2. **Canopy height = surface − terrain.** No data and below-ground noise count as ground.
3. **Trees are crown peaks** (`detectTrees`, `src/features/import/canopy.ts`, renderer-free):
   - mapped building footprints, grown by 1.5 m, are masked out;
   - a 3 × 3 mean removes lidar speckle;
   - a peak over **3 m** (below that: shrubs, cars, hedges) is a candidate; tallest first, a peak closer than 2–5 m (by height) to a kept tree is the same crown;
   - **flat tops are not crowns:** a crown falls away by more than 0.3 m within 2 m of its top in every direction; a bridge deck, shed or unmapped building stays level in at least two directions and is dropped;
   - **height** = highest raw sample at the peak; **crown radius** = mean distance, over eight directions, until the canopy falls below half the height or rises into the next crown (1–8 m).
4. **Placement rules unchanged:** off water (ADR-0024), off buildings, deduplicated, capped at 3,000.
5. **Priority:** laser trees replace OpenStreetMap trees and the illustrative grid whenever both models came back. Otherwise the old order holds. A failed terrain download never costs the roofs.
6. **Schema:** a tree is `[east, north]` or `[east, north, height, crown]`. Older saved imports still load.
7. **Drawing:** a measured tree's canopy top sits at its height and its width is its crown; shape follows the ratio (tall if height > 3.2 × crown). Position-only trees keep the illustrative size.
8. **Claims:** the site panel says how many crowns were found, from what, and that a small back-yard structure can read as a tree. Not a tree survey; no species.

## Evidence

- Unit tests: synthetic crowns on sloped ground (position < 1 m, height ±0.5 m), touching crowns separated, a bridge deck dropped, a crown on/beside a building dropped, shrubs dropped, no-data safe; an import test end to end; tree sizing in the renderer.
- Real data, 200 × 200 m over Sofienbergparken, Oslo: 197 trees in ~60 ms; crowns in the park found one per tree; roofs removed by the footprints.

## Consequences

- One extra ~2.5 MB request per Norwegian import.
- **Curated sites are unchanged**: their packages are built offline from OpenStreetMap and do not read the laser data. Rebuilding them with laser trees is a builder change (`scripts/build_site_packages.py`).
- Trees are still **not in the analyses**: sun hours, shadows and wind ignore them (ADR-0021's limitation stands). With measured heights and crowns, adding them is now possible and is the next step.
- Very large crowns can come out as two trees; dense, even woods can merge neighbours.
