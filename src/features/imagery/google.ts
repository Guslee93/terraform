/**
 * Google Map Tiles API, 2D satellite (ADR-0046). Endpoints checked against Google's docs
 * on 2 Dec 2026. The session token lives in memory only.
 */
import logoUrl from '../../assets/google-maps-logo.svg'
import { errorFor, ImageryError, type ImageryProvider } from './provider'
import type { LatLonBounds } from './tiles'

const BASE = 'https://tile.googleapis.com'
/** Renew this long before the token's own expiry (tokens last two weeks). */
const RENEW_MARGIN_MS = 60 * 60 * 1000

type Rect = { maxZoom: number; north: number; south: number; east: number; west: number }

/** Deepest zoom among the rects that cover the whole box (Google lists overlapping rects). */
export function maxZoomFor(rects: readonly Rect[], b: LatLonBounds): number {
  const covering = rects.filter((r) => r.south <= b.south && r.north >= b.north && r.west <= b.west && r.east >= b.east)
  return Math.max(0, ...covering.map((r) => r.maxZoom))
}

export function googleSatellite(key: string): ImageryProvider {
  let session: { token: string; expiresAt: number } | null = null
  // One renewal at a time: six download workers hitting a stale session share it. The request is
  // small and free, so it is not tied to any one caller's cancellation (a cancelled first caller
  // would otherwise hand its abort to everyone sharing it).
  let pending: Promise<string> | null = null

  function token(): Promise<string> {
    if (session && session.expiresAt - Date.now() > RENEW_MARGIN_MS) return Promise.resolve(session.token)
    pending ??= createSession().finally(() => { pending = null })
    return pending
  }

  async function createSession(): Promise<string> {
    const res = await fetch(`${BASE}/v1/createSession?key=${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mapType: 'satellite', language: 'en-GB', region: 'NO' }),
    })
    if (!res.ok) throw errorFor(res.status)
    const body = (await res.json()) as { session?: unknown; expiry?: unknown }
    if (typeof body.session !== 'string') throw new ImageryError('failed', 'No session in Google answer.')
    const expiry = Number(body.expiry) * 1000
    // Without a readable expiry, assume half a day rather than renewing on every request.
    session = { token: body.session, expiresAt: Number.isFinite(expiry) ? expiry : Date.now() + 12 * 60 * 60 * 1000 }
    return session.token
  }

  return {
    id: 'google',
    logo: { src: logoUrl, label: 'Google Maps' },
    async prepare(b, zoom, signal) {
      const q = new URLSearchParams({ session: await token(), key, zoom: String(zoom), north: String(b.north), south: String(b.south), east: String(b.east), west: String(b.west) })
      const res = await fetch(`${BASE}/tile/v1/viewport?${q}`, { signal })
      if (!res.ok) throw errorFor(res.status)
      const body = (await res.json()) as { copyright?: unknown; maxZoomRects?: Rect[] }
      return {
        credits: typeof body.copyright === 'string' ? body.copyright : '',
        maxZoom: maxZoomFor(body.maxZoomRects ?? [], b),
      }
    },
    async fetchTile(z, x, y, signal) {
      for (let attempt = 0; ; attempt += 1) {
        const res = await fetch(`${BASE}/v1/2dtiles/${z}/${x}/${y}?session=${await token()}&key=${encodeURIComponent(key)}`, { signal })
        if (res.ok) return res.blob()
        // A stale or revoked session: one fresh try, then give up.
        if ((res.status === 401 || res.status === 403) && attempt === 0) { session = null; continue }
        throw errorFor(res.status)
      }
    },
  }
}

/** The configured provider, or null: no key, unit tests and Playwright runs keep the plain ground. */
export function activeImageryProvider(): ImageryProvider | null {
  const key = import.meta.env.VITE_GOOGLE_MAPS_KEY as string | undefined
  if (!key || import.meta.env.MODE === 'test' || navigator.webdriver) return null
  return googleSatellite(key)
}
