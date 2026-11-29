/**
 * Visual experiment: a frosted-glass rim around the studio viewport.
 * Pure CSS, decorative (aria-hidden, no pointer events). Remove by deleting this
 * component and the `.tf-glass*` rules in styles/global.css.
 */
export function GlassEdge() {
  return (
    <div aria-hidden="true" className="tf-glass pointer-events-none absolute inset-0 z-[5]">
      <span className="tf-glass-strip tf-glass-top" />
      <span className="tf-glass-strip tf-glass-bottom" />
      <span className="tf-glass-strip tf-glass-left" />
      <span className="tf-glass-strip tf-glass-right" />
      <span className="tf-glass-rim" />
    </div>
  )
}
