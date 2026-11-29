/**
 * Glass rim around the studio viewport (experiment). One switch for both halves of the effect:
 * the WebGL lens (scene/GlassLensEffect) and the CSS blur and highlight (components/studio/GlassEdge).
 * `?glass=off` turns both off for comparison.
 */
export function glassEnabled(): boolean {
  if (typeof window === 'undefined') return false
  return new URLSearchParams(window.location.search).get('glass') !== 'off'
}

/** Width of the refracting bezel, in CSS pixels. */
export const GLASS_BEZEL_PX = 44
/** Largest inward shift at the very edge, in CSS pixels. */
export const GLASS_MAX_SHIFT_PX = 34
