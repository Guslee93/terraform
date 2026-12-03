/**
 * Mapbox Satellite raster tiles (ADR-0049). Over Oslo the deep zooms are aerial photography,
 * straight down, sharper than any satellite source we compared. Endpoint checked against
 * Mapbox's docs on 3 Dec 2026: `GET https://api.mapbox.com/v4/mapbox.satellite/{z}/{x}/{y}.jpg90`.
 */
import logoUrl from '../../assets/mapbox-logo.svg'
import { errorFor, type ImageryProvider } from './provider'
import { MAX_ZOOM } from './tiles'

const BASE = 'https://api.mapbox.com/v4/mapbox.satellite'
/** Mapbox has no per-view credit service; these are the credits its attribution rules ask for. */
export const MAPBOX_CREDITS = '© Mapbox · © Maxar'

export function mapboxSatellite(token: string): ImageryProvider {
  return {
    id: 'mapbox',
    logo: { src: logoUrl, label: 'Mapbox' },
    // Mapbox serves every zoom everywhere (thinner sources are upsampled), so the cap is ours.
    prepare: () => Promise.resolve({ credits: MAPBOX_CREDITS, maxZoom: MAX_ZOOM }),
    async fetchTile(z, x, y, signal) {
      const res = await fetch(`${BASE}/${z}/${x}/${y}.jpg90?access_token=${encodeURIComponent(token)}`, { signal })
      if (!res.ok) throw errorFor(res.status)
      return res.blob()
    },
  }
}

/** The configured provider, or null: no token, unit tests and Playwright runs keep the plain ground. */
export function activeImageryProvider(): ImageryProvider | null {
  const token = import.meta.env.VITE_MAPBOX_TOKEN as string | undefined
  if (!token || import.meta.env.MODE === 'test' || navigator.webdriver) return null
  return mapboxSatellite(token)
}
