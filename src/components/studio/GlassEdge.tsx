/**
 * Visual experiment: the glass rim around the studio viewport, the CSS half.
 *
 * The bending lives in the renderer (scene/GlassLensEffect), so it works in every browser.
 * This overlay adds what sits on top of the glass: a milky blur that thickens towards the very
 * edge and a lit hairline edge with an inner sheen. Decorative: aria-hidden, no pointer events.
 * `?glass=off` turns both halves off (lib/glass).
 */
export function GlassEdge() {
  return (
    <div aria-hidden="true" className="tf-glass pointer-events-none absolute inset-0 z-[5]">
      <span className="tf-glass-veil" />
      <span className="tf-glass-rim" />
    </div>
  )
}
