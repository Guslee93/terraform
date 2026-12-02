import { pointInPolygon } from '../../lib/polygon'
import type { Ring } from './geometry'
import type { SurfaceRaster } from './surface'

/**
 * Trees found in Kartverket's laser data (ADR-0047).
 *
 * Surface model (DOM, first return: roofs and tree tops) minus ground model (DTM) is the height
 * of everything standing on the ground. Off the mapped buildings, a dome-shaped peak over 3 m is
 * a tree crown: its top is the tree's position and height, the distance to where it falls below
 * half its height is its crown radius. Flat tops (bridges, sheds, buildings OpenStreetMap does not
 * have) are not crowns and are dropped.
 */

/** [east, north, height above ground (m), crown radius (m)]. */
export type CanopyTree = [east: number, north: number, height: number, crown: number]

/** Lower than this is shrubs, cars, fences and hedges. */
export const MIN_TREE_HEIGHT = 3
/** Taller than any Norwegian tree: a mast, a crane or a chimney. */
export const MAX_TREE_HEIGHT = 60
/** Mapped footprints are grown by this much: their edges and eaves sit outside the drawn outline. */
const BUILDING_BUFFER_M = 1.5
const MAX_CROWN_M = 8
/** A crown is a dome: this far from its top it has dropped by more than the tolerance. */
const FLAT_PROBE_M = 2
const FLAT_TOLERANCE_M = 0.3

/** Nearest neighbour the same peak can have, by height (m): tall trees have wide crowns. */
const peakSpacing = (height: number) => Math.min(5, Math.max(2, 1.5 + 0.1 * height))

