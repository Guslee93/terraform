import { WindHeatmap } from './WindHeatmap'
import { RoofWind } from './RoofWind'
import { WindRampBar } from './WindRampBar'
import type { FootprintBuilding } from '../features/analysis/grid'
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Grid, Line, OrbitControls } from '@react-three/drei'
import type { ThreeEvent } from '@react-three/fiber'
import { DoubleSide, EdgesGeometry, Float32BufferAttribute, MeshStandardMaterial, NeutralToneMapping, NotEqualStencilFunc, PMREMGenerator, ReplaceStencilOp, Vector3, type WebGLProgramParametersWithUniforms } from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import type { CameraPresetId } from '../features/sites/manifest'
import type { SitePackage } from '../features/sites/package'
import { contourSegments } from '../features/sites/contours'
import { sampleTerrainHeight, terrainHeightRange } from '../features/sites/geometry'
import { enuToThreeXyz, type Vec2 } from '../lib/coordinates'
import { EMPTY_SELECTION } from '../features/massing/types'
import { cameraLocked, type EditorEvent, type EditorState } from '../features/editor/interaction'
import { CameraRig, type OrbitControlsHandle } from './CameraRig'
import { HudProbe } from './HudProbe'
import { fitShadowFrustum, lightRig, sunPosition } from './lighting'
import type { SunDirection } from '../features/analysis/sun'
import { ClimateLayer } from './ClimateLayer'
import { NoiseBands } from './NoiseBands'
import { ParcelLines, SectionLine } from './ParcelLines'
import { SlopeOverlay } from './SlopeOverlay'
import { RunoffOverlay } from './RunoffOverlay'
import type { Runoff } from '../features/analysis/runoff'
import type { TerrainRaster } from '../features/analysis/terrainTools'
import type { Parcel } from '../features/analysis/parcels'
import type { NoiseMetric, NoisePolygon } from '../features/analysis/officialNoise'
import { FacadeSun, type FacadeOverlay } from './FacadeSun'
import { RoofSolar } from './RoofSolar'
import { SunHoursLayer, SunHoursRampBar } from './SunHoursLayer'
import { sunHoursDisclaimer } from '../features/analysis/sunHours'
import { hasMeasuredHeights } from '../features/sites/provenance'
import type { CircleSunHours } from '../features/analysis/circleSunHours'
import type { AnalysisCircle as AnalysisCircleShape } from '../features/analysis/circle'
import { WindStreamlines } from './WindStreamlines'
import { WindParticles } from './WindParticles'
import { AnalysisCircle } from './AnalysisCircle'
import { WindLiftHandle } from './WindLiftHandle'
import { fadedBuildings, windFlowStyle } from '../features/analysis/windLift'
import { WorstArrows } from './WorstArrows'
import type { FlowResult } from '../features/analysis/flowRunner'
import type { RoofSolarValue } from '../features/analysis/roofSolar'
import { DEFAULT_WIND, displayAt, flowAtHeight, windCaption, windDrawLift, type WindSettings, type WindBaseline, type ClimateOverlay } from '../features/analysis/climateView'
import { MassLayer, type MassAnnotation } from './MassLayer'
import { PointVegetation } from './PointVegetation'
import { visibleTierFootprints } from './massFootprints'
import { isSoftwareRenderer, webglRendererName } from './rendererTier'
import { createFrameBudget, downgrade, RENDER_PROFILES, resolveProfile, type RenderPreference, type RenderProfile } from './renderQuality'
import { detectWebGL } from './webglSupport'
import { PassExporter } from './PassExporter'
import { ANALYSIS_OVERLAY_NAME, type PassImages } from './exportPasses'
import { CameraHud } from './CameraHud'
import { createLandCoverTexture, WATER_COLOR } from './landCoverTexture'
import { useImagery, type Drape, type ImageryState } from './useImagery'
import { DEFAULT_IMAGERY_LOOK, imageryUniforms, patchImageryShader, type ImageryLook } from './imageryShader'
import { tilesThisSession } from '../features/imagery/provider'
import { createWaterGeometry } from './waterGeometry'
import { carveTerrainForWater, computeWaterSurfaces, type WaterSurface } from '../features/sites/waterSurface'
import { SceneErrorBoundary, SceneUnavailable } from './SceneErrorBoundary'
import {
  createContextGeometry,
  contourLinePoints,
  createRoadGeometry,
  createTerrainGeometry,
  createTerrainGridGeometry,
  createTerrainSkirtGeometry,
  plotMistFrame,
  type MistFrame,
} from './siteGeometry'

export type SceneLayers = {
  terrain: boolean
  context: boolean
  streets: boolean
  trees: boolean
  /** Illustrative ground tints for parks, grass, woods, plazas, protected areas and water. */
  ground: boolean
  /** Parcel outlines from the eiendomskart (ADR-0035). */
  parcels: boolean
}

