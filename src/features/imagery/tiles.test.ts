import { describe, expect, it } from 'vitest'
import { project } from '../import/projection'
import type { TerrainData } from '../sites/package'
import { chooseZoom, drapeUvs, mercatorPixel, terrainBounds, TILE_PX, tileCount } from './tiles'

// The curated compact-infill frame (public/sites/compact-infill): 40 × 47 grid, ±312 × ±367 m.
const origin = { latitude: 59.9235, longitude: 10.758 }
const terrain: TerrainData = {
  schemaVersion: 1, siteId: 't', cols: 40, rows: 47,
  minX: -311.86, maxX: 311.86, minY: -367.12, maxY: 367.12, originElevation: 0,
  heights: [], source: 'test',
}

/** Inverse of mercatorPixel. */
function pixelToLatLon(px: number, py: number, z: number): [number, number] {
  const size = TILE_PX * 2 ** z
  const lon = (px / size) * 360 - 180
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / size))) * 180) / Math.PI
  return [lat, lon]
}

describe('Web Mercator tiles', () => {
  it('puts the Oslo Opera in tile 18/138902/76261 (the tile Google served in the live test)', () => {
    const [px, py] = mercatorPixel(59.9075, 10.7531, 18)
    expect([Math.floor(px / TILE_PX), Math.floor(py / TILE_PX)]).toEqual([138902, 76261])
  })

  it('picks zoom 18 for a curated site, inside the tile cap', () => {
    const range = chooseZoom(terrainBounds(terrain, origin), 19)
    expect(range.z).toBe(18)
    expect(tileCount(range)).toBeLessThanOrEqual(150)
  })

  it('never goes deeper than the provider allows', () => {
    expect(chooseZoom(terrainBounds(terrain, origin), 16).z).toBe(16)
  })
})

describe('drape alignment (ADR-0046 §3)', () => {
  const range = chooseZoom(terrainBounds(terrain, origin), 19)
  const uvs = drapeUvs(terrain, origin, range)
  const width = (range.x1 - range.x0 + 1) * TILE_PX
  const height = (range.y1 - range.y0 + 1) * TILE_PX
  /** Where a texture coordinate lands on the ground, in ENU metres. */
  const uvToEnu = (u: number, v: number) => {
    const [lat, lon] = pixelToLatLon(range.x0 * TILE_PX + u * width, range.y0 * TILE_PX + (1 - v) * height, range.z)
    return project(lat, lon, origin.latitude, origin.longitude)
  }
  const vertex = (row: number, col: number) => ({
    east: terrain.minX + ((terrain.maxX - terrain.minX) * col) / (terrain.cols - 1),
    north: terrain.minY + ((terrain.maxY - terrain.minY) * row) / (terrain.rows - 1),
    u: uvs[(row * terrain.cols + col) * 2]!,
    v: uvs[(row * terrain.cols + col) * 2 + 1]!,
  })

  it('maps every vertex to its own ground point within 2 cm', () => {
    let worst = 0
    for (let row = 0; row < terrain.rows; row += 1) {
      for (let col = 0; col < terrain.cols; col += 1) {
        const p = vertex(row, col)
        const [e, n] = uvToEnu(p.u, p.v)
        worst = Math.max(worst, Math.hypot(e - p.east, n - p.north))
      }
    }
    expect(worst).toBeLessThan(0.02)
  })

  it('stays within 2 cm between grid points, where the GPU interpolates', () => {
    let worst = 0
    for (let row = 0; row < terrain.rows - 1; row += 1) {
      for (let col = 0; col < terrain.cols - 1; col += 1) {
        const a = vertex(row, col)
        const d = vertex(row + 1, col + 1)
        const [e, n] = uvToEnu((a.u + d.u) / 2, (a.v + d.v) / 2)
        worst = Math.max(worst, Math.hypot(e - (a.east + d.east) / 2, n - (a.north + d.north) / 2))
      }
    }
    expect(worst).toBeLessThan(0.02)
  })
})
