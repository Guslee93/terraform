import type { TreeTuple } from '../features/sites/package'
import { FOLIAGE_VARIANTS, RADII } from './foliage'

/** Near-white multipliers preserve the canopy's per-face greens. */
export const TREE_TINTS = ['#FFFFFF', '#F2F7EE', '#FAFFF5', '#EAF2E6'] as const

export type TreeShape = 'round' | 'tall'

export type TreeVariant = {
  /** Multiplier on the illustrative tree size. */
  scale: number
  tint: number
  shape: TreeShape
  rotation: number
  variant: number
}

/** Small integer hash of a position (centimetre grid), so variety is stable across loads. */
function hash(east: number, north: number, salt: number): number {
  let value = Math.imul(Math.round(east * 100) ^ 0x9e3779b9, 0x85ebca6b)
  value = Math.imul(value ^ Math.round(north * 100) ^ salt, 0xc2b2ae35)
  value ^= value >>> 16
  return (value >>> 0) / 0x100000000
}

/**
 * Deterministic visual variety for an OSM tree point. OSM gives positions only, so size,
 * shape and tint are illustrative and only break up repetition.
 */
export function treeVariant(east: number, north: number): TreeVariant {
  return {
    scale: 0.75 + hash(east, north, 1) * 0.6,
    tint: Math.floor(hash(east, north, 2) * TREE_TINTS.length),
    shape: hash(east, north, 3) < 0.35 ? 'tall' : 'round',
    rotation: hash(east, north, 4) * Math.PI * 2,
    variant: Math.floor(hash(east, north, 5) * FOLIAGE_VARIANTS),
  }
}

/** Illustrative sizes (m) before the per-tree scale, for trees that carry a position only. */
export const CANOPY_RADIUS = 2.3
export const TRUNK_HEIGHT = 2.8

/** Where a tree's canopy and branches go, relative to the ground under it. */
export type TreeFrame = TreeVariant & {
  /** Canopy centre above the ground (m). */
  canopyY: number
  canopyScale: readonly [x: number, y: number, z: number]
  branchScale: number
}

/**
 * A tree measured in the laser data (ADR-0047) is drawn at its measured height and crown: the
 * canopy's top at the height, its width the crown. Position-only trees keep the illustrative size.
 */
export function treeFrame(tree: TreeTuple): TreeFrame {
  const variant = treeVariant(tree[0], tree[1])
  if (tree.length !== 4) {
    const s = variant.scale
    return { ...variant, canopyY: (TRUNK_HEIGHT + CANOPY_RADIUS * 0.75) * s, canopyScale: [CANOPY_RADIUS * s, CANOPY_RADIUS * s, CANOPY_RADIUS * s], branchScale: TRUNK_HEIGHT * s }
  }
  const [, , height, crown] = tree
  const shape: TreeShape = height > 3.2 * crown ? 'tall' : 'round'
  const [rx, ry] = RADII[shape]
  const across = crown / rx
  // Keep the shape's proportions, but leave at least 1.5 m of trunk under the canopy.
  const up = Math.max(0.3, Math.min(across, (height - 1.5) / (2 * ry)))
  const canopyY = height - ry * up
  return { ...variant, shape, canopyY, canopyScale: [across, up, across], branchScale: (canopyY * TRUNK_HEIGHT) / (TRUNK_HEIGHT + CANOPY_RADIUS * 0.75) }
}