type ViewportProps = {
  sitePackage: SitePackage
  sun: SunDirection
  layers: SceneLayers
  presetId: CameraPresetId
  cameraNonce: number
  editor: EditorState
  dispatch: (event: EditorEvent) => void
  editable: boolean
  annotations?: ReadonlyMap<string, MassAnnotation>
  renderPreference: RenderPreference
  /** Wind screening cells; null when the wind layer is off. */
  climate?: ClimateOverlay | null
  /** The official road-noise bands (ADR-0034) and the claim shown with them; null when off. */
  noise?: { readonly polygons: readonly NoisePolygon[]; readonly metric: NoiseMetric; readonly caption: string } | null
  /** Per-roof clear-sky irradiation, aligned with `windBuildings`; null when Roof solar is off. */
  roofSolar?: readonly RoofSolarValue[] | null
  /** Façade sun-hours or VSC quads; null when neither façade layer is showing. */
  facade?: FacadeOverlay | null
  /**
   * Sun hours on the ground, roofs and façades in the analysis circle (ADR-0031). `buildings` is the
   * array `result` was computed for; the circle shows while the first result computes.
   */
  sunHours?: { readonly circle: AnalysisCircleShape; readonly result: CircleSunHours | null; readonly buildings: readonly FootprintBuilding[]; readonly computing: boolean } | null
  /** Live 2D wind flow for the particle layer; null when wind is off. */
  windFlow?: FlowResult | null
  windSettings?: WindSettings
  windBuildings?: readonly FootprintBuilding[]
  windBaseline?: WindBaseline | null
  windStreamlines?: boolean
  /** Worst-case view (ADR-0015): arrows instead of the single-direction flow layers. */
  windWorst?: { readonly cells: Float32Array; readonly worstFrom: readonly number[] } | null
  /** The wind demo's orbit angle in degrees, read every frame; null when the demo is not playing. */
  demoOrbit?: RefObject<number> | null
  onStopDemo?: () => void
  /** Wind analysis circle (ring + particle bounds); null when wind is off. */
  windCircle?: { readonly centre: Vec2; readonly radius: number } | null
  /** Solved wind heights above terrain, ascending: the stops of the lift handle (ADR-0028). */
  windHeights?: readonly number[]
  /** Lifting the wind map: the handle snaps to a solved height. No handle when absent. */
  onWindHeightChange?: (heightM: number) => void
  /** When set, the next ground click picks a point (e.g. placing the wind circle) instead of editing. */
  onPickPoint?: (point: Vec2) => void
  /** Endless ENU floor grid (1 m minor, 10 m major) under the site block. */
  grid?: boolean
  /** Each new number captures the export passes once (ADR-0019). */
  exportRequest?: number | null
  /** Terrain tools (ADR-0037): the slope overlay's raster, and the section's picked points. */
  slope?: { readonly raster: TerrainRaster; readonly degrees: Float32Array } | null
  section?: readonly Vec2[]
  /** The runoff screening (ADR-0038) and the claim shown with it; null when the Water card is closed. */
  runoff?: { readonly result: Runoff | null; readonly caption: string } | null
  /** The selected parcel, and the ground click that selects one while the parcel layer is on (ADR-0035). */
  selectedParcel?: Parcel | null
  onPickParcel?: (point: Vec2) => void
  /** Attribution lines burned into the exported images (ADR-0032). */
  exportCredits?: readonly string[]
  onExport?: (result: PassImages | Error) => void
  /** Brightness and saturation of the satellite image (ADR-0046 §12). */
  imageryLook?: ImageryLook
  /** Told whenever the satellite image starts loading, shows or fails, so its controls show only when it does. */
  onImageryStatus?: (status: ImageryState['status']) => void
}

/** Pointer travel (px) below which a press-and-release counts as a click, not an orbit. */
const CLICK_TOLERANCE_PX = 4

/** Cool light grey (owner, 3 Dec 2026): the background, the fog and the mist around the plot. */
const VIEWPORT_BACKGROUND = '#EDEFF1'
/** Ground plane one step below the background; fog fades it into the horizon. */
const GROUND_COLOR = '#E7E9EC'
const GRID_MINOR_COLOR = '#D9DCE0'
const GRID_MAJOR_COLOR = '#D3D7DC'
const CONTEXT_COLOR = '#FAF9F6'
const EDGE_COLOR = '#7E7D7A'
/** One line-weight knob. 0.85 matches Hektar's thin mid-grey outline (≈ 140/255 on white walls). */
const EDGE_OPACITY = 0.85
/** Crease angle (degrees) above which a context edge is drawn; hides coplanar triangle seams. */
const EDGE_THRESHOLD_DEG = 30
/** Contours every 1 m, emphasised every 5 m; skipped on sites with less relief than that. */
const CONTOUR_INTERVAL_M = 1
const CONTOUR_MAJOR_INTERVAL_M = 5
const CONTOUR_MIN_RELIEF_M = 2
/**
 * Contour ink (ADR-0005 §4): light over the satellite photo, dark over the plain ground; major
 * lines a little wider. Hairlines, see-through, so the ground reads first (owner, 4 Dec 2026).
 */
const CONTOUR_ON_PHOTO = { color: '#FFFFFF', minor: 0.14, major: 0.35 }
const CONTOUR_ON_PAPER = { color: '#6E6D6A', minor: 0.15, major: 0.32 }
const CONTOUR_WIDTH_PX = { minor: 0.75, major: 1.1 }

type GroundHandlers = {
  onGroundClick?: (point: Vec2, elevation: number) => void
  onGroundMove?: (point: Vec2) => void
}

