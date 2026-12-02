import { expect, it } from 'vitest'
import { maxZoomFor } from './google'
import { errorFor } from './provider'

const oslo = { south: 59.92, north: 59.93, west: 10.75, east: 10.77 }

it('takes the deepest zoom among rects that cover the whole site', () => {
  // Shape of Google's live answer over Oslo (2 Dec 2026).
  const rects = [
    { maxZoom: 19, north: 90, south: -90, east: 180, west: -180 },
    { maxZoom: 9, north: 90, south: -90, east: 180, west: -180 },
    { maxZoom: 21, north: 59.925, south: 59.9, east: 10.8, west: 10.7 }, // covers only half the site
  ]
  expect(maxZoomFor(rects, oslo)).toBe(19)
  expect(maxZoomFor([], oslo)).toBe(0)
})

it('reads a spent quota and a refusal apart', () => {
  expect(errorFor(429).reason).toBe('quota')
  expect(errorFor(403).reason).toBe('denied')
  expect(errorFor(500).reason).toBe('failed')
})
