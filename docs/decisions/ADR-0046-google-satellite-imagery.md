# ADR-0046 — Google satellite imagery on the terrain

**Status:** Accepted · 2 Dec 2026. **Source superseded by ADR-0049 (3 Dec 2026): Google refuses satellite tiles to EEA accounts; Mapbox Satellite replaces it.** §11 (sharper inset) and §12 (brightness and saturation) added 2 Dec 2026 at the owner's request; contrast and transparency added to §12 the same day.
**Context:** Owner request: sharp satellite imagery on the ground, readable at building scale. Supersedes the "wait for Kartverket" hold on keyed commercial sources (Norge i bilder can still be added later as a second provider).

## Decision

1. **Source:** Google Maps Platform **Map Tiles API, 2D satellite tiles** (Web Mercator, 256 px JPEG). Checked against Google's docs on 2 Dec 2026:
   - `POST https://tile.googleapis.com/v1/createSession?key=…` with `{ mapType: 'satellite', language, region }` → `session`, `expiry` (two weeks).
   - `GET https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=…&key=…`
   - `GET https://tile.googleapis.com/tile/v1/viewport?session=…&key=…&zoom&north&south&east&west` → `copyright`, `maxZoomRects`. (Path has `/tile/` twice.)
   - A live test from this project (EEA billing address, Norway) returned satellite tiles; zoom 19 is the deepest Google serves over Oslo.
2. **Our terrain stays.** The imagery is a texture on the Kartverket DTM1 mesh; Photorealistic 3D Tiles are not used.
3. **Alignment.** Each terrain vertex gets its own texture coordinate: ENU → lat/lon with the same `unproject` that placed the buildings → Web Mercator pixel in the tile mosaic (second UV set, `texture.channel = 1`). Over a curated site (~0.7 km) a single stretched image would be off by only ~2 cm (measured in `tiles.test.ts`), but the error grows with the square of the frame size, so large imported frames would drift by metres; per-vertex UVs stay within 2 cm everywhere.
4. **Zoom by size.** The deepest zoom ≤ the provider's `maxZoom` (and ≤ 19) whose mosaic fits 4096 px a side and 300 tiles. A curated site (~650 × 790 m) lands on zoom 18 (~0.3 m/px, ~130 tiles). Six downloads at a time.
5. **Provider shape.** `ImageryProvider` = `{ id, prepare(bounds) → { credits, maxZoom }, fetchTile(z, x, y), logo? }`. Tiling, mosaic, draping, counting and fallback are provider-free, so Norway (Norge i bilder WMTS), Denmark (Dataforsyningen) and Sweden (Lantmäteriet) are a new provider each, not a rewrite.
6. **Google's rules.**
   - Google Maps logo (official asset, light-outline variant, 16–19 px high, label "Google Maps") and the viewport `copyright` string stay on screen while imagery is shown.
   - No storage: tiles go `fetch` → bitmap → canvas in memory. Browser HTTP caching only (Google's `Cache-Control` is respected by `fetch`). Nothing in IndexedDB, nothing on disk, no server.
   - Display only: nothing is traced, measured or analysed from the imagery. **Exports leave the imagery out** (the ground falls back to the land-cover tint for the export passes).
7. **Keys.** `VITE_GOOGLE_MAPS_KEY` in `.env` (git-ignored); `.env.example` is committed empty. A browser key is visible to anyone using the site — the protection is the key's restrictions in Google Cloud: API = Map Tiles API only; websites = localhost and the deployed domains; a lowered daily quota; a budget alert.
8. **No key, no imagery.** Without a key — and in unit tests and Playwright runs (`navigator.webdriver`) — the ground is exactly what it was. Tests never call Google.
9. **Failure is calm.** A 403/429 or any failure stops all downloads, keeps the land-cover tint, and shows one line: imagery unavailable. A 401/403 first retries once with a fresh session.
10. **Cost evidence.** Development builds count tiles per page session (and per site) in the console and in a small corner readout. Free tier: 100,000 2D tiles a month, then USD 0.60 per 1,000; default quota 15,000 a day, 6,000 a minute.
11. **A sharper inset over the site.** Once the base image is on screen, a second mosaic covers the study area plus 50 m at the deepest zoom that fits 4096 px and **150 tiles** — zoom 19 (~0.15 m/px) over both curated sites, about 50–100 tiles. It is fetched only when it is deeper than the base, so a large import (whose study area does not fit the cap at a deeper zoom) keeps the one base mosaic. The terrain material samples both textures and takes the inset wherever the inset's own per-vertex UVs (§3) fall inside it; one mesh, so every analysis overlay is unchanged. The credits shown are the base's and the inset's, each named once. If the inset fails, the base stays and nothing is said: the site is only less sharp.
12. **Brightness, contrast, saturation and transparency.** Four sliders in the Layers card (brightness 60–140 %, contrast 50–150 %, saturation 0–150 %, transparency 0–100 %; one Reset) adjust the image as the GPU draws it. Transparency fades the image into the plain ground's own paper tint, so at 100 % the site looks as it does without imagery — the terrain itself stays opaque, so buildings, shadows and the draw tool's ground clicks are unchanged. All four work from shader uniforms — no tile is fetched again and nothing is stored. They show only while the image is on screen, so they are never inert. Checked against the Google Maps Platform Terms (§3.2.3) and the Map Tiles policies on 2 Dec 2026: neither forbids adjusting how the imagery looks on screen; both forbid creating content from it (§6 is unchanged). The ranges are mild on purpose — an adjustment, not a restyle — and the logo and credits are never adjusted. Google's brand guidelines ask that published images not "significantly alter" its imagery: keep edits subtle in screenshots that leave the studio.

## Consequences

- A live, keyed, metered source in the studio — the first. Quota exhaustion degrades to the old ground, never to an error.
- No new dependency.
- Tall buildings look "leaned" in the imagery (satellite photos are off-nadir); footprints and roofs will not coincide for towers. This is the photo, not an alignment error.
- A curated site now costs about 90 base tiles plus 50–100 inset tiles per visit.
- Not done yet: a user switch between imagery and the land-cover tint; the Nordic providers.
