import { Effect, EffectAttribute } from 'postprocessing'
import { Uniform, Vector4 } from 'three'
import { GLASS_BEZEL_PX, GLASS_MAX_SHIFT_PX } from '../lib/glass'

/**
 * Liquid-glass bezel as a post-processing effect, so it renders in every browser (an SVG
 * displacement in backdrop-filter only works in Chromium). Near the canvas edge each pixel
 * samples from further inside along the rounded rectangle's inward normal, steepest at the rim
 * and fading to nothing over the bezel; red, green and blue shift by slightly different amounts.
 * Export passes render the scene directly, so they never carry the lens.
 */
const fragmentShader = /* glsl */ `
uniform vec4 lens; // x: bezel px, y: max shift px, z: corner radius px, w: device pixel ratio

float sdRoundRect(vec2 p, vec2 halfSize, float r) {
  vec2 q = abs(p) - halfSize + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  float dpr = lens.w;
  vec2 px = uv * resolution / dpr;                // CSS pixels from the bottom-left corner
  vec2 size = resolution / dpr;
  vec2 p = px - size * 0.5;
  float r = min(lens.z, min(size.x, size.y) * 0.5);
  float sd = sdRoundRect(p, size * 0.5, r);
  float depth = -sd;
  float t = clamp(1.0 - depth / lens.x, 0.0, 1.0);
  if (t <= 0.0) { outputColor = inputColor; return; }
  // Smootherstep profile: steep at the rim, flat where the bezel meets the open view.
  float m = t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
  // Outward normal from the distance field's gradient.
  float e = 1.0;
  vec2 n = normalize(vec2(
    sdRoundRect(p + vec2(e, 0.0), size * 0.5, r) - sdRoundRect(p - vec2(e, 0.0), size * 0.5, r),
    sdRoundRect(p + vec2(0.0, e), size * 0.5, r) - sdRoundRect(p - vec2(0.0, e), size * 0.5, r)
  ) + 1e-6);
  vec2 shift = -n * m * lens.y / size;            // inward, in uv units
  float cr = texture2D(inputBuffer, uv + shift * 1.00).r;
  float cg = texture2D(inputBuffer, uv + shift * 0.985).g;
  float cb = texture2D(inputBuffer, uv + shift * 0.97).b;
  outputColor = vec4(cr, cg, cb, inputColor.a);
}
`

export class GlassLensEffect extends Effect {
  constructor() {
    super('GlassLensEffect', fragmentShader, {
      attributes: EffectAttribute.CONVOLUTION,
      uniforms: new Map([['lens', new Uniform(new Vector4(GLASS_BEZEL_PX, GLASS_MAX_SHIFT_PX, 0, 1))]]),
    })
  }

  /** Corner radius (CSS px) and device pixel ratio of the canvas. */
  setFrame(radiusPx: number, dpr: number) {
    const lens = this.uniforms.get('lens')?.value
    if (lens instanceof Vector4) { lens.z = radiusPx; lens.w = dpr }
  }
}
