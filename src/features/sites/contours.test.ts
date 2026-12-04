import { describe, expect, it } from 'vitest'
import type { TerrainData } from './package'
import { contourSegments } from './contours'

function terrain(heights: number[][]): TerrainData {
  return {
    schemaVersion: 1,
    siteId: 'fixture',
    cols: heights[0]?.length ?? 0,
    rows: heights.length,
    minX: 0,
    maxX: 10 * ((heights[0]?.length ?? 1) - 1),
    minY: 0,
    maxY: 10 * (heights.length - 1),
    originElevation: 0,
    heights,
    source: 'fixture',
  }
}

describe('contourSegments', () => {
  it('traces a 1 m contour on an east-facing ramp as a north-south line at the right east', () => {
    // Height rises 0 → 4 m from west to east over 20 m: the 1 m contour sits at east = 5.
    const ramp = terrain([
      [0, 2, 4],
      [0, 2, 4],
      [0, 2, 4],
    ])
    const { minor, major } = contourSegments(ramp, 1, 5)
    const atOne = minor.filter(([a]) => a[2] === 1)
    expect(atOne.length).toBeGreaterThan(0)
    for (const [a, b] of atOne) {
      expect(a[0]).toBeCloseTo(5, 6)
      expect(b[0]).toBeCloseTo(5, 6)
      expect(b[2]).toBe(1)
    }
    // The contour spans the full north extent (0…20 m) with no gaps.
    const norths = atOne.flatMap(([a, b]) => [a[1], b[1]])
    expect(Math.min(...norths)).toBeCloseTo(0, 6)
    expect(Math.max(...norths)).toBeCloseTo(20, 6)
    // Levels on grid vertices (2 m, and 4 m along the east edge) are traced too; none is a 5 m major.
    expect(new Set(minor.map(([a]) => a[2]))).toEqual(new Set([1, 2, 3, 4]))
    expect(major).toEqual([])
  })

  it('puts multiples of the major interval in the major set', () => {
    const slope = terrain([
      [0, 6, 12],
      [0, 6, 12],
    ])
    const { minor, major } = contourSegments(slope, 1, 5)
    expect(new Set(major.map(([a]) => a[2]))).toEqual(new Set([5, 10]))
    expect(major.length).toBeGreaterThan(0)
    expect(minor.some(([a]) => a[2] === 5)).toBe(false)
  })

  it('traces a round hill as round closed loops, not grid-faceted polygons', () => {
    // A cone 20 m high and 100 m in radius, sampled on a coarse 16 m grid like the curated sites.
    const size = 17
    const spacing = 16
    const half = ((size - 1) * spacing) / 2
    const heights = Array.from({ length: size }, (_, row) =>
      Array.from({ length: size }, (_, col) => Math.max(0, 20 - (Math.hypot(col * spacing - half, row * spacing - half) / 100) * 20)))
    const cone: TerrainData = { ...terrain(heights), maxX: 2 * half, maxY: 2 * half }
    const { major } = contourSegments(cone, 1, 5)
    const atTen = major.filter(([a]) => a[2] === 10)
    expect(atTen.length).toBeGreaterThan(40)
    // The 10 m line is the circle of radius 50 m: every point within a metre and a half of it.
    for (const [a] of atTen) expect(Math.abs(Math.hypot(a[0] - half, a[1] - half) - 50)).toBeLessThan(1.5)
    // And smooth: neighbouring pieces turn by a few degrees, never a sharp kink.
    const angle = ([a, b]: (typeof atTen)[number]) => Math.atan2(b[1] - a[1], b[0] - a[0])
    for (let index = 1; index < atTen.length; index += 1) {
      const previous = atTen[index - 1]!
      const current = atTen[index]!
      if (previous[1][0] !== current[0][0] || previous[1][1] !== current[0][1]) continue
      const turn = Math.abs(((angle(current) - angle(previous) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI)
      expect(turn).toBeLessThan((20 * Math.PI) / 180)
    }
  })

  it('drops loops too small to be landform', () => {
    // One 3 m bump on one grid point of flat ground: its 1 m loop is well under 15 m round.
    const bump = terrain([
      [0, 0, 0],
      [0, 3, 0],
      [0, 0, 0],
    ])
    expect(contourSegments({ ...bump, maxX: 4, maxY: 4 }, 1, 5)).toEqual({ minor: [], major: [] })
  })

  it('returns nothing on flat ground', () => {
    const flat = terrain([
      [3, 3],
      [3, 3],
    ])
    expect(contourSegments(flat, 1, 5)).toEqual({ minor: [], major: [] })
  })
})
