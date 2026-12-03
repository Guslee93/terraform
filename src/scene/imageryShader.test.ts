import { ShaderLib } from 'three'
import { describe, expect, it } from 'vitest'
import { imageryUniforms, patchImageryShader, patchLookShader } from './imageryShader'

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
    expect(shader.fragmentShader).toContain('mix( imageryLook( imageryColor.rgb ), imageryPaper, imageryTransparency )')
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

describe('tree look patch (ADR-0050 §6)', () => {
  // The trees use PointsMaterial (ShaderLib.points): if a chunk is renamed this fails instead.
  const shader = { uniforms: {}, vertexShader: ShaderLib.points.vertexShader, fragmentShader: ShaderLib.points.fragmentShader }
  const uniforms = imageryUniforms()
  patchLookShader(shader as Parameters<typeof patchLookShader>[0], uniforms)

  it('runs the vertex colour through the same look as the image, without transparency', () => {
    expect(shader.fragmentShader).toContain('diffuseColor.rgb = imageryLook( diffuseColor.rgb );')
    expect(shader.fragmentShader).toContain('vec3 imageryLook( vec3 rgb )')
    expect(shader.fragmentShader).not.toContain('imageryTransparency')
    expect((shader.uniforms as Record<string, unknown>).imageryContrast).toBe(uniforms.imageryContrast)
  })
})
