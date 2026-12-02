import { useEffect, useState } from 'react'
import { CanvasTexture, SRGBColorSpace } from 'three'
import { activeImageryProvider } from '../features/imagery/google'
import { ImageryError, loadMosaic, type ImageryProvider } from '../features/imagery/provider'
import { drapeUvs, terrainBounds, type Origin } from '../features/imagery/tiles'
import type { TerrainData } from '../features/sites/package'

export type Drape = { texture: CanvasTexture; uvs: Float32Array }
export type ImageryState =
  | { status: 'off' | 'loading' }
  | { status: 'ready'; drape: Drape; credits: string; logo: ImageryProvider['logo']; tiles: number }
  | { status: 'failed'; message: string }

/** One provider (and so one Google session) for the whole page. */
const provider = activeImageryProvider()

/**
 * Satellite imagery for the site's terrain (ADR-0046). Loads the first time the ground is shown,
 * keeps it in memory for the site, and falls back to the land-cover tint on any failure.
 */
export function useImagery(terrain: TerrainData, origin: Origin, enabled: boolean): ImageryState {
  const siteKey = `${origin.latitude},${origin.longitude},${terrain.minX},${terrain.maxY}`
  const [state, setState] = useState<{ key: string; value: ImageryState } | null>(null)
  const wanted = !!provider && enabled && state?.key !== siteKey

  useEffect(() => {
    if (!provider || !wanted) return
    const controller = new AbortController()
    loadMosaic(provider, terrainBounds(terrain, origin), controller.signal).then(
      (mosaic) => {
        const texture = new CanvasTexture(mosaic.canvas)
        texture.colorSpace = SRGBColorSpace
        texture.channel = 1 // the drape's own UV set
        texture.anisotropy = 8
        setState({ key: siteKey, value: { status: 'ready', drape: { texture, uvs: drapeUvs(terrain, origin, mosaic.range) }, credits: mosaic.credits, logo: provider.logo, tiles: mosaic.tiles } })
      },
      (error: unknown) => {
        if (controller.signal.aborted) return
        const message = error instanceof ImageryError && error.reason === 'quota'
          ? 'Satellite imagery unavailable today (daily limit reached). Showing map colours.'
          : 'Satellite imagery unavailable. Showing map colours.'
        if (import.meta.env.DEV) console.warn('[imagery]', error)
        setState({ key: siteKey, value: { status: 'failed', message } })
      },
    )
    return () => controller.abort()
  }, [wanted, siteKey, terrain, origin])

  const current = state?.key === siteKey ? state.value : null
  useEffect(() => () => { if (current?.status === 'ready') current.drape.texture.dispose() }, [current])
  if (current) return current
  return { status: wanted ? 'loading' : 'off' }
}
