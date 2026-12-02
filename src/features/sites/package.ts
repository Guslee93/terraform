import { parseOfficialNoise, type OfficialNoise } from '../analysis/officialNoise'
import { parseParcels, type Parcel } from '../analysis/parcels'
import { parseHazards, type Hazards } from '../analysis/hazards'
import { parseSnowClimate, type SnowClimate } from '../analysis/snowClimate'
import { mergeHeights, parseHeights } from './heights'
import { parseRoof, type Roof } from './roof'
import {
  SitePackageError,
  parseSiteManifest,
  type SiteManifest,
  type Vec2Tuple,
} from './manifest'
import { isSimpleRing } from '../../lib/polygon'

export type TerrainData = {
  schemaVersion: 1
  siteId: string
  cols: number
  rows: number
  minX: number
  maxX: number
  minY: number
  maxY: number
  originElevation: number
  heights: number[][]
  source: string
}

export type BuildingKind =
  | 'apartments'
  | 'house'
  | 'commercial'
  | 'church'
  | 'industrial'
  | 'civic'
  | 'garage'
  | 'other'

export type ContextBuilding = {
  id: string
  kind: BuildingKind
  height: number
  baseElevation: number
  area: number
  withinStudyArea: boolean
  footprint: Vec2Tuple[]
  /** Measured gable (ADR-0022). Absent = flat extrusion at `height`. */
  roof?: Roof
  /** Where `height` comes from, once a heights asset has been merged (ADR-0033). */
  heightSource?: 'measured' | 'estimated'
}

export type BuildingsData = {
  schemaVersion: 1
  siteId: string
  buildings: ContextBuilding[]
}

export type StudyAreaData = {
  schemaVersion: 1
  siteId: string
  label: string
  polygon: Vec2Tuple[]
}

export type Road = {
  id: string
  highway: string
  /** Illustrative width (m) by highway class, not a measured carriageway. */
  width: number
  centreline: Vec2Tuple[]
}

export type RoadsData = {
  schemaVersion: 1
  siteId: string
  roads: Road[]
}

/**
 * A tree position, with its measured height above ground and crown radius (m) when it was found
 * in laser data (ADR-0047); OpenStreetMap and illustrative trees carry a position only.
 */
export type TreeTuple = Vec2Tuple | readonly [east: number, north: number, height: number, crown: number]

export type TreesData = {
  schemaVersion: 1
  siteId: string
  trees: TreeTuple[]
}

/**
 * Ground tint kinds. `plaza` is a paved pedestrian area and `nature` a protected area; both
 * are drawn as illustrative ground tints rather than as built or surveyed surfaces.
 */
/**
 * Ground-cover kinds. `park` is mown and planted green space, `wood` is tree canopy, `scrub`
 * is low brush, `wetland` is wet ground, `field` is cultivated land, `pitch` is a sports
 * surface, `cemetery` is grave ground, `bare` is rock or sand, `plaza` is paved, `nature` is
 * a protected area and `water` is water.
 */
export const LAND_COVER_KINDS = [
  'water', 'park', 'grass', 'wood', 'scrub', 'wetland', 'field', 'pitch', 'cemetery', 'bare', 'plaza', 'nature',
] as const
export type LandCoverKind = (typeof LAND_COVER_KINDS)[number]

export type LandCoverArea = {
  id: string
  kind: LandCoverKind
  ring: Vec2Tuple[]
}

export type LandCoverData = {
  schemaVersion: 1
  siteId: string
  areas: LandCoverArea[]
}

