import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { CanvasTexture, DataTexture, DoubleSide, MeshBasicMaterial, NearestFilter, RGBAFormat, SRGBColorSpace, type WebGLProgramParametersWithUniforms } from 'three'
import { RUNOFF_LEGEND, runoffClass, type Runoff } from '../features/analysis/runoff'
import type { TerrainData } from '../features/sites/package'
import { createTerrainGeometry } from './siteGeometry'

/**
 * RGBA bytes for the runoff screening, one pixel per raster cell, north row first: depressions as a
 * soft fill, flow paths as lines; a main flow path is drawn three cells wide so it reads at site scale.
 */
export function runoffPixels(runoff: Runoff): Uint8ClampedArray {
  const { cols, rows } = runoff
  const colours = RUNOFF_LEGEND.map((entry) => [1, 3, 5].map((at) => Number.parseInt(entry.colour.slice(at, at + 2), 16)) as [number, number, number])
  const pixels = new Uint8ClampedArray(cols * rows * 4)
  const paint = (index: number, kind: 1 | 2 | 3) => {
    const [r, g, b] = colours[kind - 1]!
    pixels.set([r, g, b, kind === 1 ? 170 : 255], index * 4)
  }
  const kinds = new Uint8Array(cols * rows)
  for (let index = 0; index < kinds.length; index += 1) kinds[index] = runoffClass(runoff, index)
  // Depressions first, then the paths over them, then the main paths widened over everything.
  for (const kind of [1, 2, 3] as const) {
    for (let index = 0; index < kinds.length; index += 1) {
      if (kinds[index] !== kind) continue
      paint(index, kind)
      if (kind !== 3) continue
      const row = Math.floor(index / cols), col = index - row * cols
      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const r = row + dr, c = col + dc
        if (r >= 0 && c >= 0 && r < rows && c < cols && !runoff.building[r * cols + c]) paint(r * cols + c, 3)
      }
    }
  }
  return pixels
}

function createRunoffTexture(runoff: Runoff): CanvasTexture | null {
  const canvas = document.createElement('canvas')
  canvas.width = runoff.cols
  canvas.height = runoff.rows
  const context = canvas.getContext('2d')
  if (!context) return null
  context.putImageData(new ImageData(runoffPixels(runoff) as Uint8ClampedArray<ArrayBuffer>, runoff.cols, runoff.rows), 0, 0)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

/** Metres between two pulses along a flow path. */
export const FLOW_PULSE_SPACING_M = 14
/** Path lengths a pulse travels per second: chosen to read, not a flow velocity. */
const FLOW_PULSE_SPEED_M_S = 9

/**
 * The animation's per-cell input, one RGBA pixel per raster cell, north row first:
 * R is where the cell sits in the repeating pulse (its path length to the outlet modulo the
 * spacing, 0–255), G is 255 on flow paths and 0 elsewhere. A main path's widened rim takes the
 * phase of the cell it widens, so the pulse keeps its width.
 */
export function runoffFlowPhase(runoff: Runoff, spacing = FLOW_PULSE_SPACING_M): Uint8Array {
  const { cols, rows } = runoff
  const out = new Uint8Array(cols * rows * 4)
  const phase = (index: number) => Math.round(((runoff.downstream[index]! / spacing) % 1) * 255) % 256
  for (const kind of [2, 3] as const) {
    for (let index = 0; index < cols * rows; index += 1) {
      if (runoffClass(runoff, index) !== kind) continue
      const value = phase(index)
      out[index * 4] = value
      out[index * 4 + 1] = 255
      if (kind !== 3) continue
      const row = Math.floor(index / cols), col = index - row * cols
      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const r = row + dr, c = col + dc
        const next = r * cols + c
        if (r < 0 || c < 0 || r >= rows || c >= cols || runoff.building[next] || runoffClass(runoff, next) === 3) continue
        out[next * 4] = value
        out[next * 4 + 1] = 255
      }
    }
  }
  return out
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * The runoff screening draped on the terrain (ADR-0038), with light pulses running down the flow
 * paths in the direction the water goes (ADR-0046). The pulse only shows direction: its speed and
 * spacing are fixed for legibility and carry no hydraulic meaning. With reduced motion the
 * pulses are off and the static screening remains.
 */
export function RunoffOverlay({ runoff, terrain }: { runoff: Runoff; terrain: TerrainData }) {
  const texture = useMemo(() => createRunoffTexture(runoff), [runoff])
  const phase = useMemo(() => {
    // Rows go south first here (a data texture's row 0 is v = 0), matching the flipped canvas
    // texture of the screening; flipping on upload is not reliable for typed arrays.
    const north = runoffFlowPhase(runoff)
    const south = new Uint8Array(north.length)
    const stride = runoff.cols * 4
    for (let row = 0; row < runoff.rows; row += 1) south.set(north.subarray(row * stride, (row + 1) * stride), (runoff.rows - 1 - row) * stride)
    const data = new DataTexture(south, runoff.cols, runoff.rows, RGBAFormat)
    // Nearest: the phase wraps from 255 to 0, and blending across the wrap would flash.
    data.magFilter = NearestFilter
    data.minFilter = NearestFilter
    data.needsUpdate = true
    return data
  }, [runoff])
  const geometry = useMemo(() => createTerrainGeometry(terrain), [terrain])
  const uniforms = useRef({ flowPhase: { value: phase }, flowTime: { value: 0 }, flowStrength: { value: prefersReducedMotion() ? 0 : 1 } })
  uniforms.current.flowPhase.value = phase

  const material = useMemo(() => {
    const next = new MeshBasicMaterial({ map: texture, transparent: true, opacity: 0.8, depthWrite: false, side: DoubleSide, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2 })
    next.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
      Object.assign(shader.uniforms, uniforms.current)
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D flowPhase;\nuniform float flowTime;\nuniform float flowStrength;')
        .replace('#include <map_fragment>', `#include <map_fragment>
  {
    vec4 cell = texture2D(flowPhase, vMapUv);
    // Subtracting time moves a crest towards smaller path lengths: downstream.
    float w = fract(cell.r - flowTime);
    float head = smoothstep(0.0, 0.08, w) * pow(1.0 - w, 5.0);
    float pulse = head * cell.g * flowStrength;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.93, 1.0), pulse * 0.9);
    diffuseColor.a = max(diffuseColor.a, pulse);
  }`)
    }
    next.customProgramCacheKey = () => 'runoff-flow'
    return next
  }, [texture])

  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => () => phase.dispose(), [phase])
  useEffect(() => () => { texture?.dispose(); material.dispose() }, [texture, material])

  useFrame((_, delta) => {
    const u = uniforms.current
    if (u.flowStrength.value === 0) return
    u.flowTime.value = (u.flowTime.value + (delta * FLOW_PULSE_SPEED_M_S) / FLOW_PULSE_SPACING_M) % 1
  })

  if (!texture) return null
  return <mesh geometry={geometry} material={material} raycast={() => null} renderOrder={2} />
}
