# Plan — national orthophotos for Danish and Swedish sites

**Status:** Phase A (Denmark) built · ADR-0050 · 3 Dec 2026. Phase B (Sweden) waits for Lantmäteriet.
**Builds on:** ADR-0046 (provider shape, mosaic, drape), ADR-0049 (Mapbox, credits, token rules)
**Goal:** an imported site in Denmark shows the Danish national spring orthophoto, and one in Sweden shows Lantmäteriet's orthophoto. Mapbox stays for Norway, Finland and everywhere else, and is the fallback when a national source fails.

---

## 1. What the two services actually are (checked 3 Dec 2026)

| | Denmark — GeoDanmark Ortofoto forår | Sweden — Lantmäteriet Ortofoto |
|---|---|---|
| Free? | Yes ("frie geografiske data") | Only **Ortofoto Nedladdning** (fee: no). **Ortofoto Visning** (the ready-made WMS) has a fee (*Avgift: Ja*). |
| Licence | GeoDanmark terms; CC BY 4.0 per third-party use — confirm on geodanmark.dk before shipping | CC BY 4.0 (STAC collections say `CC-BY-4.0`) plus *Användningsvillkor för värdefulla datamängder som innehåller personuppgifter* |
| Format | WMTS, **Web Mercator** (`orto_foraar_webm`, TileMatrixSet `DFD_GoogleMapsCompatible`, JPEG, 256 px) | **COG GeoTIFF files**, 2.5 × 2.5 km sheets, **SWEREF99 TM (EPSG:3006)**, 0.16 m (Stockholm: May 2025 flight) |
| Endpoint | `https://wmts.datafordeler.dk/GeoDanmarkOrto/orto_foraar_webm/1.0.0/WMTS?apikey=…` | Catalogue `https://api.lantmateriet.se/stac-bild/v1` (open); files on `dl1.lantmateriet.se` |
| Access | Free Datafordeler account → an "IT-system" with an API key in the URL | Geotorget user + **Basic auth (username + password)** on every file, and **juridisk prövning** (legal review) before access is granted |
| Browser-ready? | Yes: CORS `*`, key in URL, same tile grid as Mapbox | No: tested without credentials → `401 Basic`. The password cannot ship in a public bundle |

Sources: Datafordeler product page *Ortofoto forår Web Mercator WMTS*; Geotorget product pages *Ortofoto Visning* and *Ortofoto Nedladdning*; Lantmäteriet's HVD slides (4 Mar 2025); live probes of both services.

**Consequence:** Denmark is a new provider file in the existing design. Sweden needs a server-side proxy (the studio has none today, AGENTS.md §1.11), a second projection, a new dependency to read COGs, and Lantmäteriet's approval first.

---

## 2. Phase A — Denmark (small, ready to build)

1. **Owner (not an agent):** create a free Dataforsyningen user, create a token, add it in Vercel as `VITE_DATAFORSYNINGEN_TOKEN`, type **Config**, Production (same trap as the Mapbox token, ADR-0049 §4). *Changed while building:* Datafordeler's own endpoint sends no CORS header when it refuses a key; Dataforsyningen's gateway for the same layer (`orto_foraar_webm_DAF`) does (ADR-0050 §1).
2. `src/features/imagery/denmark.ts`: `ImageryProvider` like `mapbox.ts`. KVP GetTile URL on `https://api.dataforsyningen.dk/orto_foraar_webm_DAF` with `token` (`LAYER=orto_foraar_webm`, `TILEMATRIXSET=DFD_GoogleMapsCompatible`, `TILEMATRIX=z`, `TILEROW=y`, `TILECOL=x`, `FORMAT=image/jpeg`). `prepare` returns our `MAX_ZOOM` (19; the service reports 20) and the credit text. **Do not** follow the capabilities' ResourceURL: it is reported to embed someone else's credential.
3. Credits: GeoDanmark's terms ask for "@geodanmark" with a link to their terms page: `Ortofoto forår · @geodanmark · CC BY 4.0`, linked, in the same corner as Mapbox's; no Mapbox logo when the Danish image is on screen.
4. Tests: URL builder, error mapping (401/403 → `denied`), credits; fixtures, no network.

