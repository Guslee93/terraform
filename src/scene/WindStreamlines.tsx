import { Line } from '@react-three/drei'
import { useMemo, useState } from 'react'
import { Color } from 'three'
import type { FlowResult } from '../features/analysis/flowRunner'
import type { FootprintBuilding } from '../features/analysis/grid'
import { traceStreamlines, type WindCircle } from '../features/analysis/streamlines'
import { traceStreamlines3D } from '../features/analysis/streamlines3d'
import { enuToThreeXyz, type ThreeVec3 } from '../lib/coordinates'

const SLOW = new Color('#1E3A8A') // Forma-like: deep blue (slow) → violet (fast)
const FAST = new Color('#7B2FD1')
const colourFor = (ratio: number) => SLOW.clone().lerp(FAST, Math.min(1, Math.max(0, (ratio - 0.3) / 1.3)))

/**
 * Streamlines. `heightM: null` = 3D (rise over roofs / round towers, needs `flow.slices`);
 * a number = flat lines in that slice at that height. Falls back to the ground field at 1.5 m.
 */
export function WindStreamlines({ flow, circle, heightAt, heightM = null, opacity = 0.8, buildings = [] }: {
  flow: FlowResult
  circle: WindCircle
  heightAt: (east: number, north: number) => number
  heightM?: number | null
  opacity?: number
  buildings?: readonly FootprintBuilding[]
}) {
  const { centre, radius } = circle
  // 3D lines need the whole stack: a partial one samples a slice below the line, whose obstacles
  // end lines that pass well above the roofs. At 2 m the ground field itself is drawn, since only
  // it carries the downwash rule (the 2 m slice is the field as solved).
  const threeD = heightM === null && !!flow.slices && flow.slices.length >= 2
  const slice = threeD || heightM === null || heightM <= 2 ? undefined : flow.slices?.find((s) => s.z === heightM)
  // Each new slice the worker posts is a new `flow`; the lines only change when the field they
  // trace does, so the trace (~50 ms on the main thread) is keyed on that, not on every post.
  const key = `${flow.id}|${flow.settled}|${threeD ? flow.slicesComplete : slice?.z ?? 'ground'}`
  const [traced, setTraced] = useState({ key, flow, slice })
  if (traced.key !== key) setTraced({ key, flow, slice })
  const segments = useMemo(() => {
    const { flow, slice } = traced
    const points: ThreeVec3[] = []
    const colours: [number, number, number][] = []
    const push = (x: number, y: number, z: number, ratio: number) => {
      points.push(enuToThreeXyz([x, y, heightAt(x, y) + z]))
      const c = colourFor(ratio)
      colours.push([c.r, c.g, c.b])
    }
    if (threeD) {
      if (flow.slicesComplete && flow.slices) for (const line of traceStreamlines3D(flow.frame, flow.slices, buildings, radius)) {
        // Draw every other traced point (4 m segments): half the line segments, still smooth.
        for (let i = 2; i < line.points.length; i += 2) for (const j of [i - 2, i]) {
          const [x, y, z] = line.points[j]!
          push(x, y, z, line.speeds[j]!)
        }
      }
    } else {
      const field = slice ? { ...flow, velocity: slice.velocity, solid: slice.solid } : flow
      const lift = slice ? slice.z : 1.5
      for (const line of traceStreamlines(field, { centre, radius })) {
        for (let i = 1; i < line.points.length; i++) for (const j of [i - 1, i]) {
          const [x, y] = line.points[j]!
          push(x, y, lift, line.speeds[j]!)
        }
      }
    }
    return { points, colours }
  }, [traced, threeD, centre, radius, heightAt, buildings])

  if (segments.points.length < 2) return null
  return (
    <Line
      points={segments.points}
      vertexColors={segments.colours}
      segments
      lineWidth={1.2}
      transparent
      opacity={opacity}
      depthWrite={false}
      raycast={() => null}
      renderOrder={3}
    />
  )
}
