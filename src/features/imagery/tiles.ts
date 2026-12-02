/**
 * Web Mercator tile maths and the terrain drape (ADR-0046). Renderer-free.
 *
 * Tiles are EPSG:3857, 256 px. The scene is local ENU metres (ADR-0002); every terrain vertex is
 * taken back to latitude/longitude with the same `unproject` that placed the buildings, then to
 * its Mercator pixel — so the imagery lines up with the buildings wherever the buildings line up
 * with the world.
 */
import { unproject } from '../import/projection'
import type { TerrainData } from '../sites/package'

export const TILE_PX = 256
/** Largest mosaic side in pixels: every WebGL device takes a 4096 texture. */
export const MAX_MOSAIC_PX = 4096
/** Hard cap per site so one open can never burn the daily quota. */
export const MAX_TILES = 300
/** Deepest zoom we ever ask for, whatever the provider offers. */
export const MAX_ZOOM = 19
/** The sharper inset reaches this far past the study area, so the streets beside the site are sharp too. */
export const INSET_MARGIN_M = 50
/** Cap on the inset's own tiles: a large import keeps the one base mosaic rather than doubling its cost. */
export const INSET_MAX_TILES = 150

export type LatLonBounds = { south: number; west: number; north: number; east: number }
export type Origin = { latitude: number; longitude: number }
export type TileRange = { z: number; x0: number; y0: number; x1: number; y1: number }

/** Global Mercator pixel (not tile) of a point at zoom `z`. */
export function mercatorPixel(lat: number, lon: number, z: number): [number, number] {
  const size = TILE_PX * 2 ** z
  const phi = (lat * Math.PI) / 180
  return [
    ((lon + 180) / 360) * size,
    ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * size,
  ]
}

/** The latitude/longitude box around an ENU box (metres). */
function enuBoxBounds(minX: number, minY: number, maxX: number, maxY: number, origin: Origin): LatLonBounds {
  const corners = [[minX, minY], [maxX, minY], [minX, maxY], [maxX, maxY]]
    .map(([e, n]) => unproject(e!, n!, origin.latitude, origin.longitude))
  const lats = corners.map(([lat]) => lat)
  const lons = corners.map(([, lon]) => lon)
  return { south: Math.min(...lats), north: Math.max(...lats), west: Math.min(...lons), east: Math.max(...lons) }
}

/** The latitude/longitude box around the terrain grid. */
export function terrainBounds(terrain: TerrainData, origin: Origin): LatLonBounds {
  return enuBoxBounds(terrain.minX, terrain.minY, terrain.maxX, terrain.maxY, origin)
}

/** The box the sharper inset covers: the study area plus INSET_MARGIN_M, kept inside the terrain. */
export function insetBounds(polygon: readonly (readonly [number, number])[], terrain: TerrainData, origin: Origin): LatLonBounds {
  const xs = polygon.map(([east]) => east)
  const ys = polygon.map(([, north]) => north)
  return enuBoxBounds(
    Math.max(terrain.minX, Math.min(...xs) - INSET_MARGIN_M), Math.max(terrain.minY, Math.min(...ys) - INSET_MARGIN_M),
    Math.min(terrain.maxX, Math.max(...xs) + INSET_MARGIN_M), Math.min(terrain.maxY, Math.max(...ys) + INSET_MARGIN_M),
    origin,
  )
}

export function tileRange(bounds: LatLonBounds, z: number): TileRange {
  const [xa, ya] = mercatorPixel(bounds.north, bounds.west, z)
  const [xb, yb] = mercatorPixel(bounds.south, bounds.east, z)
  return {
    z,
    x0: Math.floor(xa / TILE_PX), y0: Math.floor(ya / TILE_PX),
    x1: Math.floor(xb / TILE_PX), y1: Math.floor(yb / TILE_PX),
  }
}

export const tileCount = (r: TileRange) => (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1)

/** Deepest zoom ≤ `maxZoom` whose mosaic fits the pixel and tile caps. */
export function chooseZoom(bounds: LatLonBounds, maxZoom: number, maxTiles = MAX_TILES): TileRange {
  for (let z = Math.min(maxZoom, MAX_ZOOM); z > 0; z -= 1) {
    const r = tileRange(bounds, z)
    const fits = (r.x1 - r.x0 + 1) * TILE_PX <= MAX_MOSAIC_PX && (r.y1 - r.y0 + 1) * TILE_PX <= MAX_MOSAIC_PX
    if (fits && tileCount(r) <= maxTiles) return r
  }
  return tileRange(bounds, 0)
}

/**
 * Per-vertex texture coordinates into the mosaic, in `createTerrainGeometry`'s vertex order
 * (row = north, col = east). v is flipped for three's default `flipY`.
 */
export function drapeUvs(terrain: TerrainData, origin: Origin, range: TileRange): Float32Array {
  const width = (range.x1 - range.x0 + 1) * TILE_PX
  const height = (range.y1 - range.y0 + 1) * TILE_PX
  const uvs = new Float32Array(terrain.rows * terrain.cols * 2)
  let i = 0
  for (let row = 0; row < terrain.rows; row += 1) {
    const north = terrain.minY + ((terrain.maxY - terrain.minY) * row) / (terrain.rows - 1)
    for (let col = 0; col < terrain.cols; col += 1) {
      const east = terrain.minX + ((terrain.maxX - terrain.minX) * col) / (terrain.cols - 1)
      const [lat, lon] = unproject(east, north, origin.latitude, origin.longitude)
      const [px, py] = mercatorPixel(lat, lon, range.z)
      uvs[i++] = (px - range.x0 * TILE_PX) / width
      uvs[i++] = 1 - (py - range.y0 * TILE_PX) / height
    }
  }
  return uvs
}
