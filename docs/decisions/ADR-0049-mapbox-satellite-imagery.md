# ADR-0049 — Mapbox Satellite in place of Google

**Status:** Accepted · 3 Dec 2026. Replaces the source in ADR-0046 §1, §6 and §7. The rest of ADR-0046 (our terrain, per-vertex alignment, zoom by size, the inset, the sliders, the calm fallback, no storage, exports without imagery) is unchanged.
**Context:** On 3 Dec 2026 the live site showed "Satellite imagery unavailable". Google's `createSession` now answers 403: *satellite tiles and 3D tiles are not available for your account and region*. Google's EEA notice (developers.google.com/maps/comms/eea/map-tiles) says satellite 2D tiles are unavailable to projects on an EEA billing account, effective 8 July 2025. The test of 2 Dec that returned tiles was the exception ADR-0046 warned could be revoked. No code change brings them back.

## Options compared (3 Dec 2026, same spot over Compact Infill, same ground scale)

| Source | What covers Oslo | Result |
|---|---|---|
| **Mapbox Satellite** | Aerial photography at the deep zooms (Vexcel city coverage) | Sharpest: straight-down orthophoto, roof vents and parked cars crisp at zoom 19, still clean past it; same over Sloped Edge |
| Esri World Imagery | WorldView-3, 0.31 m, March 2026 (Esri's own metadata) | Good, but satellite: buildings lean, winter shadows |
| MapTiler Satellite | Not stated for Norway | Visibly softer than both at zoom 19 |
| Norge i bilder (Kartverket) | National orthophoto | Licence *Norge digitalt begrenset*: only for Norge digitalt parties, not a public site |

The owner asked for the source with the best resolution: Mapbox.

## Decision

1. **Source:** Mapbox Raster Tiles API, tileset `mapbox.satellite`: `GET https://api.mapbox.com/v4/mapbox.satellite/{z}/{x}/{y}.jpg90?access_token=…` (256 px, Web Mercator — the mosaic code is unchanged). Checked against Mapbox's docs on 3 Dec 2026.
2. **Zoom:** Mapbox serves every zoom everywhere (thin sources upsampled), so `prepare` returns our own cap (`MAX_ZOOM`, 19). The inset over the site is zoom 19 (~0.15 m/px), as before.
3. **Credits:** Mapbox has no per-view credit service. The Mapbox wordmark (the official SVG shipped in Mapbox GL JS, at its own 88 × 23 px, never restyled) and the text `© Mapbox · © Maxar` stay on screen while imagery is shown. Mapbox's attribution guide asks for the logo and text on any map that uses Mapbox Satellite, including outside Mapbox's own libraries; © Maxar is the conservative reading of its satellite rule. *Limit:* the credits are text, not links — Mapbox's own control links them; add links if the corner ever takes pointer events.
4. **Token:** `VITE_MAPBOX_TOKEN` — a public token (`pk.…`), not the default one, with URL restrictions for the production domain and `localhost`. Set by the owner in Vercel (Production), never by an agent. Mapbox restrictions take no wildcards, so preview deployments have no imagery unless their URL is added.
5. **Google removed.** `google.ts`, its test and the Google logo are deleted; the provider shape (ADR-0046 §5) is unchanged, so this is one file.
6. **Unchanged rules:** nothing is traced, measured or analysed from the imagery; tiles live in memory and the browser's HTTP cache only; exports leave the imagery out (Mapbox's pricing terms exclude print and video media).

## Consequences

- Cost: free up to 750,000 raster tile requests a month (Mapbox pricing, 3 Dec 2026), then USD 0.25 per 1,000. A curated site is about 90 base + 50–100 inset tiles per visit.
- Mapbox's Terms of Service ask for a commercial licence for production use in applications "related to … real estate". This studio is a non-commercial architectural portfolio prototype, not a property listing or sales tool; revisit if that changes.
- Requests need a `Referer` (URL-restricted token). The app sets no referrer policy, so the browser default sends the origin; privacy blockers that strip it fall back to map colours.
- Over Oslo the aerial photo is straight down, so roofs sit on their footprints far better than Google's satellite lean (ADR-0046 Consequences).
