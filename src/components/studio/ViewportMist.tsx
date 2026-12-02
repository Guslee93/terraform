/**
 * A misty vignette around the studio viewport: haze in the viewport colour that thickens towards
 * the edge, uneven like lying fog, over a light blur — the view fades into mist instead of
 * stopping at a hard frame. Styles in global.css (.tf-mist). Decorative: aria-hidden, no pointer
 * events; exports render the scene directly and never carry it.
 */
export function ViewportMist() {
  return (
    <div aria-hidden="true" className="tf-mist pointer-events-none absolute inset-0 z-[5]">
      <span className="tf-mist-wisps" />
    </div>
  )
}