export type SitePackage = {
  manifest: SiteManifest
  terrain: TerrainData
  buildings: BuildingsData
  studyArea: StudyAreaData
  /** Empty when the package has no roads file. */
  roads: RoadsData['roads']
  /** Empty when the package has no trees file. */
  trees: TreesData['trees']
  /** Empty when the package has no land cover file. */
  landcover: LandCoverArea[]
  /** The official road-noise bands; null when the package has none (no strategic map here, or an older package). */
  noise: OfficialNoise | null
  /** Parcel outlines from the eiendomskart; empty when the package has none (ADR-0035). */
  parcels: Parcel[]
  /** Mapped-hazard facts; null when the package never asked the services (ADR-0036). */
  hazards: Hazards | null
  /** Winter climate context; null when the package has none (ADR-0039). */
  snow: SnowClimate | null
}

const BUILDING_KINDS: readonly BuildingKind[] = [
  'apartments',
  'house',
  'commercial',
  'church',
  'industrial',
  'civic',
  'garage',
  'other',
]

function fail(path: string, message: string): never {
  throw new SitePackageError(message, path)
}

function asRecord(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(path, 'expected an object')
  }
  return value as Record<string, unknown>
}

function asString(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim() === '') fail(path, 'expected a string')
  return value
}

function asNumber(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(path, 'expected a finite number')
  }
  return value
}

function asInteger(value: unknown, path: string): number {
  const number = asNumber(value, path)
  if (!Number.isInteger(number)) fail(path, 'expected an integer')
  return number
}

function asArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail(path, 'expected an array')
  return value
}

function asVec2(value: unknown, path: string): Vec2Tuple {
  const array = asArray(value, path)
  if (array.length !== 2) fail(path, 'expected [east, north]')
  return [asNumber(array[0], `${path}[0]`), asNumber(array[1], `${path}[1]`)]
}

function asTree(value: unknown, path: string): TreeTuple {
  const array = asArray(value, path)
  if (array.length === 2) return asVec2(array, path)
  if (array.length !== 4) fail(path, 'expected [east, north] or [east, north, height, crown]')
  const [east, north] = asVec2(array.slice(0, 2), path)
  const height = asNumber(array[2], `${path}[2]`), crown = asNumber(array[3], `${path}[3]`)
  if (height <= 0 || height > 80 || crown <= 0 || crown > 20) fail(path, 'tree size out of range')
  return [east, north, height, crown]
}

function asClosedRing(value: unknown, path: string): Vec2Tuple[] {
  const polygon = asArray(value, path).map((point, index) => asVec2(point, `${path}[${index}]`))
  if (polygon.length < 4) fail(path, 'expected at least four points')
  const first = polygon[0]
  const last = polygon[polygon.length - 1]
  if (
    !first ||
    !last ||
    Math.abs(first[0] - last[0]) > 0.001 ||
    Math.abs(first[1] - last[1]) > 0.001
  ) {
    fail(path, 'polygon must be closed')
  }
  return polygon
}

function polygonArea(points: readonly Vec2Tuple[]): number {
  const count = points.length
  if (count < 3) return 0
  const first = points[0]
  const last = points[count - 1]
  const closed = first && last && first[0] === last[0] && first[1] === last[1]
  const ringLength = closed ? count - 1 : count
  let area = 0
  for (let index = 0; index < ringLength; index += 1) {
    const current = points[index]
    const next = points[(index + 1) % ringLength]
    if (!current || !next) continue
    area += current[0] * next[1] - next[0] * current[1]
  }
  return Math.abs(area) / 2
}

