// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { BuildingDraft } from './buildings'
import type { ImportFrame } from './frame'
import type { OsmData } from './osm'
import { unproject } from './projection'
import { GABLED_ROOF_SHAPES, applyTagRoofs, parseTaggedRoofs, roofForDraft, type RoofTags } from './roofTags'

const frame: ImportFrame = { latitude: 55.6959, longitude: 12.545, sizeMetres: 400, id: 'import-copenhagen', title: 'Copenhagen (Nørrebro)' }
const RECT: [number, number][] = [[10, 10], [30, 10], [30, 18], [10, 18]]

function buildingData(id: string, tags: Record<string, string>, corners = RECT): OsmData {
  const points = corners.map(([x, y]) => unproject(x, y, frame.latitude, frame.longitude))
  const nodes = points.map(([lat, lon], index) => ({ id: `${id}-n${index}`, lon, lat, tags: {} }))
  const refs = [...nodes.map((node) => node.id), nodes[0]!.id]
  return { nodes, ways: [{ id, refs, tags }], relations: [] }
}

describe('parseTaggedRoofs', () => {
  it('reads a sloped building way and its pitch', () => {
    const tagged = parseTaggedRoofs(buildingData('1', { building: 'yes', 'roof:shape': 'gabled', 'roof:angle': '40' }), frame)
    expect(tagged).toHaveLength(1)
    expect(tagged[0]!.id).toBe('way/1')
    expect(tagged[0]!.tags.pitchDeg).toBe(40)
    expect(tagged[0]!.ring.length).toBe(4)
    expect(tagged[0]!.area).toBeGreaterThan(150)
  })

  it('ignores flat, single-pitch and other unmappable shapes', () => {
    for (const shape of ['flat', 'skillion', 'dome', 'onion', 'butterfly', 'sawtooth']) {
      expect(GABLED_ROOF_SHAPES.has(shape)).toBe(false)
      expect(parseTaggedRoofs(buildingData('9', { building: 'yes', 'roof:shape': shape }), frame)).toEqual([])
    }
  })

  it('reads a multipolygon relation roof from its outer way', () => {
    const way = buildingData('10', {})
    const relation: OsmData = {
      nodes: way.nodes,
      ways: way.ways,
      relations: [{
        id: '200',
        members: [{ type: 'way', ref: '10', role: 'outer' }],
        tags: { type: 'multipolygon', building: 'yes', 'roof:shape': 'hipped', 'roof:angle': '35' },
      }],
    }
    const tagged = parseTaggedRoofs(relation, frame)
    expect(tagged).toHaveLength(1)
    expect(tagged[0]!.id).toBe('relation/200')
    expect(tagged[0]!.tags.orientation).toBeNull()
  })
})

describe('roofForDraft', () => {
  const rect: [number, number][] = [[0, 0], [20, 0], [20, 8], [0, 8]]
  const defaultTags: RoofTags = { pitchDeg: null, directionDeg: null, orientation: null }

  it('builds a gable with the default pitch along the dominant axis', () => {
    const result = roofForDraft(rect, 12, defaultTags)!
    expect(result.roof.shape).toBe('gabled')
    expect(result.roof.ridgeHeight).toBe(12)
    expect(result.roof.pitchDeg).toBe(30)
    // A horizontal rectangle gets an east-west ridge.
    expect(Math.abs(result.roof.ridge[0][1]! - result.roof.ridge[1][1]!)).toBeLessThan(0.01)
    // The mean roof height sits between the eave and the ridge.
    expect(result.height).toBeGreaterThan(9)
    expect(result.height).toBeLessThan(12)
  })

  it('honours a ridge bearing even when it crosses the building', () => {
    const result = roofForDraft(rect, 12, { ...defaultTags, directionDeg: 0 })!
    // Bearing 0 is north, so the ridge runs north-south across the narrower span.
    expect(Math.abs(result.roof.ridge[0][0]! - result.roof.ridge[1][0]!)).toBeLessThan(0.01)
    expect(Math.abs(result.roof.ridge[0][1]! - result.roof.ridge[1][1]!)).toBeGreaterThan(7)
  })

  it('caps the pitch so the eaves never drop below the minimum', () => {
    const result = roofForDraft(rect, 4, { ...defaultTags, pitchDeg: 60 })!
    expect(result.roof.pitchDeg).toBeLessThan(60)
    expect(result.height).toBeLessThan(result.roof.ridgeHeight)
  })

  it('draws flat when even a shallow roof would not fit', () => {
    expect(roofForDraft(rect, 2.5, defaultTags)).toBeUndefined()
  })
})

describe('applyTagRoofs', () => {
  it('matches a draft to its overlapping building outline', () => {
    const data = buildingData('1', { building: 'yes', 'roof:shape': 'gabled' })
    const draft: BuildingDraft = { id: '1-0', sourceId: '1', footprint: [[10, 10], [30, 10], [30, 18], [10, 18]], height: 12, minHeight: 0 }
    const result = applyTagRoofs([draft], data, frame)
    expect(result[0]?.roof.shape).toBe('gabled')
  })

  it('leaves an unmatched footprint flat', () => {
    const data = buildingData('1', { building: 'yes', 'roof:shape': 'gabled' })
    const near: BuildingDraft = { id: '1-0', sourceId: '1', footprint: [[10, 10], [30, 10], [30, 18], [10, 18]], height: 12, minHeight: 0 }
    const far: BuildingDraft = { id: '2-0', sourceId: '2', footprint: [[100, 100], [120, 100], [120, 108], [100, 108]], height: 12, minHeight: 0 }
    const result = applyTagRoofs([near, far], data, frame)
    expect(result[0]?.roof).toBeDefined()
    expect(result[1]).toBeUndefined()
  })
})