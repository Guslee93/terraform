/**
 * Imagery providers and the provider-free tile mosaic (ADR-0046).
 *
 * A provider only knows its own URLs, credits and zoom limit. Choosing tiles, gluing them,
 * draping, counting and falling back live here, so a Nordic orthophoto service is one more
 * provider, not a rewrite.
 */
import { chooseZoom, MAX_ZOOM, TILE_PX, tileCount, type LatLonBounds, type TileRange } from './tiles'

export type ImageryProvider = {
  id: string
  /** Credit text for this area at this zoom, and the deepest zoom the provider has here. */
  prepare(bounds: LatLonBounds, zoom: number, signal: AbortSignal): Promise<{ credits: string; maxZoom: number }>
  /** Fetch one tile. Throws ImageryError on refusal. */
  fetchTile(z: number, x: number, y: number, signal: AbortSignal): Promise<Blob>
  /** Logo the provider's terms require on screen. */
  logo?: { src: string; label: string }
  /** Page the credits must link to, when the provider's terms ask for a link. */
  creditsUrl?: string
}

export class ImageryError extends Error {
  constructor(readonly reason: 'quota' | 'denied' | 'failed', message: string) {
    super(message)
  }
}

export function errorFor(status: number): ImageryError {
  if (status === 429) return new ImageryError('quota', 'Daily imagery limit reached.')
  if (status === 401 || status === 403) return new ImageryError('denied', `Imagery refused (HTTP ${status}).`)
  return new ImageryError('failed', `Imagery failed (HTTP ${status}).`)
}

const CONCURRENT = 6
const MIN_USEFUL_ZOOM = 16
const COUNT_KEY = 'terraform.imagery.tiles'

/** Tiles requested in this browser tab (a number only — never the tiles). For cost estimates. */
export function tilesThisSession(): number {
  try { return Number(sessionStorage.getItem(COUNT_KEY) ?? 0) } catch { return 0 }
}
/** Counting is evidence only: storage being blocked must never fail a download. */
function countTile() {
  try { sessionStorage.setItem(COUNT_KEY, String(tilesThisSession() + 1)) } catch { /* not counted */ }
}

export type MosaicPlan = { range: TileRange; credits: string }
export type Mosaic = MosaicPlan & { canvas: HTMLCanvasElement; tiles: number }

/** The deepest tiles over `bounds` that fit the caps, and the credits for them. Downloads no tile. */
export async function planMosaic(provider: ImageryProvider, bounds: LatLonBounds, signal: AbortSignal, maxTiles?: number): Promise<MosaicPlan> {
  const deepest = await provider.prepare(bounds, MAX_ZOOM, signal)
  // Below this the tiles cannot show a building; the land-cover tint is the honest fallback.
  if (deepest.maxZoom < MIN_USEFUL_ZOOM) throw new ImageryError('failed', `No imagery deeper than zoom ${deepest.maxZoom} here.`)
  const range = chooseZoom(bounds, deepest.maxZoom, maxTiles)
  // The credits must name the sources of the tiles actually shown, so ask again at that zoom.
  const credits = range.z === MAX_ZOOM ? deepest.credits : (await provider.prepare(bounds, range.z, signal)).credits
  return { range, credits }
}

/** Fetch the tiles over `bounds` and draw them into one canvas, in memory only. */
export async function loadMosaic(provider: ImageryProvider, bounds: LatLonBounds, signal: AbortSignal): Promise<Mosaic> {
  return drawMosaic(provider, await planMosaic(provider, bounds, signal), signal)
}

/**
 * Fetch a plan's tiles and draw them into one canvas, in memory only.
 * The first refusal stops every download (no retry storm on a spent quota).
 */
export async function drawMosaic(provider: ImageryProvider, { range, credits }: MosaicPlan, signal: AbortSignal): Promise<Mosaic> {
  const canvas = document.createElement('canvas')
  canvas.width = (range.x1 - range.x0 + 1) * TILE_PX
  canvas.height = (range.y1 - range.y0 + 1) * TILE_PX
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new ImageryError('failed', 'No 2D canvas.')

  const queue: [number, number][] = []
  for (let y = range.y0; y <= range.y1; y += 1) for (let x = range.x0; x <= range.x1; x += 1) queue.push([x, y])
  const stop = new AbortController()
  const abort = () => stop.abort()
  signal.addEventListener('abort', abort)
  const worker = async () => {
    for (let next = queue.shift(); next && !stop.signal.aborted; next = queue.shift()) {
      const [x, y] = next
      countTile()
      const bitmap = await createImageBitmap(await provider.fetchTile(range.z, x, y, stop.signal))
      ctx.drawImage(bitmap, (x - range.x0) * TILE_PX, (y - range.y0) * TILE_PX)
      bitmap.close()
    }
  }
  try {
    await Promise.all(Array.from({ length: CONCURRENT }, () => worker().catch((error: unknown) => { stop.abort(); throw error })))
  } finally {
    signal.removeEventListener('abort', abort)
  }
  const tiles = tileCount(range)
  if (import.meta.env.DEV) {
    console.info(`[imagery] ${provider.id}: ${tiles} tiles at zoom ${range.z} for this site · ${tilesThisSession()} this session`)
  }
  return { canvas, range, credits, tiles }
}
