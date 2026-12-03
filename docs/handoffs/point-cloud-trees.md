# Point-cloud trees — change handoff (apply to `main`)

## Goal
Replace the instanced-mesh tree rendering with a porous, seeded **point-cloud** look
(`THREE.Points`), keeping the existing tree *placement* exactly as-is. This reproduces a look that
existed once before on the `run7/identity-lab` branch (commits `24cbc98` and `bacca4e`, tag
`TF-VIS-029`).

Work was done on a worktree at branch `cline/aa1e5`. It is uncommitted there; the `.md` below is
self-contained so it can be applied to `main`.

## Summary of changes
| File | Action |
|---|---|
| `src/scene/vegetationPoints.ts` | **new** — pure seeded point generator (no three.js) |
| `src/scene/PointVegetation.tsx` | **new** — `THREE.Points` renderer |
| `src/scene/vegetationPoints.test.ts` | **new** — unit tests |
| `src/scene/ViewportCanvas.tsx` | **edit** — swap `<Trees>` → `<PointVegetation>` |
| `src/scene/exportPasses.ts` | **edit** — hide `Points` in the export passes |

`src/scene/Trees.tsx` and `src/scene/foliage.ts` are **left untouched** (to revert, swap the two
`ViewportCanvas.tsx` lines back).

## Verification (already run on the working branch)
- `npm run typecheck` ✓ · `npm run lint` ✓ · `npm run build` ✓ · `npm run test` ✓ (1083 passed)
- Studio loads with 0 console/page errors; pixel-sampling the render confirms ~12 160 canopy-green
  pixels (the final denser + `#8CAC7C` state).

## Gotchas for the implementer
1. **Colour pipeline:** the point colours must be written to the vertex-colour buffer in **linear**
   working space, not gamma sRGB. The generator converts via `hexToLinearRgb`; skipping this makes
   the trees read as washed-out "dust".
2. **Export passes:** `THREE.Points` must be hidden in the depth/white/analysis passes (an override
   `Mesh*Material` applied to points draws junk) — see `isPoints` in `exportPasses.ts`.
3. **Shadows:** points cast no shadows, so tree shadows disappear (the mesh version did). This is an
   accepted trade-off.
4. **Placement is preserved** by reusing `dropTreesOnWater` → `pointsOutsideRings` →
   `sampleTerrainHeight` → `treeVariant` (the same helper calls as `Trees.tsx`).

## Tuning knobs
- `CANOPY_POINTS` (60) — canopy density per tree
- `VEGETATION_COLOUR` (`#8CAC7C`) — foliage colour
- `POINT_SIZE_PX` (2.5) — dot size in `PointVegetation.tsx`

## New files (apply verbatim)

### `src/scene/vegetationPoints.ts`
```typescript
/**
 * Seeded point-cloud vegetation. Pure and renderer-free (no three.js): for each mapped tree it
 * samples a porous canopy (points in an ellipsoid biased toward the surface, so the interior is
 * sparse) plus a few trunk points, sized from the same illustrative sizes as `Trees.tsx`. The same
 * seed gives the same output, and the same tree list therefore always reads the same way.
 *
 * This is the renderer-agnostic half of the point-cloud look; `PointVegetation.tsx` turns the
 * returned buffers into a `THREE.Points` object.
 */

export type VegetationShape = 'round' | 'tall'

export type VegetationTree = {
  readonly east: number
  readonly north: number
  readonly ground: number
  readonly scale: number
  readonly shape: VegetationShape
}

export type VegetationLod = {
  /** Positions x, y, z per point (local ENU with y up, z = -north). */
  readonly positions: Float32Array
  /** Per-point RGB (0–1) with a slight variation around the base colour. */
  readonly colors: Float32Array
}

export type VegetationPoints = {
  readonly full: VegetationLod
  readonly mid: VegetationLod
  readonly far: VegetationLod
}

/** Illustrative sizes (m) before the per-tree scale — same as Trees.tsx. */
export const CANOPY_RADIUS_M = 2.3
export const TRUNK_HEIGHT_M = 2.8
/** Canopy half-axes in canopy-radius units. */
export const CANOPY_RADII: Readonly<Record<VegetationShape, readonly [number, number, number]>> = {
  round: [1, 0.8, 1],
  tall: [0.65, 1.45, 0.65],
}

/** Points per tree: canopy + trunk. */
const CANOPY_POINTS = 60
const TRUNK_POINTS = 4

/** The foliage green the points cluster around. Kept in the same family as the mesh tree greens. */
export const VEGETATION_COLOUR = '#8CAC7C'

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
  baseColourHex: string = VEGETATION_COLOUR,
): VegetationPoints {
  const random = mulberry32(seed)
  const base = hexToLinearRgb(baseColourHex)
  const positions: number[] = []
  const colors: number[] = []
  const dir: [number, number, number] = [0, 0, 0]

  for (const tree of trees) {
    const [rx, ry, rz] = CANOPY_RADII[tree.shape]
    const radiusX = rx * CANOPY_RADIUS_M * tree.scale
    const radiusY = ry * CANOPY_RADIUS_M * tree.scale
    const radiusZ = rz * CANOPY_RADIUS_M * tree.scale
    // The canopy centre sits above the ground the same way Trees.tsx places it.
    const centreY = tree.ground + (TRUNK_HEIGHT_M + CANOPY_RADIUS_M * 0.75) * tree.scale

    for (let point = 0; point < CANOPY_POINTS; point += 1) {
      direction(random, dir)
      // Bias strongly toward the surface (porous shell, sparse interior): radius in the outer ~20 %.
      const shell = 0.8 + 0.2 * random()
      positions.push(
        tree.east + dir[0] * radiusX * shell,
        centreY + dir[1] * radiusY * shell,
        -tree.north + dir[2] * radiusZ * shell,
      )
      const jitter = 0.9 + 0.2 * random()
      colors.push(base[0] * jitter, base[1] * jitter, base[2] * jitter)
    }
    for (let point = 0; point < TRUNK_POINTS; point += 1) {
      const t = (point + 0.5) / TRUNK_POINTS
      positions.push(tree.east, tree.ground + TRUNK_HEIGHT_M * tree.scale * t, -tree.north)
      const jitter = 0.82 + 0.12 * random()
      colors.push(base[0] * jitter * 0.9, base[1] * jitter * 0.85, base[2] * jitter * 0.85)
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
```