function TerrainMesh({
  terrain,
  landcover,
  showGrid,
  showGround,
  drape,
  look,
  onGroundClick,
  onGroundMove,
}: {
  terrain: SitePackage['terrain']
  landcover: SitePackage['landcover']
  showGrid: boolean
  /** The land cover tint rides on the terrain mesh, so the toggle drops the texture, not the mesh. */
  showGround: boolean
  /** Satellite imagery on its own UV set (ADR-0046); replaces the land-cover tint when present. */
  drape?: Drape
  /** Brightness and saturation of the satellite image. */
  look: ImageryLook
} & GroundHandlers) {
  const geometry = useMemo(() => createTerrainGeometry(terrain), [terrain])
  const grid = useMemo(() => createTerrainGridGeometry(terrain), [terrain])
  const skirt = useMemo(() => createTerrainSkirtGeometry(terrain), [terrain])
  // Parks green, water blue, painted in plan and draped by the terrain UVs (ADR-0005 §5).
  const landcoverTexture = useMemo(
    () => createLandCoverTexture(landcover, terrain),
    [landcover, terrain],
  )
  useEffect(() => () => landcoverTexture?.dispose(), [landcoverTexture])
  // The drape's per-vertex UVs ride on the same mesh as a second set (texture.channel = 1),
  // attached before the frame that first draws the imagery material.
  useLayoutEffect(() => {
    if (drape) geometry.setAttribute('uv1', new Float32BufferAttribute(drape.uvs, 2))
    if (drape?.inset) geometry.setAttribute('insetUv', new Float32BufferAttribute(drape.inset.uvs, 2))
  }, [geometry, drape])
  const imagery = showGround && drape
  // The inset and the look are uniforms of the one imagery material: changing them never recompiles.
  const uniforms = useMemo(imageryUniforms, [])
  useLayoutEffect(() => {
    uniforms.imageryInset.value = drape?.inset?.texture ?? null
    uniforms.imageryInsetOn.value = drape?.inset ? 1 : 0
  }, [uniforms, drape])
  useLayoutEffect(() => {
    uniforms.imageryBrightness.value = look.brightness
    uniforms.imagerySaturation.value = look.saturation
    uniforms.imageryContrast.value = look.contrast
    uniforms.imageryTransparency.value = look.transparency
  }, [uniforms, look])
  const onImageryCompile = useCallback((shader: WebGLProgramParametersWithUniforms) => patchImageryShader(shader, uniforms), [uniforms])
  const contours = useMemo(() => {
    const { min, max } = terrainHeightRange(terrain)
    const { minor, major } =
      max - min < CONTOUR_MIN_RELIEF_M
        ? { minor: [], major: [] }
        : contourSegments(terrain, CONTOUR_INTERVAL_M, CONTOUR_MAJOR_INTERVAL_M)
    return { minor: contourLinePoints(minor, terrain), major: contourLinePoints(major, terrain) }
  }, [terrain])
  // Contours read against what is under them: light over the photo, dark over the plain ground.
  const contourInk = imagery && look.transparency < 0.5 ? CONTOUR_ON_PHOTO : CONTOUR_ON_PAPER

  useEffect(
    () => () => {
      geometry.dispose()
      grid.dispose()
      skirt.dispose()
    },
    [geometry, grid, skirt],
  )

  return (
    <group>
      <mesh
        geometry={geometry}
        receiveShadow
        onClick={(event: ThreeEvent<MouseEvent>) => {
          if (!onGroundClick || event.delta > CLICK_TOLERANCE_PX) return
          onGroundClick([event.point.x, -event.point.z], event.point.y)
        }}
        onPointerMove={(event: ThreeEvent<PointerEvent>) =>
          onGroundMove?.([event.point.x, -event.point.z])
        }
      >
        {/* three compiles the texture lookup into the shader, so dropping `map` on a live
            material leaves the tint on screen. A new material per state recompiles it. */}
        {imagery ? (
          <meshStandardMaterial key="imagery" map={drape.texture} onBeforeCompile={onImageryCompile} roughness={0.97} metalness={0} />
        ) : (
          <meshStandardMaterial
            key={showGround ? 'tinted' : 'plain'}
            vertexColors
            map={showGround ? landcoverTexture : undefined}
            roughness={0.97}
            metalness={0}
          />
        )}
      </mesh>
      <mesh geometry={skirt} receiveShadow>
        <meshStandardMaterial color="#DCD8D1" roughness={1} metalness={0} side={DoubleSide} />
      </mesh>
      {(['minor', 'major'] as const).map((kind) => contours[kind].length > 0 && (
        <Line key={kind} points={contours[kind]} segments color={contourInk.color} lineWidth={CONTOUR_WIDTH_PX[kind]}
          transparent opacity={contourInk[kind]} depthWrite={false} />
      ))}
      <lineSegments geometry={grid} visible={showGrid}>
        <lineBasicMaterial color="#7C8E7D" transparent opacity={0.22} depthWrite={false} />
      </lineSegments>
    </group>
  )
}

/**
 * The provider's logo and credits, on screen whenever the imagery is (ADR-0046 §6, ADR-0049);
 * the fallback notice when it failed; and, in development, the tiles this tab has requested.
 */
function ImageryCredits({ imagery }: { imagery: ReturnType<typeof useImagery> }) {
  if (imagery.status === 'off') return null
  return (
    <div className="pointer-events-none absolute bottom-3 right-3 z-20 flex flex-col items-end gap-1 text-caption">
      {imagery.status === 'loading' && <p className="rounded-chip bg-surface/90 px-2 py-1 text-ink-secondary">Loading satellite imagery…</p>}
      {imagery.status === 'failed' && <p role="status" className="rounded-chip bg-surface/90 px-2 py-1 text-ink-secondary">{imagery.message}</p>}
      {imagery.status === 'ready' && (
        <div className="flex items-end max-sm:flex-col">
          {/* On phones the credits sit above the logo, so the corner stays narrow and clear of the
              compass. Mapbox's wordmark at its own size (88 × 23 px), never restyled (ADR-0049). */}
          <p className="whitespace-nowrap rounded-chip bg-surface/90 px-2 py-0.5 text-right text-ink-secondary">{imagery.credits}</p>
          {imagery.logo && <img src={imagery.logo.src} alt={imagery.logo.label} className="mx-[10px] mt-[10px] mb-[5px] h-[23px] w-auto" />}
        </div>
      )}
      {import.meta.env.DEV && imagery.status === 'ready' && (
        <p className="rounded-chip bg-surface/90 px-2 py-0.5 font-mono text-ink-secondary">dev · {imagery.tiles} tiles this site · {tilesThisSession()} this tab</p>
      )}
    </div>
  )
}

