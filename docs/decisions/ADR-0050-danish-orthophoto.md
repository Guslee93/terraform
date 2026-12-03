# ADR-0050 — The Danish national orthophoto for sites in Denmark

**Status:** Accepted · 3 Dec 2026. Adds a source to ADR-0049; everything else in ADR-0046/0049 is unchanged.
**Context:** The owner asked for the free national aerial photographs of Sweden and Denmark in place of Mapbox there. The plan and the research behind it are in `docs/plans/nordic-orthophoto-plan.md`.

## Decision

1. **Denmark: GeoDanmark Ortofoto forår**, WMTS in Web Mercator, through Dataforsyningen's gateway: `https://api.dataforsyningen.dk/orto_foraar_webm_DAF`, layer `orto_foraar_webm`, TileMatrixSet `DFD_GoogleMapsCompatible`, JPEG, KVP `GetTile` with `token`. It uses the same 256 px grid as Mapbox, so the mosaic, drape and inset are unchanged (`src/features/imagery/denmark.ts`). We cap the zoom at 19, our usual `MAX_ZOOM`; the service is reported to go to 20.
   *Why not Datafordeler's own `wmts.datafordeler.dk` endpoint:* when it refuses a key, its answer carries no CORS header, so a browser cannot even read the refusal. Dataforsyningen echoes the page's origin on the same refusal (both probed 3 Dec 2026). Dataforsyningen forwards orthophoto requests to Datafordeler.
2. **Token:** `VITE_DATAFORSYNINGEN_TOKEN`, a token from the owner's free Dataforsyningen user. The owner sets it in Vercel (Production, type **Config**: ADR-0049 §4), never an agent. It ships in the bundle, as Mapbox's public token does.
3. **Which source:** `imageryProvidersFor(origin)` (`sources.ts`) lists the site's sources, best first: GeoDanmark when the site's origin lies in a hand-drawn outline of Denmark (drawn through the water, west of Ven and north of Sylt and Fehmarn, plus Bornholm), then Mapbox. The country boxes in `import/cities.ts` are not used: the Danish and Swedish boxes overlap over Øresund.
4. **Fallback:** `useImagery` tries the sources in order for the base image. If GeoDanmark refuses or fails, Mapbox is used for that site. If every source fails, the map colours show. The inset uses the base's source, so the credits name one source.
5. **Credits:** GeoDanmark's terms (CC BY 4.0) ask for the credit "@geodanmark" with a link to its terms page. The corner reads `Ortofoto forår · @geodanmark · CC BY 4.0` and links to `geodanmark.dk/brugeradgang/vilkaar-for-data-anvendelse/`. That link is the only part of the corner that takes the pointer (`ImageryProvider.creditsUrl`). There is no logo; Mapbox's wordmark shows only when Mapbox's image does.
6. **Sweden is not built.** Lantmäteriet's free orthophoto (*Ortofoto Nedladdning*, CC BY 4.0, 0.16 m) needs a username and password on every file and a legal review. The ready-made view service (*Ortofoto Visning*) costs a fee. Sweden stays on Mapbox until the owner has Lantmäteriet's answer (plan §4).

## Consequences

- Danish sites show the national spring photograph (2025 flights), straight down, in place of Mapbox's mixed sources.
- The GeoDanmark terms page does not name the orthophoto, and the general Klimadatastyrelsen terms page it links to answered 404 on 3 Dec 2026. We read "GeoDanmark data" as including GeoDanmark Ortofoto, and we will check again if the terms page comes back.
- The outline is coarse. A site in the Flensburg fjord, or right on the border, may get the other country's source. Outside its coverage a source draws blank tiles.
- No usage limits are published. Each Danish site is about 90 base + 50–100 inset tiles, the same count as with Mapbox.
