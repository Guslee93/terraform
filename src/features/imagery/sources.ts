/**
 * Which imagery a site gets, best first (ADR-0050): the national orthophoto where there is one,
 * then Mapbox. `useImagery` tries them in order, so a failing national source falls back to Mapbox,
 * and Mapbox failing falls back to the map colours.
 */
import { geoDanmarkOrtho, inDenmark } from './denmark'
import { mapboxSatellite } from './mapbox'
import type { ImageryProvider } from './provider'
import type { Origin } from './tiles'

type Keys = { mapbox?: string; dataforsyningen?: string }

export function imageryProvidersFor(origin: Origin, keys: Keys): ImageryProvider[] {
  const providers: ImageryProvider[] = []
  if (keys.dataforsyningen && inDenmark(origin.latitude, origin.longitude)) providers.push(geoDanmarkOrtho(keys.dataforsyningen))
  if (keys.mapbox) providers.push(mapboxSatellite(keys.mapbox))
  return providers
}

/** The keys this build has. None in unit tests and Playwright runs, which keep the plain ground. */
export function configuredKeys(): Keys {
  if (import.meta.env.MODE === 'test' || navigator.webdriver) return {}
  return {
    mapbox: import.meta.env.VITE_MAPBOX_TOKEN as string | undefined,
    dataforsyningen: import.meta.env.VITE_DATAFORSYNINGEN_TOKEN as string | undefined,
  }
}
