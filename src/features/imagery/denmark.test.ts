import { afterEach, expect, it, vi } from 'vitest'
import { GEODANMARK_CREDITS, GEODANMARK_TERMS, geoDanmarkOrtho, inDenmark } from './denmark'
import { imageryProvidersFor } from './sources'
import { MAX_ZOOM } from './tiles'

afterEach(() => vi.unstubAllGlobals())

const copenhagen = { south: 55.67, north: 55.68, west: 12.56, east: 12.58 }

it('asks Dataforsyningen for the spring orthophoto tile in Web Mercator, and credits GeoDanmark with a link', async () => {
  const fetchMock = vi.fn<(url: string) => Promise<Response>>(() => Promise.resolve(new Response('jpg')))
  vi.stubGlobal('fetch', fetchMock)
  const provider = geoDanmarkOrtho('dk-test')
  expect(await provider.prepare(copenhagen, MAX_ZOOM, new AbortController().signal)).toEqual({ credits: GEODANMARK_CREDITS, maxZoom: MAX_ZOOM })
  expect(provider.creditsUrl).toBe(GEODANMARK_TERMS)
  await provider.fetchTile(18, 140301, 81927, new AbortController().signal)
  const url = new URL(fetchMock.mock.calls[0]![0])
  expect(url.origin + url.pathname).toBe('https://api.dataforsyningen.dk/orto_foraar_webm_DAF')
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    REQUEST: 'GetTile', LAYER: 'orto_foraar_webm', TILEMATRIXSET: 'DFD_GoogleMapsCompatible',
    TILEMATRIX: '18', TILEROW: '81927', TILECOL: '140301', token: 'dk-test',
  })
})

it('turns a refused token into a refusal, so the site falls back to Mapbox', async () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('', { status: 401 }))))
  await expect(geoDanmarkOrtho('bad').fetchTile(18, 0, 0, new AbortController().signal)).rejects.toMatchObject({ reason: 'denied' })
})

it('puts Danish towns inside Denmark and their neighbours across the water outside', () => {
  const danish = { Copenhagen: [55.676, 12.568], Helsingør: [56.03, 12.61], Aarhus: [56.157, 10.21], Odense: [55.396, 10.388],
    Skagen: [57.72, 10.58], Rømø: [55.15, 8.55], Gedser: [54.58, 11.93], Rønne: [55.1, 14.7] }
  const foreign = { Malmö: [55.605, 13.0], Helsingborg: [56.046, 12.694], Ven: [55.91, 12.7], Gothenburg: [57.7, 11.97],
    Flensburg: [54.79, 9.44], Kiel: [54.32, 10.13], Sylt: [54.91, 8.31], Kristiansand: [58.15, 8.0], Oslo: [59.91, 10.75] }
  for (const [name, [lat, lon]] of Object.entries(danish)) expect(inDenmark(lat!, lon!), name).toBe(true)
  for (const [name, [lat, lon]] of Object.entries(foreign)) expect(inDenmark(lat!, lon!), name).toBe(false)
})

it('tries the Danish orthophoto first in Denmark, then Mapbox; elsewhere Mapbox alone', () => {
  const keys = { mapbox: 'pk.test', dataforsyningen: 'dk-test' }
  expect(imageryProvidersFor({ latitude: 55.676, longitude: 12.568 }, keys).map((p) => p.id)).toEqual(['geodanmark', 'mapbox'])
  expect(imageryProvidersFor({ latitude: 55.605, longitude: 13.0 }, keys).map((p) => p.id)).toEqual(['mapbox'])
  expect(imageryProvidersFor({ latitude: 55.676, longitude: 12.568 }, { mapbox: 'pk.test' }).map((p) => p.id)).toEqual(['mapbox'])
  expect(imageryProvidersFor({ latitude: 55.676, longitude: 12.568 }, {})).toEqual([])
})
