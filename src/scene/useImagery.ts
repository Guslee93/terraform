import { useEffect, useState } from 'react'
import { CanvasTexture, SRGBColorSpace } from 'three'
import { activeImageryProvider } from '../features/imagery/google'
import { drawMosaic, ImageryError, loadMosaic, planMosaic, type ImageryProvider, type Mosaic } from '../features/imagery/provider'
import { drapeUvs, INSET_MAX_TILES, insetBounds, terrainBounds, type Origin } from '../features/imagery/tiles'
import type { Vec2Tuple } from '../features/sites/manifest'
import type { TerrainData } from '../features/sites/package'

export type DrapeLayer = { texture: CanvasTexture; uvs: Float32Array }
/** The image over the whole terrain, and once it has loaded a sharper inset over the site (ADR-0046 §11). */
export type Drape = DrapeLayer & { inset?: DrapeLayer }
export type ImageryState =
  | { status: 'off' | 'loading' }
  | { status: 'ready'; drape: Drape; credits: string; logo: ImageryProvider['logo']; tiles: number }
  | { status: 'failed'; message: string }

/** One provider (and so one Google session) for the whole page. */
const provider = activeImageryProvider()

function drapeLayer(mosaic: Mosaic, terrain: TerrainData, origin: Origin): DrapeLayer {
  const texture = new CanvasTexture(mosaic.canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 8
  return { texture, uvs: drapeUvs(terrain, origin, mosaic.range) }
}

/** Every source named once: the inset can come from different imagery than the base. */
export function mergeCredits(...credits: string[]): string {
  return [...new Set(credits.filter(Boolean))].join(' · ')
}

/**
 * Satellite imagery for the site's terrain (ADR-0046). Loads the first time the ground is shown,
 * keeps it in memory for the site, and falls back to the land-cover tint on any failure. The
 * base image shows first; the sharper inset over the study area follows, and its failure only
 * leaves the base in place.
 */
export function useImagery(terrain: TerrainData, origin: Origin, studyArea: readonly Vec2Tuple[] | null, enabled: boolean): ImageryState {
  const siteKey = `${origin.latitude},${origin.longitude},${terrain.minX},${terrain.maxY}`
  const [state, setState] = useState<{ key: string; value: ImageryState; done: boolean } | null>(null)
  const wanted = !!provider && enabled && (state?.key !== siteKey || !state.done)

  useEffect(() => {
    if (!provider || !wanted) return
    const controller = new AbortController()
    const { signal } = controller
    const ready = (drape: Drape, credits: string, tiles: number): ImageryState => ({ status: 'ready', drape, credits, logo: provider.logo, tiles })
    void (async () => {
      let base: Mosaic
      try {
        base = await loadMosaic(provider, terrainBounds(terrain, origin), signal)
      } catch (error: unknown) {
        if (signal.aborted) return
        const message = error instanceof ImageryError && error.reason === 'quota'
          ? 'Satellite imagery unavailable today (daily limit reached). Showing map colours.'
          : 'Satellite imagery unavailable. Showing map colours.'
        if (import.meta.env.DEV) console.warn('[imagery]', error)
        setState({ key: siteKey, value: { status: 'failed', message }, done: true })
        return
      }
      const drape: Drape = drapeLayer(base, terrain, origin)
      drape.texture.channel = 1 // the drape's own UV set
      setState({ key: siteKey, value: ready(drape, base.credits, base.tiles), done: !studyArea })
      if (!studyArea) return
      try {
        const plan = await planMosaic(provider, insetBounds(studyArea, terrain, origin), signal, INSET_MAX_TILES)
        // Only worth the tiles when it is deeper than the base.
        const inset = plan.range.z > base.range.z ? await drawMosaic(provider, plan, signal) : null
        setState({
          key: siteKey,
          done: true,
          value: inset
            ? ready({ ...drape, inset: drapeLayer(inset, terrain, origin) }, mergeCredits(base.credits, inset.credits), base.tiles + inset.tiles)
            : ready(drape, base.credits, base.tiles),
        })
      } catch (error: unknown) {
        if (signal.aborted) return
        if (import.meta.env.DEV) console.warn('[imagery] inset', error)
        setState({ key: siteKey, value: ready(drape, base.credits, base.tiles), done: true })
      }
    })()
    return () => controller.abort()
  }, [wanted, siteKey, terrain, origin, studyArea])

  const current = state?.key === siteKey ? state.value : null
  // Disposed by texture, not by state: the inset arriving must not dispose the base still on screen.
  const baseTexture = current?.status === 'ready' ? current.drape.texture : null
  const insetTexture = current?.status === 'ready' ? current.drape.inset?.texture ?? null : null
  useEffect(() => () => baseTexture?.dispose(), [baseTexture])
  useEffect(() => () => insetTexture?.dispose(), [insetTexture])
  if (current) return current
  return { status: wanted ? 'loading' : 'off' }
}
