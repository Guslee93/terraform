import type { Vec2 } from '../../lib/coordinates'
import { pointInPolygon, ringCentroid } from '../../lib/polygon'
import { ROOF_MAX_PITCH_DEG, ROOF_MIN_EAVE_M, ROOF_MIN_PITCH_DEG, roofEaveMin, roofHeightAt, type Roof } from '../sites/roof'
import type { BuildingDraft } from './buildings'
import { frameBounds, type ImportFrame } from './frame'
import { clipRing, ringArea, toLocal, type Ring } from './geometry'
import { wayPoints, type OsmData, type OsmWay } from './osm'
import { roofSamplePoints } from './roofFit'
import { stitchRings } from './water'

/**
 * Sloped roofs from OpenStreetMap `roof:shape` tags (ADR-0032).
 *
 * The OpenMapTiles building layer carries only `render_height`/`render_min_height`, so the import
 * path could never draw a sloped roof where no surface model is available (that is, outside
 * Norway). The OSM bbox we already fetch once per frame for water and trees also contains every
 * building way and multipolygon relation with its roof tags. This module reads those tags and
 * turns a sloped roof into the same simple gable the measured-lidar path (ADR-0022) produces, so
 * Copenhagen, Malmö and friends get pitched roofs where the map says they are pitched.
 */

/** `roof:shape` values that map to a sloped gable approximation. `skillion`, `dome`, `onion`,
 *  `round`, `butterfly`, `sawtooth` and `complex` are left flat: a centred ridge would misstate them. */
export const GABLED_ROOF_SHAPES: ReadonlySet<string> = new Set([
  'gabled',
  'gable',
  'hipped',
  'pyramidal',
  'half-hipped',
  'gambrel',
  'mansard',
])

export type RoofTags = {
  /** `roof:angle`, degrees from horizontal, or null to fall back to a default. */
  readonly pitchDeg: number | null
  /** `roof:ridge:direction` / `roof:direction` bearing of the ridge, or null. */
  readonly directionDeg: number | null
  /** `roof:orientation` = along/across the building's dominant axis, or null. */
  readonly orientation: 'along' | 'across' | null
}

/** A roof-tagged building outline in local ENU metres, plus its tags. */
export type TaggedRoof = {
  readonly id: string
  readonly ring: Ring
  readonly centroid: Vec2
  readonly area: number
  readonly tags: RoofTags
}

const round = (value: number, decimals: number) => Number(value.toFixed(decimals))

function finiteNumber(raw: string | undefined): number | null {
  if (raw === undefined) return null
  const value = Number(raw.replace(',', '.'))
  return Number.isFinite(value) ? value : null
}

function bearingOf(tags: Record<string, string>): number | null {
  // `roof:ridge:direction` names the ridge itself; `roof:direction` is the older, looser tag.
  const value = finiteNumber(tags['roof:ridge:direction'] ?? tags['roof:direction'])
  return value !== null && value >= 0 && value <= 360 ? value : null
}

function pitchOf(tags: Record<string, string>): number | null {
  const value = finiteNumber(tags['roof:angle'])
  return value !== null && value > 0 && value < 90 ? value : null
}

function roofTagsOf(tags: Record<string, string>): RoofTags {
  const orientation =
    tags['roof:orientation'] === 'along' || tags['roof:orientation'] === 'across' ? tags['roof:orientation'] : null
  return { pitchDeg: pitchOf(tags), directionDeg: bearingOf(tags), orientation }
}

/** The building ways and multipolygon relations of a frame that carry a sloped roof shape. */
export function parseTaggedRoofs(data: OsmData, frame: ImportFrame): TaggedRoof[] {
  const wayById = new Map<string, OsmWay>(data.ways.map((way) => [way.id, way]))
  const extent = frameBounds(frame).enu
  const result: TaggedRoof[] = []
  const push = (id: string, ring: Ring, tags: Record<string, string>) => {
    const clipped = clipRing(toLocal(ring, frame), extent)
    if (clipped.length < 4) return
    const area = ringArea(clipped)
    if (area < 4) return
    result.push({ id, ring: clipped, centroid: ringCentroid(clipped), area, tags: roofTagsOf(tags) })
  }

  for (const way of data.ways) {
    if (!way.tags.building || !GABLED_ROOF_SHAPES.has(way.tags['roof:shape'] ?? '')) continue
    if (way.refs.length < 4 || way.refs[0] !== way.refs[way.refs.length - 1]) continue
    const points = wayPoints(data, way)
    if (points.length < 4) continue
    push(`way/${way.id}`, points, way.tags)
  }

  for (const relation of data.relations) {
    if (relation.tags.type !== 'multipolygon' || !relation.tags.building || !GABLED_ROOF_SHAPES.has(relation.tags['roof:shape'] ?? '')) continue
    const outerWays = relation.members
      .filter((member) => member.type === 'way' && (member.role === 'outer' || member.role === ''))
      .map((member) => wayById.get(member.ref))
      .filter((way): way is OsmWay => way !== undefined)
      .map((way) => wayPoints(data, way))
      .filter((points) => points.length >= 2)
    for (const ring of stitchRings(outerWays)) push(`relation/${relation.id}`, ring, relation.tags)
  }

  return result
}

/** The unit direction of the roof ridge in local east/north metres. */
function ridgeDirection(tags: RoofTags, footprint: readonly Vec2[]): Vec2 {
  if (tags.directionDeg !== null) {
    const radians = (tags.directionDeg * Math.PI) / 180
    return [Math.sin(radians), Math.cos(radians)]
  }
  const long = dominantAxis(footprint)
  return tags.orientation === 'across' ? [-long[1], long[0]] : [long[0], long[1]]
}

