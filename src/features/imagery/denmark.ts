/**
 * GeoDanmark's spring orthophoto, the Danish national aerial photograph (ADR-0050), as a Web
 * Mercator WMTS — the same 256 px grid as Mapbox, so the mosaic code is unchanged. Asked through
 * Dataforsyningen's gateway, which forwards to Datafordeler: its answers carry CORS headers even
 * when it refuses, where Datafordeler's own refusals carry none (probed 3 Dec 2026).
 */
import type { Vec2Tuple } from '../sites/manifest'
import { pointInPolygon } from '../sites/geometry'
import { errorFor, type ImageryProvider } from './provider'
import { MAX_ZOOM } from './tiles'

const BASE = 'https://api.dataforsyningen.dk/orto_foraar_webm_DAF'
/** GeoDanmark's terms (CC BY 4.0): credit "@geodanmark" with a link to the terms page. */
export const GEODANMARK_CREDITS = 'Ortofoto forår · @geodanmark · CC BY 4.0'
export const GEODANMARK_TERMS = 'https://www.geodanmark.dk/brugeradgang/vilkaar-for-data-anvendelse/'

export function geoDanmarkOrtho(token: string): ImageryProvider {
  return {
    id: 'geodanmark',
    creditsUrl: GEODANMARK_TERMS,
    // The service reports zoom 0–20 over all of Denmark; our own cap is lower.
    prepare: () => Promise.resolve({ credits: GEODANMARK_CREDITS, maxZoom: MAX_ZOOM }),
    async fetchTile(z, x, y, signal) {
      const params = new URLSearchParams({
        SERVICE: 'WMTS', REQUEST: 'GetTile', VERSION: '1.0.0', LAYER: 'orto_foraar_webm', STYLE: 'default',
        FORMAT: 'image/jpeg', TILEMATRIXSET: 'DFD_GoogleMapsCompatible',
        TILEMATRIX: String(z), TILEROW: String(y), TILECOL: String(x), token,
      })
      const res = await fetch(`${BASE}?${params}`, { signal })
      if (!res.ok) throw errorFor(res.status)
      return res.blob()
    },
  }
}

/*
 * Denmark as [longitude, latitude], drawn by hand through the sea between Denmark and its
 * neighbours (Øresund between Helsingør and Helsingborg, west of Ven; north of Sylt; north of
 * Fehmarn). Not a border: it only has to put each Danish site on Danish imagery and keep Skåne,
 * Schleswig-Holstein and Norway on Mapbox. The country boxes in import/cities.ts overlap over
 * Øresund, so they cannot do this.
 */
// ponytail: coarse outline; a site in the Flensburg fjord may land on the wrong side.
const DENMARK: readonly Vec2Tuple[] = [
  [7.9, 55.065], [8.55, 55.065], [8.65, 54.93], [9.0, 54.9], [9.4, 54.83], [9.65, 54.84],
  [9.95, 54.8], [10.6, 54.7], [11.2, 54.58], [12.0, 54.5], [12.75, 54.9], [12.65, 55.2],
  [12.7, 55.35], [12.86, 55.6], [12.75, 55.75], [12.6, 55.9], [12.655, 56.04], [12.56, 56.1],
  [12.3, 56.35], [12.0, 56.8], [11.6, 57.3], [11.4, 57.6], [10.9, 57.9], [9.5, 57.8], [7.9, 57.3],
]
const BORNHOLM: readonly Vec2Tuple[] = [[14.6, 54.95], [15.25, 54.95], [15.25, 55.32], [14.6, 55.32]]

export function inDenmark(latitude: number, longitude: number): boolean {
  const point: Vec2Tuple = [longitude, latitude]
  return pointInPolygon(point, DENMARK) || pointInPolygon(point, BORNHOLM)
}
