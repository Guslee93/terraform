/**
 * Seeded point-cloud vegetation. Pure and renderer-free (no three.js): for each mapped tree it
 * samples a porous canopy (points in an ellipsoid biased toward the surface, so the interior is
 * sparse) plus a few trunk points, at the size `treeFrame` gives the mesh trees. The same
 * seed gives the same output, and the same tree list therefore always reads the same way.
 *
 * This is the renderer-agnostic half of the point-cloud look; `PointVegetation.tsx` turns the
 * returned buffers into a `THREE.Points` object.
 */

/** One tree, already placed and sized by `treeFrame` (measured for laser trees, ADR-0047). */
export type VegetationTree = {
  readonly east: number
  readonly north: number
  readonly ground: number
  /** Canopy centre above the ground (m). */
  readonly canopyY: number
  /** Canopy half-axes (m): east, up, north. */
  readonly radii: readonly [number, number, number]
  /** Trunk height above the ground (m). */
  readonly trunk: number
}

export type VegetationLod = {
  /** Positions x, y, z per point (local ENU with y up, z = -north). */
  readonly positions: Float32Array
  /** Per-point RGB (0–1, linear): each tree's own green, mixed with its neighbours in the palette. */
  readonly colors: Float32Array
}

export type VegetationPoints = {
  readonly full: VegetationLod
  readonly mid: VegetationLod
  readonly far: VegetationLod
}

/** Points per tree: canopy + trunk. */
const CANOPY_POINTS = 120
const TRUNK_POINTS = 4

/** Foliage greens, dark to light. Each tree leans to one; its points mix in the shades either side. */
export const VEGETATION_GREENS = ['#2E4A2B', '#3D5F34', '#4F743F', '#66894C', '#82A266', '#9DB883'] as const

/** Small seeded PRNG (same mulberry32 as foliage.ts), so variety is stable across loads. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), state | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 0x100000000
  }
}

/** `#RRGGBB` → [r, g, b] in 0–1, gamma-encoded (what WCAG luminance math expects). */
export function hexToRgb(hex: string): [number, number, number] {
  const value = parseInt(hex.replace(/^#/, ''), 16)
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255]
}

/** One sRGB (gamma) channel in 0–1 → linear working-space 0–1 (three.js vertex colours are linear). */
function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

/** `#RRGGBB` → [r, g, b] in 0–1 linear working space, for a vertex-colour buffer. */
function hexToLinearRgb(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex)
  return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)]
}

/** WCAG 2.x relative luminance of an sRGB hex colour (0–1). */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex)
  const channel = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

/** WCAG contrast ratio of two hex colours (≥ 1, higher = more contrast). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la]
  return (hi + 0.05) / (lo + 0.05)
}

/** A random direction on the unit sphere, written into `out`. */
function direction(random: () => number, out: [number, number, number]): void {
  const y = random() * 2 - 1
  const azimuth = random() * Math.PI * 2
  const radius = Math.sqrt(1 - y * y)
  out[0] = radius * Math.cos(azimuth)
  out[1] = y
  out[2] = radius * Math.sin(azimuth)
}

/** Subsample a flat xyz/rgb array (3 floats per point) to a fixed fraction. */
function stride3(array: Float32Array, keepMod: number, keepLess: number): Float32Array {
  const out: number[] = []
  const count = array.length / 3
  for (let point = 0; point < count; point += 1) {
    if (point % keepMod >= keepLess) continue
    const offset = point * 3
    out.push(array[offset] ?? 0, array[offset + 1] ?? 0, array[offset + 2] ?? 0)
  }
  return new Float32Array(out)
}

export function buildVegetationPoints(
  trees: readonly VegetationTree[],
  seed: number,
  greens: readonly string[] = VEGETATION_GREENS,
): VegetationPoints {
  const random = mulberry32(seed)
  const palette = greens.map(hexToLinearRgb)
  const last = palette.length - 1
  const positions: number[] = []
  const colors: number[] = []
  const dir: [number, number, number] = [0, 0, 0]

  for (const tree of trees) {
    const [radiusX, radiusY, radiusZ] = tree.radii
    const centreY = tree.ground + tree.canopyY
    // The tree's own shade: anywhere along the palette, so some trees read dark and some light.
    const shade = random() * last

    for (let point = 0; point < CANOPY_POINTS; point += 1) {
      direction(random, dir)
      // Bias strongly toward the surface (porous shell, sparse interior): radius in the outer ~20 %.
      const shell = 0.8 + 0.2 * random()
      positions.push(
        tree.east + dir[0] * radiusX * shell,
        centreY + dir[1] * radiusY * shell,
        -tree.north + dir[2] * radiusZ * shell,
      )
      // Mix inside the tree: up to 1.5 palette steps either side of its shade, a touch lighter
      // towards the top of the crown (sunlit) and darker below, then a small brightness jitter.
      const at = Math.min(last, Math.max(0, shade + (random() - 0.5) * 3 + dir[1] * 0.6))
      const low = Math.floor(at)
      const mix = at - low
      const black: [number, number, number] = [0, 0, 0]
      const a = palette[low] ?? black
      const b = palette[Math.min(last, low + 1)] ?? black
      const jitter = 0.88 + 0.24 * random()
      colors.push(
        (a[0] + (b[0] - a[0]) * mix) * jitter,
        (a[1] + (b[1] - a[1]) * mix) * jitter,
        (a[2] + (b[2] - a[2]) * mix) * jitter,
      )
    }
    for (let point = 0; point < TRUNK_POINTS; point += 1) {
      const t = (point + 0.5) / TRUNK_POINTS
      positions.push(tree.east, tree.ground + tree.trunk * t, -tree.north)
      const jitter = 0.82 + 0.12 * random()
      const trunk: [number, number, number] = palette[0] ?? [0, 0, 0]
      colors.push(trunk[0] * jitter, trunk[1] * jitter, trunk[2] * jitter)
    }
  }

  const fullPositions = new Float32Array(positions)
  const fullColors = new Float32Array(colors)
  return {
    full: { positions: fullPositions, colors: fullColors },
    mid: { positions: stride3(fullPositions, 5, 2), colors: stride3(fullColors, 5, 2) },
    far: { positions: stride3(fullPositions, 20, 3), colors: stride3(fullColors, 20, 3) },
  }
}