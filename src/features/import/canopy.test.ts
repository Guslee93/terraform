import { describe, expect, it } from 'vitest'
import { detectTrees } from './canopy'
import type { Ring } from './geometry'
import type { SurfaceRaster } from './surface'

/** A 100 m frame at 1 m pixels; the ground slopes 10% eastwards, as lidar ground does. */
const SIZE = 100, PX = 100
const groundAt = (x: number) => 50 + 0.1 * x
const centre = (i: number) => -SIZE / 2 + i + 0.5

function rasters(objects: ((x: number, y: number) => number)[], noData = false): { surface: SurfaceRaster; ground: SurfaceRaster } {
  const surface = new Float32Array(PX * PX), ground = new Float32Array(PX * PX)
  for (let row = 0; row < PX; row += 1) {
    for (let col = 0; col < PX; col += 1) {
      const x = centre(col), y = SIZE / 2 - (row + 0.5)
      ground[row * PX + col] = groundAt(x)
      surface[row * PX + col] = noData ? Number.NaN : groundAt(x) + Math.max(0, ...objects.map((f) => f(x, y)))
    }
  }
  return { surface: { width: PX, height: PX, heights: surface }, ground: { width: PX, height: PX, heights: ground } }
}

/** A dome crown: `height` at the top, half of it at radius `crown`, nothing beyond. */
const dome = (cx: number, cy: number, height: number, crown: number) => (x: number, y: number) => {
  const d = Math.hypot(x - cx, y - cy)
  return d < crown * 1.2 ? height - (height / 2) * (d / crown) ** 2 : 0
}
const box = (x0: number, y0: number, x1: number, y1: number, height: number) => (x: number, y: number) =>
  x >= x0 && x <= x1 && y >= y0 && y <= y1 ? height : 0

describe('trees from the laser surface (ADR-0047)', () => {
  it('finds each crown with its position, height and crown radius', () => {
    const { surface, ground } = rasters([dome(-20, 10, 14, 4), dome(15, -5, 8, 3)])
    const trees = detectTrees(surface, ground, SIZE, []).sort((a, b) => b[2] - a[2])
    expect(trees).toHaveLength(2)
    const [tall, small] = trees
    expect(Math.hypot(tall![0] + 20, tall![1] - 10)).toBeLessThan(1)
    expect(tall![2]).toBeCloseTo(14, 0)
    expect(tall![3]).toBeGreaterThan(2.5)
    expect(tall![3]).toBeLessThan(5.5)
    expect(Math.hypot(small![0] - 15, small![1] + 5)).toBeLessThan(1)
    expect(small![2]).toBeCloseTo(8, 0)
  })

  it('separates two touching crowns', () => {
    const { surface, ground } = rasters([dome(0, 0, 12, 4), dome(7, 0, 11, 4)])
    expect(detectTrees(surface, ground, SIZE, [])).toHaveLength(2)
  })

  it('drops flat tops: a bridge deck or a building OpenStreetMap does not have', () => {
    const { surface, ground } = rasters([box(-30, -5, 30, 5, 7), dome(0, 30, 10, 3)])
    const trees = detectTrees(surface, ground, SIZE, [])
    expect(trees).toHaveLength(1)
    expect(Math.hypot(trees[0]![0], trees[0]![1] - 30)).toBeLessThan(1)
  })

  it('ignores anything on or beside a mapped building', () => {
    const footprint: Ring = [[-10, -10], [10, -10], [10, 10], [-10, 10], [-10, -10]]
    // A dome-shaped roof inside the footprint, and a crown overhanging its edge.
    const { surface, ground } = rasters([dome(0, 0, 12, 6), dome(11, 0, 9, 2)])
    expect(detectTrees(surface, ground, SIZE, [footprint])).toHaveLength(0)
  })

  it('ignores shrubs, cars and hedges under 3 m', () => {
    const { surface, ground } = rasters([dome(0, 0, 2.5, 2), box(20, 20, 24, 22, 1.6)])
    expect(detectTrees(surface, ground, SIZE, [])).toHaveLength(0)
  })

  it('drops anything taller than a tree: a mast or a crane', () => {
    const { surface, ground } = rasters([dome(0, 0, 75, 2), dome(30, 30, 12, 3)])
    const trees = detectTrees(surface, ground, SIZE, [])
    expect(trees.map((t) => Math.round(t[2]))).toEqual([12])
  })

  it('treats missing data as ground', () => {
    const { surface, ground } = rasters([], true)
    expect(detectTrees(surface, ground, SIZE, [])).toEqual([])
  })
})