/** The min-area-rectangle's longer axis, as a unit vector (the usual ridge direction). */
function dominantAxis(footprint: readonly Vec2[]): Vec2 {
  let best: { area: number; along: Vec2 } = { area: Infinity, along: [1, 0] }
  footprint.forEach((a, index) => {
    const b = footprint[(index + 1) % footprint.length]
    if (!a || !b) return
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (length < 1e-6) return
    const ux = (b[0] - a[0]) / length
    const uy = (b[1] - a[1]) / length
    const u = footprint.map(([x, y]) => x * ux + y * uy)
    const v = footprint.map(([x, y]) => -x * uy + y * ux)
    const area = (Math.max(...u) - Math.min(...u)) * (Math.max(...v) - Math.min(...v))
    if (area < best.area) best = { area, along: [ux, uy] }
  })
  return best.along
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
const EAVE_CLAMP_M = ROOF_MIN_EAVE_M + 0.05

/**
 * A gable roof over a footprint from the tag values, keeping the building's tile height as the
 * ridge height (so the imported building never grows a storey it did not have). The pitch is
 * capped so the eaves never drop below the minimum accepted eave; a roof that would need a
 * shallower-than-8° pitch is drawn flat instead. Returns the roof and the resulting mean roof
 * height, which is what the flat-block analyses use.
 */
export function roofForDraft(
  footprint: readonly Vec2[],
  height: number,
  tags: RoofTags,
): { roof: Roof; height: number } | undefined {
  if (footprint.length < 3 || height <= 0) return undefined
  const centre = ringCentroid(footprint)
  const along = ridgeDirection(tags, footprint)
  const across: Vec2 = [-along[1], along[0]]
  let minT = Infinity
  let maxT = -Infinity
  let maxOffset = 0
  for (const [x, y] of footprint) {
    const t = (x - centre[0]) * along[0] + (y - centre[1]) * along[1]
    const s = (x - centre[0]) * across[0] + (y - centre[1]) * across[1]
    minT = Math.min(minT, t)
    maxT = Math.max(maxT, t)
    maxOffset = Math.max(maxOffset, Math.abs(s))
  }
  if (maxOffset <= 0) return undefined

  let pitchDeg = clamp(tags.pitchDeg ?? 30, ROOF_MIN_PITCH_DEG, ROOF_MAX_PITCH_DEG)
  const maxPitchDeg = (Math.atan((height - EAVE_CLAMP_M) / maxOffset) * 180) / Math.PI
  pitchDeg = Math.min(pitchDeg, maxPitchDeg)
  if (pitchDeg < ROOF_MIN_PITCH_DEG || pitchDeg > ROOF_MAX_PITCH_DEG) return undefined

  const ridge: [Vec2, Vec2] = [
    [round(centre[0] + along[0] * minT, 2), round(centre[1] + along[1] * minT, 2)],
    [round(centre[0] + along[0] * maxT, 2), round(centre[1] + along[1] * maxT, 2)],
  ]
  if (Math.hypot(ridge[1][0] - ridge[0][0], ridge[1][1] - ridge[0][1]) < 0.5) return undefined
  const roof: Roof = { shape: 'gabled', ridge, ridgeHeight: round(height, 2), pitchDeg: round(pitchDeg, 1) }
  if (roofEaveMin(footprint, roof) < ROOF_MIN_EAVE_M - 0.01) return undefined

  const samples = roofSamplePoints(footprint)
  const mean = samples.length
    ? samples.reduce((sum, [x, y]) => sum + roofHeightAt(roof, x, y), 0) / samples.length
    : height
  return { roof, height: round(mean, 1) }
}

function boundsOf(ring: readonly Vec2[]): [number, number, number, number] {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [x, y] of ring) {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  return [minX, minY, maxX, maxY]
}

const areaRatio = (a: number, b: number) => Math.log(Math.max(a, b) / Math.min(a, b))

/**
 * Matches each tile footprint to its roof-tagged OSM outline (their centres both fall inside one
 * another because the tile ring is a simplified version of the same building) and returns the
 * gable per draft, or `undefined` where the data has no sloped roof.
 */
export function applyTagRoofs(
  drafts: readonly BuildingDraft[],
  data: OsmData,
  frame: ImportFrame,
): Array<{ roof: Roof; height: number } | undefined> {
  const tagged = parseTaggedRoofs(data, frame)
  if (!tagged.length) return drafts.map(() => undefined)
  return drafts.map((draft) => {
    if (draft.footprint.length < 3) return undefined
    const draftCentre = ringCentroid(draft.footprint)
    const draftArea = ringArea(draft.footprint)
    const candidates: TaggedRoof[] = []
    for (const item of tagged) {
      const [minX, minY, maxX, maxY] = boundsOf(item.ring)
      if (draftCentre[0] < minX || draftCentre[0] > maxX || draftCentre[1] < minY || draftCentre[1] > maxY) continue
      candidates.push(item)
    }
    if (!candidates.length) return undefined
    const mutual = candidates.filter(
      (item) => pointInPolygon(item.centroid, draft.footprint) && pointInPolygon(draftCentre, item.ring),
    )
    const pool = mutual.length ? mutual : candidates.filter((item) => pointInPolygon(draftCentre, item.ring))
    if (!pool.length) return undefined
    const best = pool.reduce((a, b) => (areaRatio(a.area, draftArea) <= areaRatio(b.area, draftArea) ? a : b))
    // A courtyard block merged by the tiles is many OSM ways; its area dwarfs any one part.
    if (Math.max(best.area, draftArea) / Math.min(best.area, draftArea) > 5) return undefined
    return roofForDraft(draft.footprint, draft.height, best.tags)
  })
}