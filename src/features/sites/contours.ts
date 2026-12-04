import type { Vec3 } from '../../lib/coordinates'
import type { TerrainData } from './package'

export type ContourSegment = readonly [Vec3, Vec3]

/** Spacing (m) of the refined grid the contours are traced on. */
const TARGET_CELL_M = 3
const MAX_REFINE = 8
/** Corner-cutting passes on each traced line: rounds the remaining kinks into curves. */
const CHAIKIN_PASSES = 2
/** Closed loops shorter than this (m) are bumps in the data, not landform: dropped. */
const MIN_LOOP_M = 15
/** After rounding, a point within this distance (m) of the straight run past it is left out. */
const THIN_TOLERANCE_M = 0.03
/** Levels sit a hair below their value, so a level on a grid point is traced on its high side. */
const LEVEL_NUDGE = 1e-6

type Grid = { cols: number; rows: number; x: (col: number) => number; y: (row: number) => number; h: Float64Array }
type Point2 = readonly [number, number]

/** Catmull-Rom from p1 to p2; reproduces straight slopes exactly. */
const catmullRom = (p0: number, p1: number, p2: number, p3: number, t: number) =>
  p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)))

/**
 * The terrain grid refined by `factor` with a bicubic (Catmull-Rom) surface: it passes through
 * every measured height and bends smoothly between them, where the drawn mesh is flat triangles.
 * Past the grid's edge a value continues the edge slope, so straight slopes stay straight.
 */
function refine(terrain: TerrainData, factor: number): Grid {
  const { cols, rows } = terrain
  const at = (row: number, col: number): number => {
    const r = Math.min(Math.max(row, 0), rows - 1)
    const c = Math.min(Math.max(col, 0), cols - 1)
    const edge = terrain.heights[r]?.[c] ?? 0
    if (r === row && c === col) return edge
    const r2 = row < 0 ? 1 : row >= rows ? rows - 2 : r
    const c2 = col < 0 ? 1 : col >= cols ? cols - 2 : c
    return 2 * edge - (terrain.heights[r2]?.[c2] ?? edge)
  }
  const fineCols = (cols - 1) * factor + 1
  const fineRows = (rows - 1) * factor + 1
  // Along each measured row first, then along each refined column.
  const across = new Float64Array(rows * fineCols)
  for (let row = 0; row < rows; row += 1) {
    for (let j = 0; j < fineCols; j += 1) {
      const c = Math.min(Math.floor(j / factor), cols - 2)
      across[row * fineCols + j] = catmullRom(at(row, c - 1), at(row, c), at(row, c + 1), at(row, c + 2), j / factor - c)
    }
  }
  const acrossAt = (row: number, j: number): number => {
    const r = Math.min(Math.max(row, 0), rows - 1)
    const edge = across[r * fineCols + j] ?? 0
    if (r === row) return edge
    return 2 * edge - (across[(row < 0 ? 1 : rows - 2) * fineCols + j] ?? edge)
  }
  const h = new Float64Array(fineRows * fineCols)
  for (let i = 0; i < fineRows; i += 1) {
    const r = Math.min(Math.floor(i / factor), rows - 2)
    for (let j = 0; j < fineCols; j += 1) {
      h[i * fineCols + j] = catmullRom(acrossAt(r - 1, j), acrossAt(r, j), acrossAt(r + 1, j), acrossAt(r + 2, j), i / factor - r)
    }
  }
  return {
    cols: fineCols,
    rows: fineRows,
    x: (col) => terrain.minX + ((terrain.maxX - terrain.minX) * col) / (fineCols - 1),
    y: (row) => terrain.minY + ((terrain.maxY - terrain.minY) * row) / (fineRows - 1),
    h,
  }
}

/** Chaikin corner cutting; an open line keeps its two ends, where it meets the site edge. */
function chaikin(points: readonly Point2[], closed: boolean): Point2[] {
  if (points.length < 3) return [...points]
  const out: Point2[] = closed ? [] : [points[0] as Point2]
  const count = closed ? points.length : points.length - 1
  for (let index = 0; index < count; index += 1) {
    const a = points[index] as Point2
    const b = points[(index + 1) % points.length] as Point2
    if (closed || index > 0) out.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]])
    if (closed || index < count - 1) out.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]])
  }
  if (!closed) out.push(points[points.length - 1] as Point2)
  return out
}

/**
 * Leaves out points that lie within `THIN_TOLERANCE_M` of the chord from the last kept point to
 * the next one: the curve looks the same with a fraction of the pieces.
 */
function thin(points: readonly Point2[], closed: boolean): Point2[] {
  if (points.length < 3) return [...points]
  const kept: Point2[] = [points[0] as Point2]
  for (let index = 1; index < points.length - 1; index += 1) {
    const from = kept[kept.length - 1] as Point2
    const here = points[index] as Point2
    const next = points[index + 1] as Point2
    const dx = next[0] - from[0]
    const dy = next[1] - from[1]
    const chord = Math.hypot(dx, dy)
    const off = chord === 0 ? Math.hypot(here[0] - from[0], here[1] - from[1]) : Math.abs(dx * (here[1] - from[1]) - dy * (here[0] - from[0])) / chord
    if (off > THIN_TOLERANCE_M) kept.push(here)
  }
  kept.push(points[points.length - 1] as Point2)
  return closed && kept.length < 3 ? [...points] : kept
}