export function parseTerrain(value: unknown): TerrainData {
  const root = asRecord(value, 'terrain')
  if (root.schemaVersion !== 1) fail('terrain.schemaVersion', 'unsupported schema version')
  const cols = asInteger(root.cols, 'terrain.cols')
  const rows = asInteger(root.rows, 'terrain.rows')
  if (cols < 2 || cols > 129 || rows < 2 || rows > 129) {
    fail('terrain.cols', 'grid must be between 2 and 129 in each direction')
  }
  const minX = asNumber(root.minX, 'terrain.minX')
  const maxX = asNumber(root.maxX, 'terrain.maxX')
  const minY = asNumber(root.minY, 'terrain.minY')
  const maxY = asNumber(root.maxY, 'terrain.maxY')
  if (maxX <= minX || maxY <= minY) fail('terrain.bounds', 'max must exceed min')
  const heightRows = asArray(root.heights, 'terrain.heights')
  if (heightRows.length !== rows) fail('terrain.heights', 'row count does not match rows')
  const heights = heightRows.map((row, rowIndex) => {
    const values = asArray(row, `terrain.heights[${rowIndex}]`)
    if (values.length !== cols) {
      fail(`terrain.heights[${rowIndex}]`, 'column count does not match cols')
    }
    return values.map((height, colIndex) =>
      asNumber(height, `terrain.heights[${rowIndex}][${colIndex}]`),
    )
  })

  return {
    schemaVersion: 1,
    siteId: asString(root.siteId, 'terrain.siteId'),
    cols,
    rows,
    minX,
    maxX,
    minY,
    maxY,
    originElevation: asNumber(root.originElevation, 'terrain.originElevation'),
    heights,
    source: asString(root.source, 'terrain.source'),
  }
}

function asRoof(value: unknown, footprint: readonly Vec2Tuple[], path: string): Roof {
  try {
    return parseRoof(value, footprint, path)
  } catch (error) {
    return fail(path, error instanceof Error ? error.message : 'invalid roof')
  }
}

function parseBuilding(value: unknown, path: string): ContextBuilding {
  const root = asRecord(value, path)
  const kind = asString(root.kind, `${path}.kind`)
  if (!BUILDING_KINDS.includes(kind as BuildingKind)) {
    fail(`${path}.kind`, 'unknown building kind')
  }
  const height = asNumber(root.height, `${path}.height`)
  if (height <= 0 || height > 200) fail(`${path}.height`, 'outside 0–200 m')
  const footprint = asArray(root.footprint, `${path}.footprint`).map((point, index) =>
    asVec2(point, `${path}.footprint[${index}]`),
  )
  if (footprint.length < 3 || footprint.length > 200) {
    fail(`${path}.footprint`, 'expected 3–200 vertices')
  }
  if (polygonArea(footprint) <= 0) fail(`${path}.footprint`, 'must have area')
  if (!isSimpleRing(footprint)) fail(`${path}.footprint`, 'must be a simple ring')
  return {
    ...(root.roof === undefined ? {} : { roof: asRoof(root.roof, footprint, `${path}.roof`) }),
    id: asString(root.id, `${path}.id`),
    kind: kind as BuildingKind,
    height,
    baseElevation: asNumber(root.baseElevation, `${path}.baseElevation`),
    area: Math.max(0, asNumber(root.area, `${path}.area`)),
    withinStudyArea: root.withinStudyArea === true,
    footprint,
  }
}

export function parseBuildings(value: unknown): BuildingsData {
  const root = asRecord(value, 'buildings')
  if (root.schemaVersion !== 1) fail('buildings.schemaVersion', 'unsupported schema version')
  const buildings = asArray(root.buildings, 'buildings.buildings')
  if (buildings.length > 5000) fail('buildings.buildings', 'too many buildings')
  return {
    schemaVersion: 1,
    siteId: asString(root.siteId, 'buildings.siteId'),
    buildings: buildings.map((building, index) =>
      parseBuilding(building, `buildings.buildings[${index}]`),
    ),
  }
}

export function parseStudyArea(value: unknown): StudyAreaData {
  const root = asRecord(value, 'studyArea')
  if (root.schemaVersion !== 1) fail('studyArea.schemaVersion', 'unsupported schema version')
  const polygon = asClosedRing(root.polygon, 'studyArea.polygon')
  if (polygonArea(polygon) <= 0) fail('studyArea.polygon', 'polygon must have area')
  if (!isSimpleRing(polygon.slice(0, -1))) fail('studyArea.polygon', 'must be a simple ring')
  return {
    schemaVersion: 1,
    siteId: asString(root.siteId, 'studyArea.siteId'),
    label: asString(root.label, 'studyArea.label'),
    polygon,
  }
}


