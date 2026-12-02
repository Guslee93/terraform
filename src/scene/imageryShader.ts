import type { Color, Texture, WebGLProgramParametersWithUniforms } from 'three'
import { HIGH_TERRAIN, LOW_TERRAIN } from './siteGeometry'

/** How the satellite image is shown: 1 is as delivered (ADR-0046 §12). */
export type ImageryLook = { brightness: number; saturation: number; contrast: number; transparency: number }
export const DEFAULT_IMAGERY_LOOK: ImageryLook = { brightness: 1, saturation: 1, contrast: 1, transparency: 0 }
/** Slider ranges, in percent. Mild on purpose: the image is adjusted, not restyled. */
export const IMAGERY_LOOK_RANGE = { brightness: [60, 140], saturation: [0, 150], contrast: [50, 150], transparency: [0, 100] } as const
/** What a fully transparent image leaves: the plain ground, between its low and high tints. */
const PAPER = LOW_TERRAIN.clone().lerp(HIGH_TERRAIN, 0.5)

export type ImageryUniforms = {
  imageryInset: { value: Texture | null }
  imageryInsetOn: { value: number }
  imageryBrightness: { value: number }
  imagerySaturation: { value: number }
  imageryContrast: { value: number }
  imageryTransparency: { value: number }
  imageryPaper: { value: Color }
}

export const imageryUniforms = (): ImageryUniforms => ({
  imageryInset: { value: null },
  imageryInsetOn: { value: 0 },
  imageryBrightness: { value: 1 },
  imagerySaturation: { value: 1 },
  imageryContrast: { value: 1 },
  imageryTransparency: { value: 0 },
  imageryPaper: { value: PAPER.clone() },
})

/**
 * Patch the terrain material that shows the base image as its `map` (ADR-0046 §11–12):
 * where the inset's UVs fall inside it, the sharper inset replaces the base; saturation, contrast,
 * brightness and transparency then apply to the image only, live, from the uniforms (no recompile
 * per change). Transparency fades the image into the plain ground, so at 100 % the site looks as
 * it does without imagery; buildings and shadows are untouched.
 * Both textures are always sampled, so mip selection stays defined at the inset's edge.
 */
export function patchImageryShader(shader: WebGLProgramParametersWithUniforms, uniforms: ImageryUniforms) {
  Object.assign(shader.uniforms, uniforms)
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec2 insetUv;\nvarying vec2 vInsetUv;')
    .replace('#include <uv_vertex>', '#include <uv_vertex>\n\tvInsetUv = insetUv;')
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', [
      '#include <common>',
      'uniform sampler2D imageryInset;',
      'uniform float imageryInsetOn;',
      'uniform float imageryBrightness;',
      'uniform float imagerySaturation;',
      'uniform float imageryContrast;',
      'uniform float imageryTransparency;',
      'uniform vec3 imageryPaper;',
      'varying vec2 vInsetUv;',
    ].join('\n'))
    .replace('#include <map_fragment>', `
	vec4 imageryBase = texture2D( map, vMapUv );
	vec4 imageryFine = texture2D( imageryInset, vInsetUv );
	vec2 imageryInside = step( vec2( 0.0 ), vInsetUv ) * step( vInsetUv, vec2( 1.0 ) );
	vec4 imageryColor = mix( imageryBase, imageryFine, imageryInsetOn * imageryInside.x * imageryInside.y );
	float imageryLuma = dot( imageryColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
	vec3 imageryRgb = max( mix( vec3( imageryLuma ), imageryColor.rgb, imagerySaturation ), 0.0 );
	// Contrast about mid-grey in display space, where an even step looks even; 100 % is exact.
	vec3 imageryDisplay = ( pow( imageryRgb, vec3( 1.0 / 2.2 ) ) - 0.5 ) * imageryContrast + 0.5;
	imageryRgb = min( pow( clamp( imageryDisplay, 0.0, 1.0 ), vec3( 2.2 ) ) * imageryBrightness, 1.0 );
	imageryColor.rgb = mix( imageryRgb, imageryPaper, imageryTransparency );
	diffuseColor *= imageryColor;
`)
}
