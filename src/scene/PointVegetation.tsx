import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { BufferGeometry, CanvasTexture, Float32BufferAttribute, PointsMaterial, SRGBColorSpace } from 'three'
import { sampleTerrainHeight } from '../features/sites/geometry'
import { dropTreesOnWater } from '../features/sites/treePlacement'
import { pointsOutsideRings } from '../lib/cullPoints'
import type { Vec2 } from '../lib/coordinates'
import type { SitePackage } from '../features/sites/package'
import { RADII } from './foliage'
import { DEFAULT_IMAGERY_LOOK, patchLookShader, type ImageryLook, type LookUniforms } from './imageryShader'
import { treeFrame } from './treeVariants'
import { buildVegetationPoints } from './vegetationPoints'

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
 * proposed masses (`exclude`, D29), then sample the ground and size each tree with `treeFrame` (measured for laser trees, ADR-0047).
 */
export function PointVegetation({
  sitePackage,
  exclude,
  look = DEFAULT_IMAGERY_LOOK,
}: {
  sitePackage: SitePackage
  exclude?: readonly (readonly Vec2[])[]
  /** The satellite image's brightness, contrast and saturation, applied to the trees too (ADR-0050 §6). */
  look?: ImageryLook
}) {
  const { trees, terrain, landcover } = sitePackage
  const sprite = useMemo(makeRoundSprite, [])
  useEffect(() => () => sprite.dispose(), [sprite])

  const lods = useMemo(() => {
    const onGround = dropTreesOnWater(trees, landcover)
    const visible = exclude ? pointsOutsideRings(onGround, exclude) : onGround
    const placed = visible.map((tree) => {
      const frame = treeFrame(tree)
      const [rx, ry, rz] = RADII[frame.shape]
      const [sx, sy, sz] = frame.canopyScale
      return {
        east: tree[0],
        north: tree[1],
        ground: sampleTerrainHeight(terrain, tree[0], tree[1]),
        canopyY: frame.canopyY,
        radii: [rx * sx, ry * sy, rz * sz] as const,
        trunk: frame.branchScale,
      }
    })
    return buildVegetationPoints(placed, SEED)
  }, [trees, terrain, landcover, exclude])

  // The look is uniforms of the one material: moving a slider never recompiles.
  const uniforms = useMemo((): LookUniforms => ({
    imageryBrightness: { value: 1 },
    imagerySaturation: { value: 1 },
    imageryContrast: { value: 1 },
  }), [])
  useLayoutEffect(() => {
    uniforms.imageryBrightness.value = look.brightness
    uniforms.imagerySaturation.value = look.saturation
    uniforms.imageryContrast.value = look.contrast
  }, [uniforms, look])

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
    pointsMaterial.onBeforeCompile = (shader) => patchLookShader(shader, uniforms)
    return pointsMaterial
  }, [sprite, dpr, uniforms])
  useEffect(() => () => material.dispose(), [material])

  const bandRef = useRef<0 | 1 | 2>(0)
  const geometry = useMemo(() => {
    const buffer = new BufferGeometry()
    buffer.setAttribute('position', new Float32BufferAttribute(lods.full.positions, 3))
    buffer.setAttribute('color', new Float32BufferAttribute(lods.full.colors, 3))
    // A new geometry starts at full density; reset so the next frame re-picks the band.
    bandRef.current = 0
    return buffer
  }, [lods])
  useEffect(() => () => geometry.dispose(), [geometry])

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