export function parseRoads(value: unknown): RoadsData {
  const root = asRecord(value, 'roads')
  if (root.schemaVersion !== 1) fail('roads.schemaVersion', 'unsupported schema version')
  const roads = asArray(root.roads, 'roads.roads')
  if (roads.length > 5000) fail('roads.roads', 'too many roads')
  return {
    schemaVersion: 1,
    siteId: asString(root.siteId, 'roads.siteId'),
    roads: roads.map((item, index) => {
      const path = `roads.roads[${index}]`
      const road = asRecord(item, path)
      const width = asNumber(road.width, `${path}.width`)
      if (width <= 0 || width > 50) fail(`${path}.width`, 'out of range')
      const centreline = asArray(road.centreline, `${path}.centreline`).map((point, pointIndex) =>
        asVec2(point, `${path}.centreline[${pointIndex}]`),
      )
      if (centreline.length < 2) fail(`${path}.centreline`, 'expected at least two points')
      return {
        id: asString(road.id, `${path}.id`),
        highway: asString(road.highway, `${path}.highway`),
        width,
        centreline,
      }
    }),
  }
}

export function parseTrees(value: unknown): TreesData {
  const root = asRecord(value, 'trees')
  if (root.schemaVersion !== 1) fail('trees.schemaVersion', 'unsupported schema version')
  const trees = asArray(root.trees, 'trees.trees')
  if (trees.length > 20000) fail('trees.trees', 'too many trees')
  return {
    schemaVersion: 1,
    siteId: asString(root.siteId, 'trees.siteId'),
    trees: trees.map((point, index) => asTree(point, `trees.trees[${index}]`)),
  }
}

export function parseLandCover(value: unknown): LandCoverData {
  const root = asRecord(value, 'landcover')
  if (root.schemaVersion !== 1) fail('landcover.schemaVersion', 'unsupported schema version')
  const areas = asArray(root.areas, 'landcover.areas')
  if (areas.length > 5000) fail('landcover.areas', 'too many areas')
  return {
    schemaVersion: 1,
    siteId: asString(root.siteId, 'landcover.siteId'),
    areas: areas.map((item, index) => {
      const path = `landcover.areas[${index}]`
      const area = asRecord(item, path)
      const kind = asString(area.kind, `${path}.kind`)
      if (!LAND_COVER_KINDS.includes(kind as LandCoverKind)) {
        fail(`${path}.kind`, 'unknown land cover kind')
      }
      const ring = asArray(area.ring, `${path}.ring`).map((point, pointIndex) =>
        asVec2(point, `${path}.ring[${pointIndex}]`),
      )
      if (ring.length < 3) fail(`${path}.ring`, 'expected at least three points')
      const size = polygonArea(ring)
      if (!Number.isFinite(size) || size <= 0) fail(`${path}.ring`, 'must have finite positive area')
      return { id: asString(area.id, `${path}.id`), kind: kind as LandCoverKind, ring }
    }),
  }
}

function asNoise(value: unknown, siteId: string): OfficialNoise | null {
  if (value === undefined || value === null) return null
  try {
    const { dataYear, polygons } = parseOfficialNoise({ schemaVersion: 1, siteId, ...(value as object) })
    return { dataYear, polygons }
  } catch (error) {
    return fail('noise', error instanceof Error ? error.message : 'invalid noise layer')
  }
}

function asParcels(value: unknown, siteId: string): Parcel[] {
  if (value === undefined || value === null) return []
  try { return parseParcels({ schemaVersion: 1, siteId, parcels: value }).parcels }
  catch (error) { return fail('parcels', error instanceof Error ? error.message : 'invalid parcels') }
}

