// @vitest-environment node
import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import grunerlokkaTerrain from './__fixtures__/terrain/grunerlokka.json'
import bjorvikaTerrain from './__fixtures__/terrain/bjorvika.json'
import { importSite, type ImportStep } from './assemble'
import { parseOsmXml, type OsmAreaSource, type OsmData } from './osm'
import { unproject } from './projection'
import { kartverketSurface, type SurfaceSource } from './surface'
import { bjorvika, fixtureTiles, grunerlokka } from './testFixtures'
import { buildTerrainGrid, kartverketProvider, parseKartverketSamples, terrainPoints, type TerrainProvider, type TerrainSample } from './terrain'
import { parseSiteManifest } from '../sites/manifest'
import { parseBuildings, parseLandCover, parseRoads, parseSitePackage, parseStudyArea, parseTerrain, parseTrees } from '../sites/package'
import { isSimpleRing, pointInPolygon } from '../../lib/polygon'
import type { ImportFrame } from './frame'
import { QUICK_PICKS } from './cities'

afterEach(()=>vi.unstubAllGlobals())
function fixtureTerrain(record: typeof bjorvikaTerrain): TerrainProvider {
  return {...kartverketProvider(),async sample(points) {
    expect(points).toEqual(record.points)
    return record.batches.flatMap(batch=>parseKartverketSamples(batch.response,batch.response.punkter.map(p=>[p.x,p.y])))
  }}
}
const emptyTiles = { name:'Empty recorded tiles', attribution:'Synthetic fixture', async fetchTile(){return new ArrayBuffer(0)} }
const provider = (name: string, samples: TerrainSample[]): TerrainProvider => ({name,attribution:'Synthetic fixture',covers:()=>true,async sample(){return samples}})
const measured = (): TerrainSample[] => Array.from({length:169},()=>({height:10,kind:'land'}))
const missing = (): TerrainSample[] => Array.from({length:169},()=>({height:null,kind:'land'}))
const stockholm: ImportFrame = {...grunerlokka,latitude:59.316,longitude:18.071}

