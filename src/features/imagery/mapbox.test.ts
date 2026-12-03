import { afterEach, expect, it, vi } from 'vitest'
import { MAPBOX_CREDITS, mapboxSatellite } from './mapbox'
import { errorFor } from './provider'
import { MAX_ZOOM } from './tiles'

const oslo = { south: 59.92, north: 59.93, west: 10.75, east: 10.77 }

afterEach(() => vi.unstubAllGlobals())

it('asks Mapbox for the satellite tile with the token, and names Mapbox and Maxar', async () => {
  const fetchMock = vi.fn(() => Promise.resolve(new Response('jpg')))
  vi.stubGlobal('fetch', fetchMock)
  const provider = mapboxSatellite('pk.test')
  expect(await provider.prepare(oslo, MAX_ZOOM, new AbortController().signal)).toEqual({ credits: MAPBOX_CREDITS, maxZoom: MAX_ZOOM })
  await provider.fetchTile(18, 138902, 76261, new AbortController().signal)
  expect(fetchMock).toHaveBeenCalledWith('https://api.mapbox.com/v4/mapbox.satellite/18/138902/76261.jpg90?access_token=pk.test', expect.anything())
})

it('turns a refused token into a refusal, so the ground falls back calmly', async () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('', { status: 401 }))))
  await expect(mapboxSatellite('pk.bad').fetchTile(18, 0, 0, new AbortController().signal)).rejects.toMatchObject({ reason: 'denied' })
})

it('reads a spent quota and a refusal apart', () => {
  expect(errorFor(429).reason).toBe('quota')
  expect(errorFor(403).reason).toBe('denied')
  expect(errorFor(500).reason).toBe('failed')
})