### `src/scene/PointVegetation.tsx`
```typescript
import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { BufferGeometry, CanvasTexture, Float32BufferAttribute, PointsMaterial, SRGBColorSpace } from 'three'
import { sampleTerrainHeight } from '../features/sites/geometry'
import { dropTreesOnWater } from '../features/sites/treePlacement'
import { pointsOutsideRings } from '../lib/cullPoints'
import type { Vec2 } from '../lib/coordinates'
import type { SitePackage } from '../features/sites/package'
import { treeVariant } from './treeVariants'
import { buildVegetationPoints, VEGETATION_COLOUR } from './vegetationPoints'

/** Fixed seed: the same trees always give the same points. */
const SEED = 0x51f1c3
/** Point size in CSS pixels (screen-stable), clamped to this range. */
const POINT_SIZE_PX = 2.5
const POINT_SIZE_MIN_PX = 1.5
const POINT_SIZE_MAX_PX = 4

/** A soft round dot sprite, generated in code (no asset). */
function makeRoundSprite(): CanvasTexture {
  const size = 32
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')
  if (context) {
    const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
    gradient.addColorStop(0, 'rgba(255,255,255,1)')
    gradient.addColorStop(0.45, 'rgba(255,255,255,0.85)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    context.fillStyle = gradient
    context.fillRect(0, 0, size, size)
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

/** One LOD band, keyed on horizontal camera distance from the site origin. */
function lodBand(distance: number): 0 | 1 | 2 {
  if (distance > 1200) return 2
  if (distance > 600) return 1
  return 0
}

/**
 * Porous point-cloud trees (a `THREE.Points` object per site). Static, raycast-disabled so the
 * points never block picking or orbiting, and distance-thinned so far views stay cheap.
 *
 * Placement is identical to the mesh `Trees`: drop trees on water (ADR-0024), drop trees under
 * proposed masses (`exclude`, D29), then sample the ground and the illustrative per-tree variant.
 */
export function PointVegetation({
  sitePackage,
  exclude,
  colour = VEGETATION_COLOUR,
}: {
  sitePackage: SitePackage
  exclude?: readonly (readonly Vec2[])[]
  colour?: string
}) {
  const { trees, terrain, landcover } = sitePackage
  const sprite = useMemo(makeRoundSprite, [])
  useEffect(() => () => sprite.dispose(), [sprite])

  const lods = useMemo(() => {
    const onGround = dropTreesOnWater(trees, landcover)
    const visible = exclude ? pointsOutsideRings(onGround, exclude) : onGround
    const placed = visible.map(([east, north]) => {
      const variant = treeVariant(east, north)
      return {
        east,
        north,
        ground: sampleTerrainHeight(terrain, east, north),
        scale: variant.scale,
        shape: variant.shape,
      }
    })
    return buildVegetationPoints(placed, SEED, colour)
  }, [trees, terrain, landcover, exclude, colour])

  const gl = useThree((state) => state.gl)
  const dpr = gl.getPixelRatio()
  const material = useMemo(() => {
    const pointsMaterial = new PointsMaterial({
      // Screen-stable: a constant size in device pixels (CSS px × DPR), no distance attenuation.
      size: Math.min(POINT_SIZE_MAX_PX, Math.max(POINT_SIZE_MIN_PX, POINT_SIZE_PX)) * dpr,
      sizeAttenuation: false,
      map: sprite,
      vertexColors: true,
      transparent: true,
      alphaTest: 0.05,
      depthWrite: false,
    })
    return pointsMaterial
  }, [sprite, dpr])
  useEffect(() => () => material.dispose(), [material])

  const geometry = useMemo(() => {
    const buffer = new BufferGeometry()
    buffer.setAttribute('position', new Float32BufferAttribute(lods.full.positions, 3))
    buffer.setAttribute('color', new Float32BufferAttribute(lods.full.colors, 3))
    return buffer
  }, [lods])
  useEffect(() => () => geometry.dispose(), [geometry])

  const bandRef = useRef<0 | 1 | 2>(0)
  useFrame(({ camera }) => {
    const band = lodBand(Math.hypot(camera.position.x, camera.position.z))
    if (band === bandRef.current) return
    bandRef.current = band
    const lod = band === 2 ? lods.far : band === 1 ? lods.mid : lods.full
    geometry.setAttribute('position', new Float32BufferAttribute(lod.positions, 3))
    geometry.setAttribute('color', new Float32BufferAttribute(lod.colors, 3))
  })

  if (lods.full.positions.length === 0) return null
  return <points geometry={geometry} material={material} raycast={() => null} frustumCulled={false} />
}
```