/** Joins cell segments that share a grid-edge crossing into whole lines, open or closed. */
function chain(segments: readonly (readonly [number, number])[]): { keys: number[]; closed: boolean }[] {
  const byKey = new Map<number, number[]>()
  segments.forEach(([a, b], index) => {
    for (const key of [a, b]) {
      const list = byKey.get(key)
      if (list) list.push(index)
      else byKey.set(key, [index])
    }
  })
  const used = new Uint8Array(segments.length)
  const lines: { keys: number[]; closed: boolean }[] = []
  const walk = (first: number, from: number) => {
    const keys = [from]
    let segment: number | undefined = first
    let key = from
    while (segment !== undefined) {
      used[segment] = 1
      const [a, b] = segments[segment] as readonly [number, number]
      key = a === key ? b : a
      keys.push(key)
      segment = byKey.get(key)?.find((next) => !used[next])
    }
    lines.push({ keys, closed: keys.length > 2 && keys[0] === key })
  }
  // Lines that end at the site edge first, walked from an end; what is left is closed loops.
  for (const [key, list] of byKey) {
    const only = list[0]
    if (list.length === 1 && only !== undefined && !used[only]) walk(only, key)
  }
  segments.forEach(([a], index) => {
    if (!used[index]) walk(index, a)
  })
  return lines
}

/**
 * Contour lines of the terrain in local ENU metres, as short straight pieces whose z is the level.
 * The grid is refined with a smooth surface through the measured heights (about 3 m spacing),
 * traced by marching squares, joined into whole lines and rounded by corner cutting, so a line
 * follows the landform as a curve instead of kinking at every grid triangle (ADR-0005 §4). Loops
 * under 15 m are dropped. Levels that are multiples of `majorInterval` go in `major`.
 * Renderer-free: the scene drapes the lines on the drawn surface.
 */
export function contourSegments(
  terrain: TerrainData,
  interval: number,
  majorInterval: number,
): { minor: ContourSegment[]; major: ContourSegment[] } {
  const minor: ContourSegment[] = []
  const major: ContourSegment[] = []
  if (terrain.cols < 2 || terrain.rows < 2) return { minor, major }
  const cell = Math.max(
    (terrain.maxX - terrain.minX) / (terrain.cols - 1),
    (terrain.maxY - terrain.minY) / (terrain.rows - 1),
  )
  const grid = refine(terrain, Math.min(MAX_REFINE, Math.max(1, Math.ceil(cell / TARGET_CELL_M))))
  const { cols, rows, h } = grid
  const value = (i: number, j: number) => h[i * cols + j] ?? 0
  // Edge keys: horizontal edge (i, j)–(i, j+1) is i·cols + j; vertical (i, j)–(i+1, j) is offset.
  const vertical = rows * cols
  const byLevel = new Map<number, (readonly [number, number])[]>()

  for (let i = 0; i < rows - 1; i += 1) {
    for (let j = 0; j < cols - 1; j += 1) {
      // Corners bottom-left, bottom-right, top-right, top-left; edge k joins corners k and k+1.
      const corners = [value(i, j), value(i, j + 1), value(i + 1, j + 1), value(i + 1, j)] as const
      const edges = [i * cols + j, vertical + i * cols + j + 1, (i + 1) * cols + j, vertical + i * cols + j] as const
      const low = Math.min(...corners)
      const high = Math.max(...corners)
      for (let step = Math.floor((low + LEVEL_NUDGE) / interval) + 1; step * interval - LEVEL_NUDGE <= high; step += 1) {
        const level = step * interval - LEVEL_NUDGE
        const above = corners.map((corner) => corner >= level)
        const crossed = edges.filter((_, k) => above[k] !== above[(k + 1) % 4])
        let pairs: (readonly [number, number])[]
        if (crossed.length === 2) {
          pairs = [[crossed[0] as number, crossed[1] as number]]
        } else if (crossed.length === 4) {
          // Saddle: corners on the centre's side join through it; the other two are cut off.
          const centreAbove = (corners[0] + corners[1] + corners[2] + corners[3]) / 4 >= level
          pairs = above[0] === centreAbove
            ? [[edges[0], edges[1]], [edges[2], edges[3]]]
            : [[edges[3], edges[0]], [edges[1], edges[2]]]
        } else {
          continue
        }
        const list = byLevel.get(step)
        if (list) list.push(...pairs)
        else byLevel.set(step, pairs)
      }
    }
  }

  const crossing = (key: number, level: number): Point2 => {
    const isVertical = key >= vertical
    const base = isVertical ? key - vertical : key
    const i = Math.floor(base / cols)
    const j = base % cols
    const a = value(i, j)
    const b = isVertical ? value(i + 1, j) : value(i, j + 1)
    const t = b === a ? 0.5 : Math.min(1, Math.max(0, (level - a) / (b - a)))
    return isVertical ? [grid.x(j), grid.y(i + t)] : [grid.x(j + t), grid.y(i)]
  }

  for (const [step, segments] of byLevel) {
    const level = step * interval
    const isMajor = Math.abs(level / majorInterval - Math.round(level / majorInterval)) < 1e-9
    const target = isMajor ? major : minor
    for (const line of chain(segments)) {
      let points = line.keys.map((key) => crossing(key, level))
      if (line.closed) points.pop()
      let length = 0
      for (let index = 1; index < points.length; index += 1) {
        const a = points[index - 1] as Point2
        const b = points[index] as Point2
        length += Math.hypot(b[0] - a[0], b[1] - a[1])
      }
      if (line.closed && length < MIN_LOOP_M) continue
      for (let pass = 0; pass < CHAIKIN_PASSES; pass += 1) points = chaikin(points, line.closed)
      points = thin(points, line.closed)
      const count = line.closed ? points.length : points.length - 1
      for (let index = 0; index < count; index += 1) {
        const a = points[index] as Point2
        const b = points[(index + 1) % points.length] as Point2
        if (a[0] !== b[0] || a[1] !== b[1]) target.push([[a[0], a[1], level], [b[0], b[1], level]])
      }
    }
  }

  return { minor, major }
}
