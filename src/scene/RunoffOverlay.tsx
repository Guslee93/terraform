import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { DataTexture, DoubleSide, LinearFilter, MeshBasicMaterial, NearestFilter, RGBAFormat, type WebGLProgramParametersWithUniforms } from 'three'
import { RUNOFF_LEGEND, runoffClass, type Runoff } from '../features/analysis/runoff'
import type { TerrainData } from '../features/sites/package'
import { createTerrainGeometry, ROAD_LIFT } from './siteGeometry'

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

/**
 * The screening as three masks, one RGBA pixel per cell, north row first: R depressions, G flow
 * paths, B main flow paths (widened three cells, as in `runoffPixels`), each 0 or 255. Sampled with
 * linear filtering and cut at half, they give smooth vector-like outlines instead of square cells.
 * A main path is also a flow path and a flow path is drawn over a depression, so the classes nest.
 */
export function runoffMasks(runoff: Runoff): Uint8Array {
  const { cols, rows } = runoff
  const out = new Uint8Array(cols * rows * 4)
  for (let index = 0; index < cols * rows; index += 1) {
    const kind = runoffClass(runoff, index)
    if (kind === 0) continue
    if (kind === 1) out[index * 4] = 255
    if (kind >= 2) out[index * 4 + 1] = 255
    if (kind !== 3) continue
    out[index * 4 + 2] = 255
    const row = Math.floor(index / cols), col = index - row * cols
    for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      const r = row + dr, c = col + dc
      if (r >= 0 && c >= 0 && r < rows && c < cols && !runoff.building[r * cols + c]) { out[(r * cols + c) * 4 + 1] = 255; out[(r * cols + c) * 4 + 2] = 255 }
    }
  }
  return out
}

/** A data texture from north-first rows (a data texture's row 0 is v = 0, so rows are flipped here). */
function southFirstTexture(north: Uint8Array, cols: number, rows: number, filter: typeof LinearFilter | typeof NearestFilter): DataTexture {
  const south = new Uint8Array(north.length)
  const stride = cols * 4
  for (let row = 0; row < rows; row += 1) south.set(north.subarray(row * stride, (row + 1) * stride), (rows - 1 - row) * stride)
  const data = new DataTexture(south, cols, rows, RGBAFormat)
  data.magFilter = filter
  data.minFilter = filter
  data.needsUpdate = true
  return data
}

const hex = (colour: string) => [1, 3, 5].map((at) => (Number.parseInt(colour.slice(at, at + 2), 16) / 255).toFixed(4)).join(', ')

/** Height of the runoff drape over the ground: just clear of the road ribbons. */
export const WATER_ABOVE_ROADS_M = ROAD_LIFT + 0.05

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
 * The runoff screening draped on the terrain (ADR-0038) as smooth vector shapes stippled in three
 * blues, with light pulses running down the flow paths in the direction the water goes (ADR-0046). The pulse only shows direction: its speed and
 * spacing are fixed for legibility and carry no hydraulic meaning. With reduced motion the
 * pulses are off and the static screening remains.
 */