### `src/scene/vegetationPoints.test.ts`
```typescript
import { describe, expect, it } from 'vitest'
import { buildVegetationPoints, contrastRatio, VEGETATION_COLOUR } from './vegetationPoints'

const tree = { east: 0, north: 0, ground: 10, scale: 1, shape: 'round' as const }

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
```

## Edits to existing files
```diff
diff --git a/src/scene/ViewportCanvas.tsx b/src/scene/ViewportCanvas.tsx
index 22a8d17..e335197 100644
--- a/src/scene/ViewportCanvas.tsx
+++ b/src/scene/ViewportCanvas.tsx
@@ -36,7 +36,7 @@ import type { FlowResult } from '../features/analysis/flowRunner'
 import type { RoofSolarValue } from '../features/analysis/roofSolar'
 import { DEFAULT_WIND, displayAt, flowAtHeight, windCaption, windDrawLift, type WindSettings, type WindBaseline, type ClimateOverlay } from '../features/analysis/climateView'
 import { MassLayer, type MassAnnotation } from './MassLayer'
-import { Trees } from './Trees'
+import { PointVegetation } from './PointVegetation'
 import { visibleTierFootprints } from './massFootprints'
 import { webglRendererName } from './rendererTier'
 import { createFrameBudget, downgrade, RENDER_PROFILES, resolveProfile, type RenderPreference, type RenderProfile } from './renderQuality'
@@ -686,11 +686,7 @@ export function ViewportCanvas({
 
             <group name="live-scenario">
             {layers.trees && (
-              <Trees
-                sitePackage={sitePackage}
-                exclude={treeExclude}
-                detail={profile === 'low' ? 'simple' : 'full'}
-              />
+              <PointVegetation sitePackage={sitePackage} exclude={treeExclude} />
             )}
             <MassLayer
               editor={editor}
diff --git a/src/scene/exportPasses.ts b/src/scene/exportPasses.ts
index 21b1fc7..8244dd0 100644
--- a/src/scene/exportPasses.ts
+++ b/src/scene/exportPasses.ts
@@ -71,6 +71,11 @@ function isFatLine(object: Object3D): boolean {
   return material?.isLineMaterial === true
 }
 
+/** Point clouds must not take a mesh override material; they are hidden for the export passes. */
+function isPoints(object: Object3D): boolean {
+  return (object as Object3D & { isPoints?: boolean }).isPoints === true
+}
+
 /**
  * Renders the depth, white-model and analysis passes of the current view with `gl`, returning
  * PNG data URLs. Scene state (override material, background, fog, visibility, clear colour,
@@ -88,7 +93,7 @@ export function renderPasses(gl: WebGLRenderer, scene: Scene, camera: Camera, fo
   }
   const hidden: Object3D[] = []
   scene.traverse((object) => {
-    if (object.visible && isFatLine(object)) {
+    if (object.visible && (isFatLine(object) || isPoints(object))) {
       object.visible = false
       hidden.push(object)
     }
```
