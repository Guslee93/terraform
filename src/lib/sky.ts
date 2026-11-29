/** Test switch: `?sky=hdri` puts the Poly Haven HDRI behind the studio scene (background only). */
export const SKY_HDRI_URL = '/hdri/kloofendal_48d_partly_cloudy_puresky_2k.hdr'

export function skyHdriEnabled(): boolean {
  if (typeof window === 'undefined') return false
  return new URLSearchParams(window.location.search).get('sky') === 'hdri'
}