## 3. Choosing the provider per site (both phases)

- `activeImageryProvider()` becomes `imageryProviderFor(origin)`: Danish provider inside Denmark, Swedish inside Sweden (Phase B), Mapbox otherwise.
- **Not the `COUNTRY_BOUNDS` boxes in `cities.ts`:** the DK and SE boxes overlap over Øresund, so Malmö would get Danish tiles and Copenhagen Swedish ones. Use:
  - Denmark: a coarse hand-drawn outline (~15 points: Jutland, the islands, Bornholm), separated from Skåne by the sound. Unit test: Copenhagen → DK, Malmö → not DK, Flensburg → not DK.
  - Sweden: ask the open STAC catalogue whether a current sheet covers the frame (it answers without credentials). "Read the answer, not a name" (AGENTS.md *Watch for*).
- **Fallback chain in `useImagery`:** national provider → on any refusal or failure, Mapbox → map colours. Credits always name what is actually drawn (`mergeCredits` already handles mixed base/inset).
- A frame straddling a border uses the origin's provider; outside its coverage the tiles are blank — accepted, named as a limitation.

## 4. Phase B — Sweden (only after Lantmäteriet approves)

0. **Owner:** create a Geotorget user, order *Ortofoto Nedladdning*, fill in the juridisk prövning form describing the use (public, non-commercial portfolio studio; image shown as a ground texture in the browser, never stored or exported), and accept the personal-data terms. **Stop here if refused or if the terms forbid showing the image on a public website.**
1. **Proxy** (ADR needed — first server code in the studio): one Vercel function `api/lm-ortho/[...path].ts` that forwards `GET` + `Range` to `https://dl1.lantmateriet.se/bild/data/orto/…` only (strict path allow-list), adds Basic auth from server-only env vars (`LM_USER`, `LM_PASSWORD`, **no `VITE_` prefix**), returns the 206 with cache headers. No other host, no other method.
2. **COG reader:** `geotiff` (geotiff.js, MIT) — new dependency, ADR with bundle size; load it lazily only for Swedish sites. Read the window over the frame at the overview level that fits the 4096 px cap, from up to 4 sheets, into one canvas.
3. **Projection:** SWEREF99 TM forward formula (GRS80, central meridian 15°, k 0.9996, false easting 500 000) — ~25 lines in `src/lib`, renderer-free, tested against Lantmäteriet's published control points to < 1 cm.
4. **Drape:** generalise `drapeUvs` to take a "lat/lon → mosaic pixel" function. Mercator for tile providers, SWEREF99 TM for Sweden. The shader and the base/inset layering are unchanged.
5. Credits: "© Lantmäteriet · bearbetad · CC BY 4.0" (the licence asks for all three).
6. Costs to watch: Vercel function bandwidth (each Swedish site pulls a few MB through the proxy), and Lantmäteriet's own load limits, which are not published.

## 5. Unchanged rules (ADR-0046/0049)

Nothing is traced, measured or analysed from imagery; tiles stay in memory and the HTTP cache; exports leave imagery out; Playwright and unit tests run with no provider.

## 6. Evidence for "done" (per phase)

- `npm run lint && npm run test && npm run build`.
- Screenshots at the fixed views: an import in Copenhagen (Nørrebro) and one in Malmö (must stay Mapbox in Phase A); Phase B adds Södermalm.
- Live check on `terraform-studio-murex.vercel.app`, desktop and phone width: the network tab shows `wmts.datafordeler.dk` (or the proxy) answering 200, and the live bundle contains the endpoint (the Config-not-Secret check).
- `docs/agent-log.md`, `progress.md`, ADR-0050.

## 7. Owner decisions (3 Dec 2026)

1. **Sweden:** Denmark is built now. The owner applies to Lantmäteriet; Phase B (proxy + COG reader) is built only if access is granted. Until then Sweden stays on Mapbox.
2. **Fallback:** national source → Mapbox → map colours.
3. **Finland:** out of scope; stays on Mapbox.