it.each([
  {frame:grunerlokka,record:grunerlokkaTerrain,count:202,roads:135,areas:12,kinds:{park:8,grass:2,water:1,pitch:1}},
  {frame:bjorvika,record:bjorvikaTerrain,count:52,roads:162,areas:50,kinds:{park:3,grass:33,water:10,bare:4}},
])('imports $frame.title completely offline with validated assets', async ({frame,record,count,roads:roadCount,areas:areaCount,kinds}) => {
  const network=vi.fn(()=>{throw new Error('Tests must not use the network')});vi.stubGlobal('fetch',network)
  const events: string[]=[]
  const result=await importSite(frame,{tiles:fixtureTiles,terrain:[fixtureTerrain(record)]},{onProgress:(step,state)=>events.push(`${step}:${state}`)})
  const pkg=result.sitePackage
  expect(parseSiteManifest(pkg.manifest).dataStatus).toBe('user-import')
  expect(parseTerrain(pkg.terrain).heights[6]![6]).toBe(0)
  expect(parseBuildings(pkg.buildings).buildings.length).toBeGreaterThanOrEqual(Math.ceil(count*0.95))
  expect(pkg.buildings.buildings.length).toBeLessThanOrEqual(Math.floor(count*1.05))
  expect(parseStudyArea(pkg.studyArea).label).toMatch(/not a cadastral/)
  const wrap=(body: object)=>({schemaVersion:1,siteId:frame.id,...body})
  // Exact counts, so a layer that silently stops loading fails the suite instead of the demo.
  expect(parseRoads(wrap({roads:pkg.roads})).roads.length).toBe(roadCount)
  const areas=parseLandCover(wrap({areas:pkg.landcover})).areas
  expect(areas.length).toBe(areaCount)
  const byKind:Record<string,number>={}
  for(const area of areas) byKind[area.kind]=(byKind[area.kind]??0)+1
  expect(byKind).toEqual(kinds)
  expect(areas.every(area=>isSimpleRing(area.ring))).toBe(true)
  const trees=parseTrees(wrap({trees:pkg.trees})).trees
  expect(trees.length).toBeGreaterThan(0)
  expect(trees.some(t=>pkg.buildings.buildings.some(b=>pointInPolygon(t,b.footprint)))).toBe(false)
  // A tree stands on ground: none may stand where the package paints water (ADR-0024).
  const water=areas.filter(area=>area.kind==='water')
  expect(trees.some(t=>water.some(area=>pointInPolygon(t,area.ring)))).toBe(false)
  expect(result.warnings.find(w=>w.code==='trees-unavailable')?.message).toMatch(/^Trees are illustrative, not mapped positions \(no OpenStreetMap source configured\)/)
  expect(pkg.manifest.statistics).toMatchObject({buildingCount:pkg.buildings.buildings.length,terrainSamples:169,studyAreaM2:78400})
  expect(pkg.manifest.statistics.sourceChecksum).toMatch(/^[a-f0-9]{64}$/)
  expect(pkg.buildings.buildings.every(b=>isSimpleRing(b.footprint))).toBe(true)
  expect(pkg.manifest.constraints.label).toMatch(/Illustrative design constraint/)
  expect(result.warnings.map(w=>w.code)).toEqual(expect.arrayContaining(['heights-estimated','roofs-flat','trees-unavailable']))
  expect(events).toEqual(['tiles:start','tiles:done','buildings:start','buildings:done','water:start','water:done','context:start','context:done','terrain:start','terrain:done','roofs:skipped','assemble:start','assemble:done'])
  expect(Object.keys(result.timings)).toEqual(['tiles','buildings','water','context','terrain','roofs','assemble'])
  expect(Object.values(result.timings).every(n=>Number.isFinite(n)&&n>=0)).toBe(true)
  if(frame===bjorvika) {
    const samples=await fixtureTerrain(record).sample(terrainPoints(frame))
    expect(buildTerrainGrid(samples).counts).toEqual({measured:113,water:54,river:0,estimated:2})
    expect(result.warnings.find(w=>w.code==='terrain-water')?.message).toMatch(/^54 of 169/)
    expect(result.warnings.find(w=>w.code==='terrain-estimated')?.message).toMatch(/^2 of 169/)
    expect(pkg.terrain.heights[0]![11]).toBe(-1.44)
    expect(pkg.terrain.heights[9]![3]).toBe(0.21)
  }
  expect(network).not.toHaveBeenCalled()
})
const levelSurface = (absolute: number): SurfaceSource => ({...kartverketSurface(),async fetchSurface(_bounds,pixels){
  return {width:pixels,height:pixels,heights:new Float32Array(pixels*pixels).fill(absolute)}
},async fetchGround(_bounds,pixels){
  // The same level as the surface: nothing stands on it, so no laser trees.
  return {width:pixels,height:pixels,heights:new Float32Array(pixels*pixels).fill(absolute)}
}})
const osmXml = readFileSync(new URL('./__fixtures__/osm/frame.xml', import.meta.url),'utf8')
const osmSource = (): OsmAreaSource => ({name:'OpenStreetMap API',attribution:'© OpenStreetMap contributors · ODbL 1.0',url:'https://api.openstreetmap.org/api/0.6',license:'ODbL 1.0',fetchArea:vi.fn(async()=>parseOsmXml(osmXml))})
it('draws the water from the OpenStreetMap geometry, not from the tiles (ADR-0027)', async () => {
  vi.stubGlobal('fetch',vi.fn(()=>{throw new Error('Tests must not use the network')}))
  const result=await importSite(grunerlokka,{tiles:fixtureTiles,terrain:[fixtureTerrain(grunerlokkaTerrain)],osm:osmSource()})
  const water=result.sitePackage.landcover.filter(area=>area.kind==='water')
  // The mapped river and lake, plus the canal that has no area of its own.
  expect(water.map(area=>area.id)).toEqual(['way/100','relation/200','way/106'])
  expect(result.warnings.map(w=>w.code)).not.toContain('water-coarse')
  expect(result.sitePackage.manifest.sources.map(s=>s.title)).toContain('OpenStreetMap API')
  expect(result.sitePackage.manifest.simplified.some(line=>/Water outlines are the OpenStreetMap geometry/.test(line))).toBe(true)
})
it('falls back to the tile outline and says why when the OpenStreetMap geometry is unavailable', async () => {
  vi.stubGlobal('fetch',vi.fn(()=>{throw new Error('Tests must not use the network')}))
  const failing:OsmAreaSource={...osmSource(),fetchArea:async()=>{throw new Error('OpenStreetMap API: HTTP 429')}}
  const result=await importSite(grunerlokka,{tiles:fixtureTiles,terrain:[fixtureTerrain(grunerlokkaTerrain)],osm:failing})
  expect(result.warnings.find(w=>w.code==='water-coarse')?.message).toMatch(/OpenStreetMap geometry was unavailable \(OpenStreetMap API: HTTP 429\)/)
  // The generalised tile outline is the fallback, and it says so in the manifest.
  expect(result.sitePackage.landcover.some(area=>area.id.startsWith('waterway-')||area.id.startsWith('water-'))).toBe(true)
  expect(result.sitePackage.manifest.simplified.some(line=>/generalised map-tile geometry/.test(line))).toBe(true)
  expect(result.sitePackage.manifest.sources.map(s=>s.title)).not.toContain('OpenStreetMap API')
})
it('measures roofs from a surface model on matching terrain and says so (ADR-0022)', async () => {
  vi.stubGlobal('fetch',vi.fn(()=>{throw new Error('Tests must not use the network')}))
  const events: string[]=[]
  const flat=await importSite(grunerlokka,{tiles:fixtureTiles,terrain:[fixtureTerrain(grunerlokkaTerrain)]})
  const result=await importSite(grunerlokka,{tiles:fixtureTiles,terrain:[fixtureTerrain(grunerlokkaTerrain)],roofs:levelSurface(60)},{onProgress:(step,state)=>events.push(`${step}:${state}`)})
  const {buildings,terrain,manifest}=result.sitePackage
  expect(events).toEqual(expect.arrayContaining(['roofs:start','roofs:done']))
  // A level surface at 60 m (NN2000): every roof is flat, and its top sits at that absolute height.
  expect(buildings.buildings.every(b=>b.roof===undefined)).toBe(true)
  for (const b of buildings.buildings) expect(b.baseElevation+b.height).toBeCloseTo(60-terrain.originElevation,0)
  expect(buildings.buildings.some((b,i)=>Math.abs(b.height-flat.sitePackage.buildings.buildings[i]!.height)>1)).toBe(true)
  expect(result.warnings.find(w=>w.code==='roofs-flat')?.message).toMatch(/^Roofs from Kartverket surface model \(DOM\).* 0 pitched .*, \d+ flat, 0 other shapes/)
  expect(result.warnings.find(w=>w.code==='heights-estimated')?.message).toMatch(/building heights are measured/)
  expect(manifest.sources.map(source=>source.title)).toContain('Kartverket surface model (DOM)')
  expect(parseBuildings(buildings).buildings).toHaveLength(buildings.buildings.length)
})
it('measures trees from the laser surface and terrain models (ADR-0047)', async () => {
  vi.stubGlobal('fetch',vi.fn(()=>{throw new Error('Tests must not use the network')}))
  const base=await importSite(grunerlokka,{tiles:fixtureTiles,terrain:[fixtureTerrain(grunerlokkaTerrain)]})
  const blocked=[...base.sitePackage.buildings.buildings.map(b=>b.footprint),...base.sitePackage.landcover.filter(a=>a.kind==='water').map(a=>a.ring)]
  // Crown spots on a 40 m grid with nothing built or wet within 6 m of them.
  const spots: [number,number][]=[]
  for (let x=-160;x<=160;x+=40) for (let y=-160;y<=160;y+=40) {
    const around=Array.from({length:12},(_,k)=>[x+6*Math.cos(k*Math.PI/6),y+6*Math.sin(k*Math.PI/6)] as const)
    if (!blocked.some(ring=>[[x,y] as const,...around].some(p=>pointInPolygon(p,ring)))) spots.push([x,y])
  }
  expect(spots.length).toBeGreaterThan(3)
  const size=grunerlokka.sizeMetres, ground=30
  const raster=(pixels: number,crowns: boolean)=>{
    const heights=new Float32Array(pixels*pixels).fill(ground)
    if (crowns) for (let row=0;row<pixels;row++) for (let col=0;col<pixels;col++) {
      const x=-size/2+(col+0.5)*size/pixels, y=size/2-(row+0.5)*size/pixels
      for (const [sx,sy] of spots) { const d=Math.hypot(x-sx,y-sy); if (d<3.6) heights[row*pixels+col]=Math.max(heights[row*pixels+col]!,ground+12-6*(d/3)**2) }
    }
    return {width:pixels,height:pixels,heights}
  }
  const laser: SurfaceSource={...kartverketSurface(),async fetchSurface(_b,pixels){return raster(pixels,true)},async fetchGround(_b,pixels){return raster(pixels,false)}}
  const result=await importSite(grunerlokka,{tiles:fixtureTiles,terrain:[fixtureTerrain(grunerlokkaTerrain)],roofs:laser})
  const {trees,manifest}=result.sitePackage
  expect(trees).toHaveLength(spots.length)
  for (const [sx,sy] of spots) {
    const tree=trees.find(t=>Math.hypot(t[0]-sx,t[1]-sy)<1.5)
    expect(tree?.length).toBe(4)
    expect(tree?.[2]).toBeCloseTo(12,0)
  }
  expect(result.warnings.some(w=>w.code==='trees-unavailable')).toBe(false)
  expect(result.warnings.find(w=>w.code==='trees-measured')?.message).toMatch(new RegExp(`^${spots.length} trees measured from Kartverket's laser data`))
  expect(manifest.sources.map(source=>source.title)).toContain('Kartverket laser trees (DOM − DTM)')
  expect(manifest.simplified.some(line=>/crowns over 3 m found in Kartverket/.test(line))).toBe(true)
  expect(parseTrees({schemaVersion:1,siteId:manifest.id,trees}).trees).toEqual(trees)
})
it('keeps flat estimated roofs when the surface model fails, shows ground, or sits on another datum', async () => {
  vi.stubGlobal('fetch',vi.fn(()=>{throw new Error('Tests must not use the network')}))
  const base=await importSite(grunerlokka,{tiles:fixtureTiles,terrain:[fixtureTerrain(grunerlokkaTerrain)]})
  const heights=(result: typeof base)=>result.sitePackage.buildings.buildings.map(b=>b.height)
  const events: string[]=[]
  const failing: SurfaceSource={...kartverketSurface(),async fetchSurface(){throw new Error('HTTP 503')}}
  const failed=await importSite(grunerlokka,{tiles:fixtureTiles,terrain:[fixtureTerrain(grunerlokkaTerrain)],roofs:failing},{onProgress:(step,state)=>events.push(`${step}:${state}`)})
  expect(events).toContain('roofs:failed')
  expect(heights(failed)).toEqual(heights(base))
  expect(failed.warnings.find(w=>w.code==='roofs-flat')?.message).toMatch(/flat extrusions/)
  // A surface below every building's base: the model shows no buildings, so nothing is "measured".
  const ground=await importSite(grunerlokka,{tiles:fixtureTiles,terrain:[fixtureTerrain(grunerlokkaTerrain)],roofs:levelSurface(base.sitePackage.terrain.originElevation-50)})
  expect(heights(ground)).toEqual(heights(base))
  // A terrain provider without the NN2000 datum must not be combined with NN2000 roof heights.
  events.length=0
  const other=await importSite(grunerlokka,{tiles:fixtureTiles,terrain:[provider('Measured',measured())],roofs:levelSurface(60)},{onProgress:(step,state)=>events.push(`${step}:${state}`)})
  expect(events).toContain('roofs:skipped')
  expect(heights(other)).toEqual(heights(base))
})
it('draws sloped roofs from OpenStreetMap roof:shape tags where no surface model is available (ADR-0051)', async () => {
  vi.stubGlobal('fetch',vi.fn(()=>{throw new Error('Tests must not use the network')}))
  const base=await importSite(grunerlokka,{tiles:fixtureTiles,terrain:[fixtureTerrain(grunerlokkaTerrain)]})
  // The real buildings of the recorded frame, expressed as OSM building ways with roof tags, so the
  // tag path has matching geometry for every footprint (the water fixture keeps the OSM step healthy).
  const frameData=parseOsmXml(osmXml)
  const nodes: OsmData['nodes']=[]
  const ways: OsmData['ways']=[]
  base.sitePackage.buildings.buildings.forEach((building,bi)=>{
    const refs=building.footprint.map(([x,y],vi)=>{
      const [lat,lon]=unproject(x,y,grunerlokka.latitude,grunerlokka.longitude)
      const id=`roof-${bi}-${vi}`
      nodes.push({id,lon,lat,tags:{}})
      return id
    })
    ways.push({id:`roofway-${bi}`,refs:[...refs,refs[0]!],tags:{building:'yes','roof:shape':'gabled'}})
  })
  const data:OsmData={nodes:[...frameData.nodes,...nodes],ways:[...frameData.ways,...ways],relations:frameData.relations}
  const osm:OsmAreaSource={name:'OpenStreetMap API',attribution:'© OpenStreetMap contributors · ODbL 1.0',url:'https://api.openstreetmap.org/api/0.6',license:'ODbL 1.0',fetchArea:vi.fn(async()=>data)}
  const result=await importSite(grunerlokka,{tiles:fixtureTiles,terrain:[fixtureTerrain(grunerlokkaTerrain)],osm})
  expect(result.sitePackage.buildings.buildings.some(building=>building.roof)).toBe(true)
  expect(result.warnings.find(w=>w.code==='roofs-flat')?.message).toMatch(/OpenStreetMap roof:shape tags/)
  expect(result.warnings.find(w=>w.code==='roofs-flat')?.message).toMatch(/pitched \(drawn as simple gables\)/)
})
it('names a failing tile source in a failed progress event and rejects', async () => {
  const progress=vi.fn()
  const tiles={...emptyTiles,name:'Broken tile fixture',async fetchTile(){throw new Error('HTTP 503')}}
  await expect(importSite(grunerlokka,{tiles,terrain:[]},{onProgress:progress})).rejects.toThrow(/Broken tile fixture.*503/)
  expect(progress).toHaveBeenLastCalledWith('tiles','failed',expect.stringContaining('Broken tile fixture'))
})
it('aborts while awaiting a custom tile source that ignores the signal, with no later progress', async () => {
  const controller=new AbortController(), progress=vi.fn()
  let resolveTile: ((buffer: ArrayBuffer)=>void) | undefined
  const tiles={...emptyTiles,fetchTile:vi.fn(()=>new Promise<ArrayBuffer>(resolve=>{resolveTile=resolve}))}
  const result=importSite(grunerlokka,{tiles,terrain:[]},{signal:controller.signal,onProgress:progress})
  controller.abort('caller reason')
  await expect(result).rejects.toMatchObject({name:'AbortError'})
  const calls=progress.mock.calls.length
  resolveTile?.(new ArrayBuffer(0))
  await Promise.resolve()
  expect(progress).toHaveBeenCalledTimes(calls)
  expect(tiles.fetchTile).toHaveBeenCalledTimes(1)
})
it('does no work or progress for an already aborted import', async () => {
  const progress=vi.fn(), fetchTile=vi.fn()
  await expect(importSite(grunerlokka,{tiles:{...emptyTiles,fetchTile},terrain:[]},{signal:AbortSignal.abort(),onProgress:progress})).rejects.toMatchObject({name:'AbortError'})
  expect(fetchTile).not.toHaveBeenCalled();expect(progress).not.toHaveBeenCalled()
})
it.each(['tiles','buildings','context','terrain','assemble'] satisfies ImportStep[])('stops when a progress callback cancels at %s', async (cancelStep) => {
  const controller=new AbortController(), events: string[]=[]
  await expect(importSite(grunerlokka,{tiles:emptyTiles,terrain:[provider('Measured',measured())]}, {signal:controller.signal,onProgress:(step,state)=>{events.push(`${step}:${state}`);if(step===cancelStep&&state==='start')controller.abort()}})).rejects.toMatchObject({name:'AbortError'})
  expect(events.at(-1)).toBe(`${cancelStep}:start`)
})
it('aborts mid-terrain without attempting the next provider or flat fallback', async () => {
  const controller=new AbortController(), next=vi.fn(), progress=vi.fn()
  const first={...provider('Cancelled',[]),sample:vi.fn(async()=>{controller.abort();return measured()})}
  await expect(importSite(grunerlokka,{tiles:emptyTiles,terrain:[first,{...provider('Next',[]),sample:next}]},{signal:controller.signal,onProgress:progress})).rejects.toMatchObject({name:'AbortError'})
  expect(next).not.toHaveBeenCalled()
  expect(progress).toHaveBeenLastCalledWith('terrain','start','Terrain providers')
})
it('falls through an all-null non-Norwegian grid to a measured second provider', async () => {
  const progress=vi.fn()
  const result=await importSite(stockholm,{tiles:emptyTiles,terrain:[provider('No coverage',missing()),provider('Measured fallback',measured())]},{onProgress:progress})
  expect(result.warnings.map(w=>w.code)).not.toContain('terrain-flat')
  expect(result.sitePackage.terrain.originElevation).toBe(10)
  expect(result.sitePackage.terrain.source).toContain('Measured fallback')
  expect(result.sitePackage.manifest.crs.verticalDatum).toMatch(/unspecified/)
  expect(progress).toHaveBeenCalledWith('terrain','failed',expect.stringContaining('No coverage'))
})
it('only uses a labelled flat grid after every applicable provider fails', async () => {
  const failed=vi.fn(async()=>{throw new Error('HTTP 503')})
  const result=await importSite(stockholm,{tiles:emptyTiles,terrain:[provider('No data',missing()),{...provider('Unavailable',[]),sample:failed}]})
  expect(failed).toHaveBeenCalledOnce()
  expect(result.sitePackage.terrain.heights.flat().every(h=>h===0)).toBe(true)
  expect(result.sitePackage.manifest.crs.verticalDatum).toMatch(/Unreferenced/)
  expect(result.warnings.find(w=>w.code==='terrain-flat')?.message).toMatch(/No data.*Unavailable/)
})
it('does not flatten an incomplete Norwegian grid or bypass the 5% cap', async () => {
  for(const samples of [missing(),[...missing().slice(0,9),...measured().slice(9)]]) {
    await expect(importSite(grunerlokka,{tiles:emptyTiles,terrain:[provider('Kartverket fixture',samples)]})).rejects.toThrow(/Kartverket fixture/)
  }
})
it('falls back to the next provider when a border frame has too many gaps', async () => {
  const gappy=[...missing().slice(0,9),...measured().slice(9)]
  const result=await importSite(grunerlokka,{tiles:emptyTiles,terrain:[provider('Kartverket fixture',gappy),provider('Terrarium fixture',measured())]})
  expect(result.sitePackage.manifest.sources.map(s=>s.title)).toContain('Terrarium fixture')
  expect(result.warnings.map(w=>w.code)).not.toContain('terrain-flat')
})
it('skips providers outside coverage and does not fetch them', async () => {
  const sample=vi.fn()
  const result=await importSite(grunerlokka,{tiles:emptyTiles,terrain:[{...provider('Outside',[]),covers:()=>false,sample}]})
  expect(sample).not.toHaveBeenCalled()
  expect(result.warnings.map(w=>w.code)).toContain('terrain-flat')
})

