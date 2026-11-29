# ADR-0046 — Runoff screening drawn as stippled vectors, with animated flow direction

- **Status:** Accepted (2026-11-29, owner request: "add some animation for the water simulation")
- **Relates to:** ADR-0038 (runoff screening), ADR-0034 (draped textures)
- **Dependencies:** none added.

## Context

The Water card draws flow paths and depressions as a static drape. A static line does not show
which way water runs along it, and that is what a reader most often asks of a flow path.

## Decision

1. **The model gives each cell its path length to the outlet** (`Runoff.downstream`, metres along
   the D8 receivers to where the water leaves the tile). It is computed in `computeRunoff` in
   one pass over the cells, lowest first, and moves from the worker without copying. It is a
   length, not a time.
2. **The overlay runs light pulses down the flow paths.** A second texture holds each path cell's
   position in a repeating 14 m pulse (`runoffFlowPhase`), and the drape's material advances a
   time uniform, so each crest moves towards smaller path lengths: downstream. A main path's
   widened rim takes the phase of the cell it widens. Depressions do not animate.
3. **Claims.** The pulse shows direction only. Its speed (9 m of path per second) and spacing are
   chosen for legibility. The card says so: "The moving light shows which way water runs along
   each path. Its speed is for legibility, not a flow velocity." No velocity, depth, volume or
   time is shown or implied. The screening's existing claims (ADR-0038 §5) are unchanged.
4. **Reduced motion** turns the pulses off; the static screening remains.
5. **Drawing style** (owner references: a flood-extent plan in graded blues, and a stipple sheet
   fading from solid to sparse). The three classes are drawn as smooth outlined shapes instead of
   square cells: each class is a mask (`runoffMasks`), sampled with linear filtering and cut at
   half in the shader, with a thin outline. Each is a tonal wash with a stipple on top, its density
   rising with emphasis: depressions pale and sparse, flow paths mid-blue and denser, main paths
   solid ultramarine. The legend swatches are drawn the same way. Only the three existing classes
   are drawn: there are no return periods, depths or extents of a flood, and the labels say so as
   before (`runoff.test.ts` guards the wording).

## Consequences

- One extra RGBA texture per screening (one byte quad per cell) and a few shader lines. The
  frame loop already runs continuously, so there is no new render cost beyond the shader.
- Confluences show pulses from different branches arriving out of step, which is honest: their
  path lengths differ.

## Verification (2026-11-29)

- `runoff.test.ts`: on the synthetic valley the path length is 1 m per row to the north edge,
  it grows upstream, the south edge drains straight off the tile, the pulse phase repeats every
  spacing on the axis, the widened rim shares the axis phase, and hillside cells carry no pulse.
- Chromium (software GL) on Compact Infill: the pulses render and move between frames.
