import { useEffect, useRef } from 'react'

/**
 * Visual experiment: a refractive glass rim around the studio viewport.
 *
 * Reference (the motion piece): content near the frame edge is bent and
 * stretched as if seen through thick curved glass, with colour fringing, a
 * milky blur and soft coloured light caught on the rim. A flat tint cannot do
 * that, so the rim is a backdrop-filter with an SVG displacement map that
 * refracts the live canvas beneath it.
 *
 * - The map is drawn per element size (ResizeObserver), so the rim width is
 *   constant in pixels.
 * - Red, green and blue are displaced by slightly different amounts (dispersion).
 * - Chromium applies the displacement. Browsers that reject `url()` in
 *   backdrop-filter keep the plain frosted blur declared before it.
 * - Decorative: aria-hidden, no pointer events. Picking inside the rim is
 *   therefore not refracted-aware (rim is ~90 px).
 *
 * Remove by deleting this file and the `.tf-glass*` rules in styles/global.css.
 */
const RIM_PX = 96
const MAX_SHIFT = 56

function drawMap(canvas: HTMLCanvasElement, w: number, h: number): string {
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  const img = ctx.createImageData(w, h)
  const rim = Math.min(RIM_PX, w / 2, h / 2)
  const strength = (d: number) => {
    const t = Math.max(0, 1 - d / rim)
    return t * t * (3 - 2 * t) // smoothstep, 1 at the edge, 0 at the rim's inner side
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Pixels near an edge sample from further inside, so the edge region shows a
      // compressed, bent view of the scene (a convex glass lens).
      const dx = strength(x) - strength(w - 1 - x)
      const dy = strength(y) - strength(h - 1 - y)
      const i = (y * w + x) * 4
      img.data[i] = 128 + 127 * dx
      img.data[i + 1] = 128 + 127 * dy
      img.data[i + 2] = 128
      img.data[i + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)
  return canvas.toDataURL('image/png')
}

export function GlassEdge() {
  const root = useRef<HTMLDivElement>(null)
  const map = useRef<SVGFEImageElement>(null)
  const region = useRef<SVGFilterElement>(null)

  useEffect(() => {
    const el = root.current
    const image = map.current
    const filter = region.current
    if (!el || !image || !filter) return
    const canvas = document.createElement('canvas')
    let frame = 0
    const update = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const w = Math.round(el.clientWidth)
        const h = Math.round(el.clientHeight)
        if (w < 4 || h < 4) return
        // Percentages inside a 0x0 <svg> resolve to nothing, so size the filter in pixels.
        for (const [node, attrs] of [[filter, { width: w, height: h }], [image, { width: w, height: h }]] as const) {
          for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
        }
        const url = drawMap(canvas, w, h)
        if (url) image.setAttribute('href', url)
      })
    }
    update()
    // Absent in non-browser environments (jsdom); the rim then keeps its first map.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(el)
    return () => { cancelAnimationFrame(frame); observer?.disconnect() }
  }, [])

  return (
    <div ref={root} aria-hidden="true" className="tf-glass pointer-events-none absolute inset-0 z-[5]">
      <svg width="0" height="0" className="absolute" focusable="false">
        <filter ref={region} id="tf-glass-refract" filterUnits="userSpaceOnUse" x="0" y="0" width="1" height="1" colorInterpolationFilters="sRGB">
          <feImage ref={map} result="map" x="0" y="0" width="1" height="1" preserveAspectRatio="none" />
          <feDisplacementMap in="SourceGraphic" in2="map" scale={MAX_SHIFT} xChannelSelector="R" yChannelSelector="G" result="dR" />
          <feColorMatrix in="dR" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="r" />
          <feDisplacementMap in="SourceGraphic" in2="map" scale={MAX_SHIFT * 0.96} xChannelSelector="R" yChannelSelector="G" result="dG" />
          <feColorMatrix in="dG" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="g" />
          <feDisplacementMap in="SourceGraphic" in2="map" scale={MAX_SHIFT * 0.92} xChannelSelector="R" yChannelSelector="G" result="dB" />
          <feColorMatrix in="dB" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="b" />
          <feBlend in="r" in2="g" mode="screen" result="rg" />
          <feBlend in="rg" in2="b" mode="screen" />
        </filter>
      </svg>
      <span className="tf-glass-lens" />
      <span className="tf-glass-veil" />
      <span className="tf-glass-rim" />
    </div>
  )
}
