import { describe, expect, it } from 'vitest'
import { buildVegetationPoints, contrastRatio, VEGETATION_GREENS } from './vegetationPoints'

const tree = { east: 0, north: 0, ground: 10, canopyY: 4.5, radii: [2.3, 1.84, 2.3] as const, trunk: 2.8 }

describe('buildVegetationPoints', () => {
  it('is deterministic for the same seed', () => {
    const a = buildVegetationPoints([tree], 1)
    const b = buildVegetationPoints([tree], 1)
    expect(a.full.positions).toEqual(b.full.positions)
    expect(a.full.colors).toEqual(b.full.colors)
  })

  it('changes with a different seed', () => {
    const a = buildVegetationPoints([tree], 1)
    const b = buildVegetationPoints([tree], 2)
    expect(a.full.positions).not.toEqual(b.full.positions)
  })

  it('places the expected points per tree (120 canopy + 4 trunk)', () => {
    const points = buildVegetationPoints([tree], 1)
    // 124 points × 3 floats each.
    expect(points.full.positions.length).toBe(124 * 3)
    expect(points.full.colors.length).toBe(124 * 3)
  })

  it('keeps every canopy point inside the canopy ellipsoid', () => {
    const { positions } = buildVegetationPoints([tree], 1).full
    for (let point = 0; point < 120; point += 1) {
      const [x, y, z] = [positions[point * 3] ?? 0, (positions[point * 3 + 1] ?? 0) - 14.5, positions[point * 3 + 2] ?? 0]
      expect((x / 2.3) ** 2 + (y / 1.84) ** 2 + (z / 2.3) ** 2).toBeLessThanOrEqual(1.0001)
    }
  })

  it('gives trees different shades and mixes shades inside each tree', () => {
    const trees = Array.from({ length: 40 }, (_, index) => ({ ...tree, east: index * 10 }))
    const { colors } = buildVegetationPoints(trees, 1).full
    const green = (point: number) => colors[point * 3 + 1] ?? 0
    const treeMean = (index: number) => {
      let sum = 0
      for (let point = 0; point < 120; point += 1) sum += green(index * 124 + point)
      return sum / 120
    }
    const means = trees.map((_, index) => treeMean(index))
    // Some trees are clearly darker than others…
    expect(Math.max(...means) / Math.min(...means)).toBeGreaterThan(1.8)
    // …and inside one tree the points are not one colour.
    const inside = Array.from({ length: 120 }, (_, point) => green(point))
    expect(Math.max(...inside) / Math.min(...inside)).toBeGreaterThan(1.3)
  })

  it('thins to a mid and a far subset for distance LOD', () => {
    const points = buildVegetationPoints([tree, tree], 1)
    expect(points.full.positions.length).toBe(124 * 2 * 3)
    expect(points.mid.positions.length).toBeGreaterThan(points.far.positions.length)
    expect(points.mid.positions.length).toBeLessThan(points.full.positions.length)
    expect(points.far.positions.length).toBeGreaterThan(0)
  })

  it('keeps the foliage visible against the scene ground', () => {
    // The ground plane is a light warm grey; a "vanishing dust" green would fail this.
    for (const green of VEGETATION_GREENS) expect(contrastRatio(green, '#EBEBE8')).toBeGreaterThanOrEqual(1.6)
  })
})