const NO_FADE: ReadonlySet<number> = new Set()
/** Buildings below the lifted wind disc no longer block the wind there; they are drawn faint. */
const FADED_OPACITY = 0.22

/** One shader switch per material: draw only the faded (`keep` 1) or only the solid (`keep` 0) buildings. */
function fadeShader(material: MeshStandardMaterial, keep: 0 | 1) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = 'attribute float faded;\nvarying float vFaded;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvFaded = faded;')
    shader.fragmentShader = 'varying float vFaded;\n' + shader.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\nif (${keep === 1 ? 'vFaded < 0.5' : 'vFaded > 0.5'}) discard;`)
  }
  material.customProgramCacheKey = () => `context-fade-${keep}`
  return material
}

function ContextBuildings({ buildings, faded = NO_FADE }: { buildings: SitePackage['buildings']['buildings']; faded?: ReadonlySet<number> }) {
  // Built once. While the wind disc is lifted (ADR-0028 phase 3) the buildings it passes over are
  // flagged in a per-vertex attribute: the solid material skips them and a faint material draws
  // them. Rebuilding the merged mesh instead cost 65–100 ms per height step on Compact Infill
  // (code review 2026-11-13, finding 6); writing the flags is a fill over a few vertex ranges.
  const geometry = useMemo(() => {
    const merged = createContextGeometry(buildings)
    merged.setAttribute('faded', new Float32BufferAttribute(new Float32Array(merged.getAttribute('position').count), 1))
    return merged
  }, [buildings])
  const edges = useMemo(() => new EdgesGeometry(geometry, EDGE_THRESHOLD_DEG), [geometry])
  const solidMaterial = useMemo(() => fadeShader(new MeshStandardMaterial({ color: CONTEXT_COLOR, roughness: 0.9, metalness: 0, flatShading: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }), 0), [])
  const fadedMaterial = useMemo(() => fadeShader(new MeshStandardMaterial({ color: CONTEXT_COLOR, roughness: 0.9, metalness: 0, flatShading: true, transparent: true, opacity: FADED_OPACITY, depthWrite: false }), 1), [])

  useEffect(() => {
    const attribute = geometry.getAttribute('faded') as Float32BufferAttribute
    const starts = geometry.userData.buildingStarts as Int32Array
    const flags = attribute.array as Float32Array
    flags.fill(0)
    for (const index of faded) flags.fill(1, starts[index], starts[index + 1])
    attribute.needsUpdate = true
  }, [geometry, faded])

  useEffect(
    () => () => {
      geometry.dispose()
      edges.dispose()
    },
    [geometry, edges],
  )
  useEffect(() => () => { solidMaterial.dispose(); fadedMaterial.dispose() }, [solidMaterial, fadedMaterial])

  return (
    <group>
      {/* The solid mesh's shadow pass still includes faded buildings: they still shade the ground. */}
      <mesh geometry={geometry} material={solidMaterial} castShadow receiveShadow />
      <lineSegments geometry={edges}>
        <lineBasicMaterial color={EDGE_COLOR} transparent opacity={EDGE_OPACITY} depthWrite={false} />
      </lineSegments>
      {faded.size > 0 && <mesh geometry={geometry} material={fadedMaterial} />}
    </group>
  )
}

/**
 * Neutral light grey, the owner's pick (3 Dec 2026). The lit ribbon renders paler than this value.
 */
const ROAD_COLOR = '#D3D3D3'
/** Half see-through, so the ground image shows under the streets (owner's pick, 4 Dec 2026; was 85 %). */
const ROAD_OPACITY = 0.5

function Streets({ roads, terrain }: { roads: SitePackage['roads']; terrain: SitePackage['terrain'] }) {
  const geometry = useMemo(
    () => createRoadGeometry(roads, terrain),
    [roads, terrain],
  )
  useEffect(() => () => geometry.dispose(), [geometry])

  return (
    <mesh geometry={geometry} receiveShadow>
      <meshStandardMaterial
        color={ROAD_COLOR}
        roughness={1}
        metalness={0}
        transparent
        opacity={ROAD_OPACITY}
        depthWrite={false}
        // The ribbons overlap at every joint and crossing; the stencil lets each pixel take the
        // road once, so overlaps are not darker. Cleared every frame with the depth buffer.
        stencilWrite
        stencilRef={1}
        stencilFunc={NotEqualStencilFunc}
        stencilZPass={ReplaceStencilOp}
        polygonOffset
        polygonOffsetFactor={-2}
        polygonOffsetUnits={-2}
      />
    </mesh>
  )
}

/**
 * The water of the site, as a surface (ADR-0025).
 *
 * It is drawn as its own flat mesh rather than painted onto the terrain, so it cannot take the
 * relief of the ground underneath it. The ground inside a mapped water body is cut down to the
 * water surface, so the water lies in the landscape instead of on top of it.
 */
function Water({ surfaces }: { surfaces: readonly WaterSurface[] }) {
  const geometry = useMemo(() => createWaterGeometry(surfaces), [surfaces])
  useEffect(() => () => geometry.dispose(), [geometry])
  if (!surfaces.length) return null
  return (
    <mesh geometry={geometry} receiveShadow>
      <meshStandardMaterial color={WATER_COLOR} roughness={0.55} metalness={0} />
    </mesh>
  )
}

/** Matches createTerrainSkirtGeometry's default drop. */
const SKIRT_DROP_M = 2

/**
 * Endless floor grid (ADR-0016). It sits at the base of the terrain skirt (2 m below the lowest
 * terrain sample), so the terrain block stands on it like a model on a table and the two never
 * share a depth (no z-fighting). The ground plane sits a further 0.6 m down for the same reason.
 * Lines fall on whole ENU metres (mesh at east = north = 0). Two layers, so nothing aliases:
 * 10 m lines fade out around the site; 1 m lines exist only within ~140 m of the camera, i.e.
 * once you zoom in, where they are several pixels apart.
 */
function FloorGrid({ terrain, viewScale }: { terrain: SitePackage['terrain']; viewScale: number }) {
  const floor = terrainHeightRange(terrain).min - SKIRT_DROP_M
  return (
    <>
      <mesh rotation-x={-Math.PI / 2} position={[0, floor - 0.6, 0]}>
        <circleGeometry args={[3000 * viewScale, 64]} />
        <meshBasicMaterial color={GROUND_COLOR} toneMapped={false} />
      </mesh>
      <Grid
        position={[0, floor, 0]}
        infiniteGrid
        cellSize={10}
        cellThickness={0}
        sectionSize={10}
        sectionThickness={0.8}
        sectionColor={GRID_MAJOR_COLOR}
        fadeDistance={460 * viewScale}
        fadeStrength={2.2}
        fadeFrom={0}
        followCamera={false}
      />
      <Grid
        position={[0, floor + 0.01, 0]}
        infiniteGrid
        cellSize={1}
        cellThickness={0}
        sectionSize={1}
        sectionThickness={0.6}
        sectionColor={GRID_MINOR_COLOR}
        fadeDistance={140}
        fadeStrength={1.5}
        fadeFrom={1}
        followCamera={false}
      />
    </>
  )
}

/**
 * Image-based fill (rendering spec Phase 1): a procedural room baked once into a PMREM, so
 * faces get soft, direction-varied daylight instead of one flat ambient grey. No HDRI file.
 * The background stays the flat viewport colour; only lit materials see it.
 */
function EnvironmentLight({ intensity }: { intensity: number }) {
  const gl = useThree((state) => state.gl)
  const scene = useThree((state) => state.scene)
  useEffect(() => {
    const pmrem = new PMREMGenerator(gl)
    const room = new RoomEnvironment()
    const target = pmrem.fromScene(room, 0.04)
    room.dispose()
    pmrem.dispose()
    scene.environment = target.texture
    return () => {
      scene.environment = null
      target.dispose()
    }
  }, [gl, scene])
  useEffect(() => {
    scene.environmentIntensity = intensity
  }, [scene, intensity])
  return null
}

/** Floor for the shadow volume's height so proposed masses taller than the context still cast. */
const MIN_SHADOW_HEIGHT = 60

function SiteLights({ sitePackage, sun, profile }: {
  sitePackage: SitePackage
  sun: SunDirection
  profile: RenderProfile
}) {
  const frustum = useMemo(() => {
    const { terrain, buildings } = sitePackage
    const corners = [terrain.minX, terrain.maxX].flatMap((east) =>
      [terrain.minY, terrain.maxY].map((north) => Math.hypot(east, north)),
    )
    const { min, max } = terrainHeightRange(terrain)
    const tops = buildings.buildings.map((building) => building.baseElevation + building.height)
    // ponytail: masses above MIN_SHADOW_HEIGHT can clip at the frustum edge; feed mass tops in if that shows.
    return fitShadowFrustum(Math.max(...corners), Math.max(-min, max, ...tops, MIN_SHADOW_HEIGHT))
  }, [sitePackage])
  const rig = lightRig(sun, profile)
  const shadowMapSize = RENDER_PROFILES[profile].shadowMapSize

  return (
    <>
      {/* Fill low enough that walls read by their angle to the sun (Hektar: ≈195 away, ≈225 oblique, white facing). */}
      <EnvironmentLight intensity={rig.environment} />
      <ambientLight intensity={rig.ambient} />
      <hemisphereLight args={[rig.hemisphere.sky, rig.hemisphere.ground, rig.hemisphere.intensity]} />
      {rig.sun && (
        <directionalLight
          // Recreate the light when the map size changes, releasing the previous shadow target.
          key={profile}
          position={sunPosition(sun.azimuthDeg, sun.elevationDeg, frustum.distance)}
          intensity={rig.sun.intensity}
          castShadow={rig.sun.castShadow}
          shadow-mapSize-width={shadowMapSize}
          shadow-mapSize-height={shadowMapSize}
          shadow-camera-left={-frustum.halfExtent}
          shadow-camera-right={frustum.halfExtent}
          shadow-camera-top={frustum.halfExtent}
          shadow-camera-bottom={-frustum.halfExtent}
          shadow-camera-near={frustum.near}
          shadow-camera-far={frustum.far}
          shadow-radius={1}
          shadow-bias={-0.0002}
          shadow-normalBias={0.03}
        />
      )}
    </>
  )
}

const SceneComposer = lazy(() => import('./SceneComposer'))

/** Below this canvas width the scene renders without ambient occlusion (ADR-0005 §3). */
const AO_MIN_WIDTH_PX = 640

/**
 * The mist around the plot (ADR-0048) on every tier and at every width, and ambient occlusion on
 * wide canvases at the resolved profile's resolution (none on Low). The mist stays when Auto drops
 * to Low on slow frames: it hides the edge of the terrain block, and switching it off a few
 * seconds in looked like a fault. Only a software renderer (no GPU) skips the composer, where the
 * camera-distance fog alone softens the far context.
 */
function ScenePolish({ profile, software, busy, mist }: { profile: RenderProfile; software: boolean; busy: boolean; mist: MistFrame }) {
  const wide = useThree((state) => state.size.width >= AO_MIN_WIDTH_PX)
  // One object per mist frame: a new one each render rebuilt the whole composer (and recompiled
  // its shaders) on every re-render of the viewport, such as a layer toggle.
  const mistSetup = useMemo(() => ({ frame: mist, color: VIEWPORT_BACKGROUND }), [mist])
  if (software) return null
  const ao = wide ? RENDER_PROFILES[profile].ambientOcclusion : false
  // If the composer cannot start, drop the polish and keep R3F's own render loop.
  return (
    <SceneErrorBoundary fallback={null}>
      <Suspense fallback={null}>
        <SceneComposer ao={ao} busy={busy} mist={mistSetup} />
      </Suspense>
    </SceneErrorBoundary>
  )
}

/** Calls `onSlow` each time a 3 s window averages over the 33 ms budget (ADR-0018). */
function FrameBudgetWatch({ onSlow }: { onSlow: () => void }) {
  const [sample] = useState(createFrameBudget)
  useFrame((_, delta) => {
    if (sample(delta)) onSlow()
  })
  return null
}

const UP = new Vector3(0, 1, 0)

function WindDemoCamera({ orbit, controlsRef }: { orbit: RefObject<number> | null; controlsRef: RefObject<OrbitControlsHandle | null> }) {
  const { camera } = useThree()
  const saved = useRef<{ position: Vector3; target: Vector3 } | null>(null)
  const playing = orbit !== null
  useLayoutEffect(() => {
    const controls = controlsRef.current
    if (!playing || !controls) return
    const previous = { position: camera.position.clone(), target: controls.target.clone() }
    saved.current = previous
    return () => {
      camera.position.copy(previous.position)
      controls.target.copy(previous.target)
      controls.update()
      saved.current = null
    }
  }, [playing, camera, controlsRef])
  useFrame(() => {
    const controls = controlsRef.current
    const previous = saved.current
    if (orbit === null || !previous || !controls) return
    camera.position.copy(previous.position).sub(previous.target)
      .applyAxisAngle(UP, orbit.current * Math.PI / 180).add(previous.target)
    controls.target.copy(previous.target)
    controls.update()
  })
  return null
}

export function ViewportCanvas({
  sitePackage,
  sun,
  layers,
  presetId,
  cameraNonce,
  editor,
  dispatch,
  editable,
  annotations,
  renderPreference,
  climate = null,
  noise = null,
  roofSolar = null,
  facade = null,
  sunHours = null,
  windFlow = null,
  windStreamlines = false,
  windWorst = null,
  windSettings = DEFAULT_WIND,
  windBuildings = [],
  windBaseline = null,
  demoOrbit = null,
  onStopDemo,
  windCircle = null,
  windHeights = [],
  onWindHeightChange,
  onPickPoint,
  grid = true,
  exportRequest = null,
  exportCredits,
  selectedParcel = null,
  slope = null,
  runoff = null,
  section,
  onPickParcel,
  onExport,
  imageryLook = DEFAULT_IMAGERY_LOOK,
  onImageryStatus,
}: ViewportProps) {
  const [reducedMotion, setReducedMotion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReducedMotion(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const controlsRef = useRef<OrbitControlsHandle>(null)
  const [webgl] = useState(detectWebGL)
  const [rendererName, setRendererName] = useState<string | null>(null)
  // Auto drops one tier per slow window and stays dropped for the session; explicit tiers never drop.
  const [slow, setSlow] = useState({ preference: renderPreference, steps: 0 })
  const steps = renderPreference === 'auto' && slow.preference === 'auto' ? slow.steps : 0
  const profile = downgrade(resolveProfile(renderPreference, rendererName ?? ''), steps)
  const onSlow = useCallback(() => setSlow((current) => ({ preference: 'auto', steps: current.preference === 'auto' ? current.steps + 1 : 1 })), [])
  const { manifest, buildings } = sitePackage
  // Water is a surface of its own (ADR-0025): the ground inside a mapped water body is cut down
  // to the water surface, and the water is then drawn flat on top of it.
  const waterSurfaces = useMemo(
    () => computeWaterSurfaces(sitePackage.terrain, sitePackage.landcover),
    [sitePackage],
  )
  const terrain = useMemo(
    () => carveTerrainForWater(sitePackage.terrain, waterSurfaces),
    [sitePackage, waterSurfaces],
  )
  const origin = useMemo(() => ({ latitude: manifest.crs.originLatitude, longitude: manifest.crs.originLongitude }), [manifest.crs])
  const imagery = useImagery(sitePackage.terrain, origin, sitePackage.studyArea.polygon, layers.terrain && layers.ground)
  useEffect(() => onImageryStatus?.(imagery.status), [imagery.status, onImageryStatus])
  // Exports leave the imagery out (ADR-0046 §6, ADR-0049): the ground falls back to the land-cover tint.
  const drape = imagery.status === 'ready' && exportRequest === null ? imagery.drape : undefined
  // Analysis captions sit above the imagery logo and credits, which nothing may cover (ADR-0046 §6).
  const captionStack = `pointer-events-none absolute inset-x-3 ${layers.terrain && layers.ground && imagery.status === 'ready' ? 'bottom-24' : 'bottom-14'} z-20 flex flex-col items-end gap-2`
  const initialPreset = manifest.cameraPresets.isometric
  // Fog, orbit limit and far plane were tuned for the curated sites (farthest preset ≈ 870 m).
  // Large imports put presets farther out: scale up so they stay reachable and out of the fog.
  const viewScale = Math.max(1, ...Object.values(manifest.cameraPresets).map((p) =>
    Math.hypot(p.position[0] - p.target[0], p.position[1] - p.target[1], p.position[2] - p.target[2]) / 870))
  const initialPosition = enuToThreeXyz(initialPreset.position)
  const initialTarget = enuToThreeXyz(initialPreset.target)
  const heightAt = useCallback((east: number, north: number) => sampleTerrainHeight(terrain, east, north), [terrain])
  const mist = useMemo(() => plotMistFrame(sitePackage.studyArea.polygon, sitePackage.terrain), [sitePackage])
  // The wind map, circle and particles follow the terrain at the chosen slice height (ADR-0028).
  // While the lift handle is dragged the disc follows the pointer; the map shows the nearest slice.
  const [liftDrag, setLiftDrag] = useState<number | null>(null)
  const windLift = windDrawLift(liftDrag ?? windSettings.heightM)
  const liftable = !!windCircle && !!climate && !windWorst && windSettings.display !== 'worst' && !!onWindHeightChange && windHeights.length >= 2
  const fadedContext = useMemo(
    () => (windCircle && climate && !windWorst ? fadedBuildings(buildings.buildings, windCircle, windSettings.heightM) : undefined),
    [windCircle, climate, windWorst, buildings.buildings, windSettings.heightM],
  )
  const windHeightAt = useMemo(() => windLift === 0 ? heightAt : (east: number, north: number) => heightAt(east, north) + windLift, [heightAt, windLift])
  const windShown = useMemo(() => ({ ...windSettings, display: displayAt(windSettings) }), [windSettings])
  const windField = useMemo(() => windFlow ? flowAtHeight(windFlow, windSettings.heightM) : null, [windFlow, windSettings.heightM])
  const drawing = editable && editor.tool === 'draw'
  // Committed edits only: `editor` changes identity on every pointer move, and each rebuild of the
  // point-cloud trees costs ~20 ms and a multi-MB upload. Trees re-cull once a gesture is released.
  const committedDocument = editor.history.document
  const treeExclude = useMemo(() => visibleTierFootprints(committedDocument), [committedDocument])

  const onGroundClick = (point: Vec2, elevation: number) => {
    if (onPickPoint) return onPickPoint(point)
    // While drawing, a click places a corner; otherwise it also selects the parcel under it.
    if (onPickParcel && !drawing) onPickParcel(point)
    if (!editable) return
    if (drawing) dispatch({ type: 'pointerDown', point, elevation })
    else dispatch({ type: 'select', selection: EMPTY_SELECTION })
  }

  return (
    <div
      className="relative h-full w-full bg-viewport"
      role="region"
      aria-label={`3D site viewport for ${manifest.title}. Drag to orbit, middle-drag to pan, scroll to zoom.`}
    >
      {windCircle && (
        // The wind claim stays visible with the wind layer even when the inspector group is closed (PRD R8).
        <div className={captionStack}>
          {windShown.display === 'ratio' && <WindRampBar />}
          <p className="rounded-chip bg-surface/90 px-2 py-1 text-caption text-ink-secondary">{windCaption(windSettings.heightM, !!windFlow && !windField)}</p>
        </div>
      )}
      {runoff && (
        // The screening's claim stays on the map with its layer.
        <div className={captionStack}>
          <p className="rounded-chip bg-surface/90 px-2 py-1 text-caption text-ink-secondary">{runoff.caption}</p>
        </div>
      )}
      {noise && (
        // The source, year and limitation stay on the map with the bands (feasibility 09 §2a).
        <div className={captionStack}>
          <p className="rounded-chip bg-surface/90 px-2 py-1 text-caption text-ink-secondary">{noise.caption}</p>
        </div>
      )}
      {sunHours && (
        // The claim stays on the map with the layer, as the wind caption does.
        <div className={captionStack}>
          {sunHours.result && <SunHoursRampBar possibleHours={sunHours.result.possibleHours} />}
          <p className="rounded-chip bg-surface/90 px-2 py-1 text-caption text-ink-secondary">{sunHours.computing ? 'Computing hours of direct sun…' : sunHoursDisclaimer(hasMeasuredHeights(manifest))}</p>
        </div>
      )}
      {layers.terrain && layers.ground && <ImageryCredits imagery={imagery} />}
      {webgl === 'none' ? (
        <SceneUnavailable reason="unsupported" />
      ) : (
        <SceneErrorBoundary>
          <Canvas
            key={manifest.id}
            onPointerDownCapture={onStopDemo}
            // PCF + shadow-radius: three r186 removed PCFSoftShadowMap.
            shadows={RENDER_PROFILES[profile].shadows ? 'percentage' : false}
            onCreated={({ gl }) => setRendererName(webglRendererName(gl))}
            dpr={[1, 1.75]}
            // Neutral tone mapping keeps white-model albedo white; ACES greys it down.
            gl={{ antialias: true, powerPreference: 'high-performance', toneMapping: NeutralToneMapping, stencil: true }}
            camera={{
              position: initialPosition,
              fov: initialPreset.fov ?? 32,
              near: 0.5,
              far: 2600 * viewScale,
            }}
          >
            <color attach="background" args={[VIEWPORT_BACKGROUND]} />
            <fog attach="fog" args={[VIEWPORT_BACKGROUND, 600 * viewScale, 1400 * viewScale]} />
            <SiteLights sitePackage={sitePackage} sun={sun} profile={profile} />
            {grid && <FloorGrid terrain={terrain} viewScale={viewScale} />}

            {/* Hidden, not unmounted, when the Terrain layer is off: it is the ground the draw tool,
                deselect and Move circle click on (three's raycaster ignores visibility). */}
            <group visible={layers.terrain}>
              <TerrainMesh
                terrain={terrain}
                landcover={sitePackage.landcover}
                showGrid={presetId === 'top' || drawing}
                showGround={layers.ground}
                drape={drape}
                look={imageryLook}
                onGroundClick={onGroundClick}
                onGroundMove={
                  drawing && editor.interaction.kind === 'drawing'
                    ? (point) => dispatch({ type: 'pointerMove', point })
                    : undefined
                }
              />
            </group>
            {/* The imagery shows the water itself. */}
            {layers.terrain && layers.ground && !drape && <Water surfaces={waterSurfaces} />}
            {layers.context && <ContextBuildings buildings={buildings.buildings} faded={fadedContext} />}
            {/* The streets keep the ground the package was built on, so they bridge the cut the
                water makes in the ground beneath them (ADR-0025). */}
            {layers.streets && layers.terrain && (
              <Streets roads={sitePackage.roads} terrain={sitePackage.terrain} />
            )}
            {layers.parcels && layers.terrain && sitePackage.parcels.length > 0 && <ParcelLines parcels={sitePackage.parcels} selected={selectedParcel} heightAt={heightAt} />}
            {section && section.length > 0 && layers.terrain && <SectionLine points={section} heightAt={heightAt} />}
            {/* Analysis layers, also exported alone as the transparent overlay pass (ADR-0019). */}
            <group name={ANALYSIS_OVERLAY_NAME}>
            {runoff?.result && layers.terrain && <RunoffOverlay runoff={runoff.result} terrain={sitePackage.terrain} />}
            {slope && layers.terrain && <SlopeOverlay raster={slope.raster} degrees={slope.degrees} terrain={sitePackage.terrain} />}
            {noise && layers.terrain && <NoiseBands polygons={noise.polygons} metric={noise.metric} terrain={sitePackage.terrain} />}
            {climate && (windCircle
              ? <WindHeatmap overlay={climate} heightAt={windHeightAt} circle={windCircle} />
              : <ClimateLayer overlay={climate} heightAt={heightAt} buildings={windBuildings} />)}
            {roofSolar && <RoofSolar buildings={windBuildings} values={roofSolar} heightAt={heightAt} />}
            {facade && <FacadeSun overlay={facade} heightAt={heightAt} />}
            {sunHours?.result && <SunHoursLayer sun={sunHours.result} buildings={sunHours.buildings} circle={sunHours.circle} heightAt={heightAt} />}
            {sunHours && <AnalysisCircle centre={sunHours.circle.centre} radius={sunHours.circle.radius} heightAt={heightAt} />}
            {windWorst && <WorstArrows cells={windWorst.cells} worstFrom={windWorst.worstFrom} heightAt={heightAt} />}
            {!windWorst && windFlow?.slices && windCircle && <RoofWind buildings={windBuildings} flow={windFlow} circle={windCircle} heightAt={heightAt} wind={windShown} baseline={windBaseline} />}
            {!windWorst && windFlow && windCircle && (windFlowStyle({ lifted: windLift > 0 || liftDrag !== null, streamlinesOn: windStreamlines, reducedMotion }) === 'streamlines'
              ? windFlow.settled && (windSettings.streamlines3d || windField) && <WindStreamlines flow={windFlow} circle={windCircle} heightAt={heightAt} heightM={windSettings.streamlines3d ? null : windSettings.heightM} opacity={windSettings.streamlineOpacity} buildings={windBuildings} />
              : windField && <WindParticles flow={windField} circle={windCircle} heightAt={heightAt} lift={windLift} wind={windShown} />)}
            {windCircle && <AnalysisCircle centre={windCircle.centre} radius={windCircle.radius} heightAt={windHeightAt} tick={!(liftable && onWindHeightChange)} />}
            {windCircle && liftable && onWindHeightChange && (
              <WindLiftHandle centre={windCircle.centre} heightAt={heightAt} heights={windHeights}
                heightM={windSettings.heightM} dragM={liftDrag} onDrag={setLiftDrag} onChange={onWindHeightChange} controlsRef={controlsRef} />
            )}
            </group>

            <group name="live-scenario">
            {layers.trees && (
              <PointVegetation sitePackage={sitePackage} exclude={treeExclude} look={drape ? imageryLook : DEFAULT_IMAGERY_LOOK} />
            )}
            <MassLayer
              editor={editor}
              dispatch={dispatch}
              editable={editable}
              controlsRef={controlsRef}
              heightAt={heightAt}
              annotations={annotations}
            />

            </group>
            <CameraRig
              presetId={presetId}
              nonce={cameraNonce}
              presets={manifest.cameraPresets}
              controlsRef={controlsRef}
            />
            {onExport && <PassExporter request={exportRequest} controls={controlsRef} onDone={onExport} credits={exportCredits} />}
            <WindDemoCamera orbit={demoOrbit} controlsRef={controlsRef} />
            <HudProbe controlsRef={controlsRef} />
            {/* Wait for renderer detection so Auto never starts AO on software GL. */}
            {rendererName !== null && <ScenePolish profile={profile} software={isSoftwareRenderer(rendererName)} busy={cameraLocked(editor)} mist={mist} />}
            {rendererName !== null && renderPreference === 'auto' && profile !== 'low' && <FrameBudgetWatch key={profile} onSlow={onSlow} />}

            <OrbitControls
              ref={controlsRef}
              makeDefault
              enabled={!cameraLocked(editor)}
              enableDamping={demoOrbit === null}
              dampingFactor={0.075}
              minDistance={20}
              maxDistance={1100 * viewScale}
              minPolarAngle={0.02}
              maxPolarAngle={Math.PI / 2 - 0.015}
              target={initialTarget}
            />
          </Canvas>
        </SceneErrorBoundary>
      )}
      <CameraHud layers={layers} />
    </div>
  )
}