function asHazards(value: unknown, siteId: string): Hazards | null {
  if (value === undefined || value === null) return null
  try {
    const { retrieved, layers } = parseHazards({ schemaVersion: 1, siteId, ...(value as object) })
    return { retrieved, layers }
  } catch (error) {
    return fail('hazards', error instanceof Error ? error.message : 'invalid hazards')
  }
}

/** Revalidate a materialised package read from browser storage. */
export function parseSitePackage(raw: unknown): SitePackage {
  const root = asRecord(raw, 'package')
  const manifest = parseSiteManifest(root.manifest)
  const terrain = parseTerrain(root.terrain)
  const buildings = parseBuildings(root.buildings)
  const studyArea = parseStudyArea(root.studyArea)
  const envelope = { schemaVersion: 1, siteId: manifest.id }
  const roads = parseRoads({ ...envelope, roads: root.roads }).roads
  const trees = parseTrees({ ...envelope, trees: root.trees }).trees
  const landcover = parseLandCover({ ...envelope, areas: root.landcover }).areas
  for (const asset of [terrain, buildings, studyArea]) {
    if (asset.siteId !== manifest.id) fail('siteId', 'site id does not match the package')
  }
  if (manifest.statistics.terrainSamples !== terrain.cols * terrain.rows ||
      manifest.statistics.buildingCount !== buildings.buildings.length ||
      Math.abs(manifest.statistics.studyAreaM2 - polygonArea(studyArea.polygon)) > 1) {
    fail('manifest.statistics', 'does not match the package geometry')
  }
  return { manifest, terrain, buildings, studyArea, roads, trees, landcover, noise: asNoise(root.noise, manifest.id), parcels: asParcels(root.parcels, manifest.id), hazards: asHazards(root.hazards, manifest.id), snow: null }
}

function assetUrl(siteId: string, relative: string): string {
  if (relative.startsWith('/') || relative.includes('..') || relative.includes('://')) {
    fail('assetPaths', `unsafe asset path: ${relative}`)
  }
  return `/sites/${encodeURIComponent(siteId)}/${relative}`
}

const REQUEST_TIMEOUT_MS = 15_000

async function fetchJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const controller = new AbortController()
  let timedOut = false

  const onCallerAbort = () => controller.abort()
  if (signal) {
    if (signal.aborted) {
      controller.abort()
    } else {
      signal.addEventListener('abort', onCallerAbort, { once: true })
    }
  }

  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, REQUEST_TIMEOUT_MS)

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    })
    if (!response.ok) {
      throw new SitePackageError(`request failed with HTTP ${response.status}`, url)
    }
    // Await the body inside the try so the timeout and caller abort still cover it.
    const body: unknown = await response.json()
    return body
  } catch (error) {
    if (timedOut) {
      throw new SitePackageError(
        `request to ${url} timed out after ${REQUEST_TIMEOUT_MS} ms`,
        url,
      )
    }
    throw error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onCallerAbort)
  }
}