export function detectTrees(surface: SurfaceRaster, ground: SurfaceRaster, frameSize: number, footprints: readonly Ring[]): CanopyTree[] {
  const { width: w, height: h } = surface
  if (ground.width !== w || ground.height !== h) throw new Error('Canopy: surface and ground rasters differ in size')
  const px = frameSize / w, py = frameSize / h
  const east = (col: number) => -frameSize / 2 + (col + 0.5) * px
  const north = (row: number) => frameSize / 2 - (row + 0.5) * py

  // Height above ground; no data and below-ground noise count as ground.
  const raw = new Float32Array(w * h)
  for (let i = 0; i < raw.length; i += 1) {
    const value = surface.heights[i]! - ground.heights[i]!
    raw[i] = Number.isFinite(value) && value > 0 ? value : 0
  }

  // Mapped buildings, grown by the buffer, are not canopy.
  const masked = new Uint8Array(w * h)
  for (const ring of footprints) {
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1])
    const c0 = Math.max(0, Math.floor((Math.min(...xs) + frameSize / 2) / px))
    const c1 = Math.min(w - 1, Math.floor((Math.max(...xs) + frameSize / 2) / px))
    const r0 = Math.max(0, Math.floor((frameSize / 2 - Math.max(...ys)) / py))
    const r1 = Math.min(h - 1, Math.floor((frameSize / 2 - Math.min(...ys)) / py))
    for (let row = r0; row <= r1; row += 1) {
      for (let col = c0; col <= c1; col += 1) if (pointInPolygon([east(col), north(row)], ring)) masked[row * w + col] = 1
    }
  }
  const grow = Math.ceil(BUILDING_BUFFER_M / Math.min(px, py))
  const chm = raw.slice()
  for (let row = 0; row < h; row += 1) {
    for (let col = 0; col < w; col += 1) {
      if (!masked[row * w + col]) continue
      for (let dr = -grow; dr <= grow; dr += 1) {
        for (let dc = -grow; dc <= grow; dc += 1) {
          const r = row + dr, c = col + dc
          if (r >= 0 && r < h && c >= 0 && c < w) chm[r * w + c] = 0
        }
      }
    }
  }

  // A 3 × 3 mean takes the speckle out of the lidar surface before peaks are looked for.
  const smooth = new Float32Array(w * h)
  for (let row = 0; row < h; row += 1) {
    for (let col = 0; col < w; col += 1) {
      let sum = 0, n = 0
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          const r = row + dr, c = col + dc
          if (r >= 0 && r < h && c >= 0 && c < w) { sum += chm[r * w + c]!; n += 1 }
        }
      }
      smooth[row * w + col] = sum / n
    }
  }
  const at = (row: number, col: number) => (row >= 0 && row < h && col >= 0 && col < w ? smooth[row * w + col]! : 0)

  // Peaks: at least as high as all eight neighbours, tallest first.
  const peaks: number[] = []
  for (let row = 0; row < h; row += 1) {
    for (let col = 0; col < w; col += 1) {
      const value = smooth[row * w + col]!
      if (value < MIN_TREE_HEIGHT) continue
      let top = true
      for (let dr = -1; dr <= 1 && top; dr += 1) for (let dc = -1; dc <= 1; dc += 1) if (at(row + dr, col + dc) > value) { top = false; break }
      if (top) peaks.push(row * w + col)
    }
  }
  peaks.sort((a, b) => smooth[b]! - smooth[a]! || a - b)

  const trees: CanopyTree[] = []
  const CELL = 5
  const near = new Map<string, CanopyTree[]>()
  const key = (x: number, y: number) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`
  const DIRS = [[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]] as const
  for (const index of peaks) {
    const row = Math.floor(index / w), col = index % w
    const x = east(col), y = north(row)
    const top = smooth[index]!
    const spacing = peakSpacing(top)
    let taken = false
    for (let gx = -1; gx <= 1 && !taken; gx += 1) {
      for (let gy = -1; gy <= 1 && !taken; gy += 1) {
        const cell = near.get(`${Math.floor(x / CELL) + gx},${Math.floor(y / CELL) + gy}`)
        if (cell?.some((t) => Math.hypot(t[0] - x, t[1] - y) < spacing)) taken = true
      }
    }
    if (taken) continue

    // Crown: walk out in eight directions until the dome drops below half the top or starts to
    // rise into the next crown.
    let reach = 0
    for (const [dc, dr] of DIRS) {
      const step = Math.hypot(dc * px, dr * py)
      let previous = top, distance = 0
      for (let s = 1; distance + step <= MAX_CROWN_M; s += 1) {
        const value = at(row - dr * s, col + dc * s)
        if (value < top / 2 || value > previous + 0.25) break
        previous = value
        distance += step
      }
      reach += distance
    }
    const crown = Math.min(MAX_CROWN_M, Math.max(1, reach / DIRS.length))

    // Flat top: a bridge deck, a shed or a building OpenStreetMap does not have. A crown falls
    // away from its top in every direction; a flat object stays level in at least two.
    let level = 0
    for (const [dc, dr] of DIRS) {
      const s = Math.max(1, Math.round(FLAT_PROBE_M / Math.hypot(dc * px, dr * py)))
      if (Math.abs(at(row - dr * s, col + dc * s) - top) < FLAT_TOLERANCE_M) level += 1
    }
    if (level >= 2) continue

    // The mean lowers a pointed top; the tree's height is the highest raw sample at the peak.
    let height = top
    for (let dr = -1; dr <= 1; dr += 1) {
      for (let dc = -1; dc <= 1; dc += 1) {
        const r = row + dr, c = col + dc
        if (r >= 0 && r < h && c >= 0 && c < w) height = Math.max(height, chm[r * w + c]!)
      }
    }
    if (height > MAX_TREE_HEIGHT) continue
    const tree: CanopyTree = [round(x, 2), round(y, 2), round(height, 1), round(crown, 1)]
    trees.push(tree)
    const k = key(x, y)
    near.set(k, [...(near.get(k) ?? []), tree])
  }
  return trees
}

const round = (value: number, digits: number) => Number(value.toFixed(digits))
