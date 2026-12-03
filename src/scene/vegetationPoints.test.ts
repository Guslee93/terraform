import { describe, expect, it } from 'vitest'
import { buildVegetationPoints, contrastRatio, VEGETATION_COLOUR } from './vegetationPoints'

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

  it('places the expected points per tree (60 canopy + 4 trunk)', () => {
    const points = buildVegetationPoints([tree], 1)
    // 64 points × 3 floats each.
    expect(points.full.positions.length).toBe(64 * 3)
    expect(points.full.colors.length).toBe(64 * 3)
  })

  it('keeps every canopy point inside the canopy ellipsoid', () => {
    const { positions } = buildVegetationPoints([tree], 1).full
    for (let point = 0; point < 60; point += 1) {
      const [x, y, z] = [positions[point * 3] ?? 0, (positions[point * 3 + 1] ?? 0) - 14.5, positions[point * 3 + 2] ?? 0]
      expect((x / 2.3) ** 2 + (y / 1.84) ** 2 + (z / 2.3) ** 2).toBeLessThanOrEqual(1.0001)
    }
  })

  it('thins to a mid and a far subset for distance LOD', () => {
    const points = buildVegetationPoints([tree, tree], 1)
    expect(points.full.positions.length).toBe(64 * 2 * 3)
    expect(points.mid.positions.length).toBeGreaterThan(points.far.positions.length)
    expect(points.mid.positions.length).toBeLessThan(points.full.positions.length)
    expect(points.far.positions.length).toBeGreaterThan(0)
  })

  it('keeps the foliage visible against the scene ground', () => {
    // The ground plane is a light warm grey; a "vanishing dust" green would fail this.
    expect(contrastRatio(VEGETATION_COLOUR, '#EBEBE8')).toBeGreaterThanOrEqual(1.6)
  })
})