export function RunoffOverlay({ runoff, terrain }: { runoff: Runoff; terrain: TerrainData }) {
  const masks = useMemo(() => southFirstTexture(runoffMasks(runoff), runoff.cols, runoff.rows, LinearFilter), [runoff])
  // Nearest for the phase: it wraps from 255 to 0, and blending across the wrap would flash.
  const phase = useMemo(() => southFirstTexture(runoffFlowPhase(runoff), runoff.cols, runoff.rows, NearestFilter), [runoff])
  const geometry = useMemo(() => createTerrainGeometry(terrain), [terrain])
  const uniforms = useRef({
    flowPhase: { value: phase },
    flowTime: { value: 0 },
    flowStrength: { value: prefersReducedMotion() ? 0 : 1 },
    // Stipple dots per metre of ground; cells are 1 m.
    gridSize: { value: [runoff.cols, runoff.rows] as [number, number] },
  })
  uniforms.current.flowPhase.value = phase
  uniforms.current.gridSize.value = [runoff.cols, runoff.rows]

  const material = useMemo(() => {
    const [low, mid, high] = RUNOFF_LEGEND
    const next = new MeshBasicMaterial({ map: masks, transparent: true, depthWrite: false, side: DoubleSide, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2 })
    next.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
      Object.assign(shader.uniforms, uniforms.current)
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
uniform sampler2D flowPhase;
uniform float flowTime;
uniform float flowStrength;
uniform vec2 gridSize;
float stippleHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
// Ink coverage of a stipple at this density: fine dots on a jittered grid, five per metre.
float stipple(vec2 ground, float density) {
  vec2 cell = floor(ground * 5.0);
  vec2 local = fract(ground * 5.0) - 0.5;
  vec2 jitter = vec2(stippleHash(cell), stippleHash(cell + 17.0)) - 0.5;
  float on = step(stippleHash(cell + 41.0), density);
  float spot = 1.0 - smoothstep(0.16, 0.26, length(local - jitter * 0.5));
  return on * spot;
}
// A mask cut at half with a one-pixel soft edge: a smooth outline from the cell raster.
float cut(float value) { float w = max(fwidth(value), 1e-4); return smoothstep(0.5 - w, 0.5 + w, value); }
float rim(float value) { float w = max(fwidth(value), 1e-4); return 1.0 - smoothstep(0.0, 1.5 * w, abs(value - 0.5)); }`)
        .replace('#include <map_fragment>', `
  vec4 mask = texture2D(map, vMapUv);
  vec2 ground = vMapUv * gridSize;
  float lowIn = cut(max(mask.r, mask.g));
  float midIn = cut(mask.g);
  float highIn = cut(mask.b);
  // Each class is a tonal wash (the floor of max()) with a stipple at its own density on top;
  // a darker class covers the lighter one.
  vec3 colour = vec3(0.0);
  float ink = 0.0;
  float lowInk = lowIn * max(stipple(ground, ${low.stipple.toFixed(2)}), 0.32);
  colour = vec3(${hex(low.colour)}); ink = lowInk;
  float midInk = midIn * max(stipple(ground, ${mid.stipple.toFixed(2)}), 0.62);
  colour = mix(colour, vec3(${hex(mid.colour)}), midIn); ink = mix(ink, midInk, midIn);
  colour = mix(colour, vec3(${hex(high.colour)}), highIn); ink = mix(ink, 1.0, highIn);
  // A crisp outline round each shape, as on a drawn plan.
  float line = max(rim(max(mask.r, mask.g)), rim(mask.g) * 0.8);
  colour = mix(colour, vec3(${hex(high.colour)}), line * (1.0 - highIn));
  ink = max(ink, line * 0.9);
  {
    vec4 cell = texture2D(flowPhase, vMapUv);
    // Subtracting time moves a crest towards smaller path lengths: downstream.
    float w = fract(cell.r - flowTime);
    float head = smoothstep(0.0, 0.08, w) * pow(1.0 - w, 5.0);
    float pulse = head * cell.g * flowStrength * midIn;
    colour = mix(colour, vec3(0.86, 0.94, 1.0), pulse * 0.9);
    ink = max(ink, pulse);
  }
  if (ink < 0.01) discard;
  diffuseColor = vec4(colour, ink * opacity);`)
    }
    next.customProgramCacheKey = () => 'runoff-vector-stipple'
    return next
  }, [masks])

  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => () => phase.dispose(), [phase])
  useEffect(() => () => { masks.dispose(); material.dispose() }, [masks, material])

  useFrame((_, delta) => {
    const u = uniforms.current
    if (u.flowStrength.value === 0) return
    u.flowTime.value = (u.flowTime.value + (delta * FLOW_PULSE_SPEED_M_S) / FLOW_PULSE_SPACING_M) % 1
  })

  // Lifted just above the road ribbons (which sit ROAD_LIFT over the ground) so water reads on top
  // of the streets; buildings still hide it, since depth testing stays on.
  return <mesh geometry={geometry} material={material} raycast={() => null} renderOrder={2} position={[0, WATER_ABOVE_ROADS_M, 0]} />
}
