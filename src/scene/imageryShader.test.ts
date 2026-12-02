import { ShaderLib } from 'three'
import { describe, expect, it } from 'vitest'
import { imageryUniforms, patchImageryShader } from './imageryShader'

describe('imagery shader patch (ADR-0046 §11–12)', () => {
  // The terrain uses MeshStandardMaterial, whose program is ShaderLib.standard. If a three upgrade
  // renames a chunk, the patch would silently do nothing; this fails instead.
  const shader = { uniforms: {}, vertexShader: ShaderLib.standard.vertexShader, fragmentShader: ShaderLib.standard.fragmentShader }
  const uniforms = imageryUniforms()
  patchImageryShader(shader as Parameters<typeof patchImageryShader>[0], uniforms)

  it('passes the inset UVs from the vertex to the fragment shader', () => {
    expect(shader.vertexShader).toContain('attribute vec2 insetUv;')
    expect(shader.vertexShader).toContain('vInsetUv = insetUv;')
    expect(shader.fragmentShader).toContain('varying vec2 vInsetUv;')
  })

  it('replaces the map lookup with the inset and every look control', () => {
    expect(shader.fragmentShader).not.toContain('#include <map_fragment>')
    expect(shader.fragmentShader).toContain('texture2D( imageryInset, vInsetUv )')
    for (const name of ['imageryBrightness', 'imagerySaturation', 'imageryContrast', 'imageryTransparency', 'imageryPaper']) {
      expect(shader.fragmentShader).toContain(`uniform ${name === 'imageryPaper' ? 'vec3' : 'float'} ${name};`)
    }
    expect(shader.fragmentShader).toContain('mix( imageryRgb, imageryPaper, imageryTransparency )')
  })

  it('fades a fully transparent image into the plain ground colour', () => {
    // The paper is the plain ground's own tint, so 100 % looks like the site without imagery.
    expect(uniforms.imageryPaper.value.getHexString()).not.toBe('ffffff')
    expect(uniforms.imageryTransparency.value).toBe(0)
    expect(uniforms.imageryContrast.value).toBe(1)
  })

  it('shares the uniform objects, so a slider change reaches the GPU without a recompile', () => {
    expect((shader.uniforms as Record<string, unknown>).imageryBrightness).toBe(uniforms.imageryBrightness)
  })
})