export async function loadSitePackage(siteId: string, signal?: AbortSignal): Promise<SitePackage> {
  const manifest = parseSiteManifest(
    await fetchJson(`/sites/${encodeURIComponent(siteId)}/manifest.json`, signal),
  )
  if (manifest.id !== siteId) fail('manifest.id', 'does not match the requested site')

  const { roads: roadsPath, trees: treesPath, landcover: landcoverPath, heights: heightsPath, noise: noisePath, parcels: parcelsPath, hazards: hazardsPath, snow: snowPath } = manifest.assetPaths
  const [terrainRaw, buildingsRaw, studyAreaRaw, roadsRaw, treesRaw, landcoverRaw, heightsRaw, noiseRaw, parcelsRaw, hazardsRaw, snowRaw] = await Promise.all([
    fetchJson(assetUrl(siteId, manifest.assetPaths.terrain), signal),
    fetchJson(assetUrl(siteId, manifest.assetPaths.buildings), signal),
    fetchJson(assetUrl(siteId, manifest.assetPaths.studyArea), signal),
    roadsPath === undefined ? null : fetchJson(assetUrl(siteId, roadsPath), signal),
    treesPath === undefined ? null : fetchJson(assetUrl(siteId, treesPath), signal),
    landcoverPath === undefined ? null : fetchJson(assetUrl(siteId, landcoverPath), signal),
    heightsPath === undefined ? null : fetchJson(assetUrl(siteId, heightsPath), signal),
    noisePath === undefined ? null : fetchJson(assetUrl(siteId, noisePath), signal),
    parcelsPath === undefined ? null : fetchJson(assetUrl(siteId, parcelsPath), signal),
    hazardsPath === undefined ? null : fetchJson(assetUrl(siteId, hazardsPath), signal),
    snowPath === undefined ? null : fetchJson(assetUrl(siteId, snowPath), signal),
  ])

  const terrain = parseTerrain(terrainRaw)
  const buildings = parseBuildings(buildingsRaw)
  const studyArea = parseStudyArea(studyAreaRaw)
  const roads = roadsRaw === null ? null : parseRoads(roadsRaw)
  const trees = treesRaw === null ? null : parseTrees(treesRaw)
  const landcover = landcoverPath === undefined ? null : parseLandCover(landcoverRaw)
  const heights = heightsPath === undefined ? null : parseHeights(heightsRaw)
  let noise: (OfficialNoise & { siteId: string }) | null = null
  if (noisePath !== undefined) {
    try { noise = parseOfficialNoise(noiseRaw) }
    catch (error) { fail('noise', error instanceof Error ? error.message : 'invalid noise layer') }
  }

  let parcels: { siteId: string; parcels: Parcel[] } | null = null
  if (parcelsPath !== undefined) {
    try { parcels = parseParcels(parcelsRaw) }
    catch (error) { fail('parcels', error instanceof Error ? error.message : 'invalid parcels') }
  }

  let hazards: (Hazards & { siteId: string }) | null = null
  if (hazardsPath !== undefined) {
    try { hazards = parseHazards(hazardsRaw) }
    catch (error) { fail('hazards', error instanceof Error ? error.message : 'invalid hazards') }
  }

  let snow: (SnowClimate & { siteId: string }) | null = null
  if (snowPath !== undefined) {
    try { snow = parseSnowClimate(snowRaw) }
    catch (error) { fail('snow', error instanceof Error ? error.message : 'invalid snow climate') }
  }

  for (const asset of [terrain, buildings, studyArea, roads, trees, landcover, heights, noise, parcels, hazards, snow]) {
    if (asset === null) continue
    if (asset.siteId !== siteId) fail(asset.siteId, 'site id does not match the package')
  }
  if (manifest.statistics.terrainSamples !== terrain.cols * terrain.rows) {
    fail('manifest.statistics.terrainSamples', 'does not match the terrain grid')
  }
  if (manifest.statistics.buildingCount !== buildings.buildings.length) {
    fail('manifest.statistics.buildingCount', 'does not match the building count')
  }
  if (Math.abs(manifest.statistics.studyAreaM2 - polygonArea(studyArea.polygon)) > 1) {
    fail('manifest.statistics.studyAreaM2', 'does not match the study boundary area')
  }

  return {
    manifest,
    terrain,
    // Measured heights replace the storey estimates; the footprint file itself stays as it is.
    buildings: heights ? { ...buildings, buildings: mergeHeights(buildings.buildings, heights) } : buildings,
    studyArea,
    roads: roads?.roads ?? [],
    trees: trees?.trees ?? [],
    landcover: landcover?.areas ?? [],
    noise: noise ? { dataYear: noise.dataYear, polygons: noise.polygons } : null,
    parcels: parcels?.parcels ?? [],
    hazards: hazards ? { retrieved: hazards.retrieved, layers: hazards.layers } : null,
    snow: snow ? (({ siteId: _siteId, ...rest }) => { void _siteId; return rest })(snow) : null,
  }
}