it('imports the default Oslo quick pick, whose many-part building 89997840 defeats the planar union', async () => {
  const pick = QUICK_PICKS[0]!
  const frame: ImportFrame = { latitude: pick.latitude, longitude: pick.longitude, sizeMetres: pick.frameMetres, id: 'import-oslo-pick', title: pick.label }
  const flat = provider('Flat fixture', terrainPoints(frame).map(() => ({ height: 10, kind: 'land' as const })))
  const result = await importSite(frame, { tiles: fixtureTiles, terrain: [flat] })
  expect(result.sitePackage.buildings.buildings.length).toBeGreaterThan(0)
  expect(result.sitePackage.buildings.buildings.some((building) => building.id.startsWith('89997840-'))).toBe(true)
})

it('adds the official road-noise map where the service has one, with its provenance (ADR-0034)', async () => {
  const noise = { dataYear: 2021, polygons: [{ metric: 'Lden' as const, bandLow: 60, rings: [[[-50, -50], [50, -50], [50, 50], [-50, 50]] as [number, number][]] }] }
  const asked: unknown[] = []
  const source = { covers: () => true, fetchNoise: async (...args: unknown[]) => { asked.push(args); return noise } }
  const result = await importSite(grunerlokka, { tiles: fixtureTiles, terrain: [fixtureTerrain(grunerlokkaTerrain)], noise: source })
  expect(result.sitePackage.noise).toEqual(noise)
  // The frame's WGS84 box, its origin and its ENU extent: the converter clips to the frame.
  const half = grunerlokka.sizeMetres / 2
  const [lonLat, origin, extent] = asked[0] as [number[], { latitude: number; longitude: number }, number[]]
  expect(lonLat).toHaveLength(4)
  expect(origin).toMatchObject({ latitude: grunerlokka.latitude, longitude: grunerlokka.longitude })
  extent.forEach((value, index) => expect(value).toBeCloseTo([-half, -half, half, half][index]!, 6))
  const layer = result.sitePackage.manifest.layers?.find((entry) => entry.id === 'noise')
  expect(layer).toMatchObject({ owner: 'Statens vegvesen', licence: 'NLOD 1.0', dataYear: 2021 })
  expect(layer?.useLimitation).toContain('enkeltbygg')
  // The stored package survives revalidation with its noise layer.
  expect(parseSitePackage(JSON.parse(JSON.stringify(result.sitePackage))).noise).toEqual(noise)
})

it('imports without a noise layer when the service maps nothing, fails, or does not cover the place', async () => {
  const deps = { tiles: fixtureTiles, terrain: [fixtureTerrain(grunerlokkaTerrain)] }
  const none = await importSite(grunerlokka, { ...deps, noise: { covers: () => true, fetchNoise: async () => null } })
  expect(none.sitePackage.noise).toBeNull()
  expect(none.sitePackage.manifest.layers).toBeUndefined()
  const failed = await importSite(grunerlokka, { ...deps, noise: { covers: () => true, fetchNoise: async () => { throw new Error('HTTP 503') } } })
  expect(failed.sitePackage.noise).toBeNull()
  expect(failed.sitePackage.manifest.simplified.some((line) => line.includes('road-noise map could not be fetched (HTTP 503)'))).toBe(true)
  let called = false
  const abroad = await importSite(grunerlokka, { ...deps, noise: { covers: () => false, fetchNoise: async () => { called = true; return null } } })
  expect(called).toBe(false)
  expect(abroad.sitePackage.noise).toBeNull()
})
