import { Effect, EffectAttribute } from 'postprocessing'
import { Color, Matrix4, Uniform, Vector4, type Camera, type WebGLRenderer, type WebGLRenderTarget } from 'three'
import type { MistFrame } from './siteGeometry'

/**
 * Mist around the plot (ADR-0048). Each pixel's surface is put back in the world from the depth
 * buffer; the further it lies outside the clear box around the plot, the more it fades into the
 * viewport colour, unevenly — low-frequency noise makes wisps and banks — and what stands high
 * above the ground pokes further out than the ground itself. Low cloud banks hang in the ring
 * too, marched along each view ray, so mist lies in front of buildings and not only on them. By
 * the outer edge of the ring the mist is solid, so the edge of the terrain block is never seen.
 * Runs in linear light before tone mapping, so solid mist matches the background exactly.
 * The wisps and banks drift slowly south (down the screen in plan); the ring itself stays put.
 * Reduced motion holds them still.
 */
const fragmentShader = /* glsl */ `
uniform mat4 mistProjInv;
uniform mat4 mistCamWorld;
uniform vec4 mistPlot; // centre x, centre z, half width, half depth of the clear box (m)
uniform float mistWidth; // from the clear box to solid mist (m)
uniform float mistBase; // lowest ground (m)
uniform vec3 mistColor;
uniform float mistDrift; // how far the wisps have drifted south (m)

float mistHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float mistNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(mistHash(i), mistHash(i + vec2(1.0, 0.0)), u.x),
             mix(mistHash(i + vec2(0.0, 1.0)), mistHash(i + vec2(1.0, 1.0)), u.x), u.y);
}

float mistFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int k = 0; k < 4; k++) { v += a * mistNoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return v / 0.9375;
}

// 0 at the clear box, 1 where the mist is solid; corners round off.
float mistReach(vec2 xz) {
  return length(max(abs(xz - mistPlot.xy) - mistPlot.zw, 0.0)) / mistWidth;
}

// Cloud banks: a layer of low, clumpy mist over the ring, densest at the ground.
const float CLOUD_TOP = 40.0; // m above the lowest ground
const int CLOUD_STEPS = 8;

float cloudDensity(vec3 p) {
  float reach = mistReach(p.xz);
  float ring = smoothstep(0.05, 0.4, reach) * (1.0 - smoothstep(0.85, 1.2, reach));
  if (ring <= 0.0) return 0.0;
  float h = max(p.y - mistBase, 0.0);
  float puffs = smoothstep(0.42, 0.72, mistFbm((p.xz - vec2(0.0, mistDrift)) / 55.0 + vec2(h / 25.0, 0.0)));
  return ring * puffs * exp(-h / 14.0);
}

// How much of the ray from the eye to the surface the cloud banks hide.
float cloudCover(vec3 eye, vec3 ray) {
  float tIn = 0.0;
  float tOut = 1.0;
  // Clip to the layer's height...
  if (abs(ray.y) > 1e-4) {
    float ta = (mistBase - eye.y) / ray.y;
    float tb = (mistBase + CLOUD_TOP - eye.y) / ray.y;
    tIn = max(tIn, min(ta, tb));
    tOut = min(tOut, max(ta, tb));
  } else if (eye.y < mistBase || eye.y > mistBase + CLOUD_TOP) {
    return 0.0;
  }
  // ...and to the ring's outer box, in plan.
  vec2 outer = mistPlot.zw + 1.2 * mistWidth;
  vec2 d = vec2(abs(ray.x) < 1e-6 ? 1e-6 : ray.x, abs(ray.z) < 1e-6 ? 1e-6 : ray.z);
  vec2 t0 = (mistPlot.xy - outer - eye.xz) / d;
  vec2 t1 = (mistPlot.xy + outer - eye.xz) / d;
  vec2 near = min(t0, t1);
  vec2 far = max(t0, t1);
  tIn = max(tIn, max(near.x, near.y));
  tOut = min(tOut, min(far.x, far.y));
  if (tOut <= tIn) return 0.0;
  float stepT = (tOut - tIn) / float(CLOUD_STEPS);
  // Interleaved gradient noise staggers the samples per pixel instead of banding.
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float sum = 0.0;
  for (int k = 0; k < CLOUD_STEPS; k++) sum += cloudDensity(eye + ray * (tIn + (float(k) + jitter) * stepT));
  return 1.0 - exp(-sum * length(ray) * stepT * 0.02);
}

void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  vec4 view = mistProjInv * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
  vec3 world = (mistCamWorld * vec4(view.xyz / view.w, 1.0)).xyz;
  float reach = mistReach(world.xz);
  // Banks and wisps, sheared with height so walls carry streaks; none inside the clear box.
  float wisps = (mistFbm((world.xz - vec2(0.0, mistDrift)) / 70.0 + world.y / 45.0) - 0.5) * 0.9 * smoothstep(0.0, 0.35, reach);
  // Lying mist: roofs stand out of it a little longer than the ground.
  float lift = clamp((world.y - mistBase) / 60.0, 0.0, 1.0) * 0.3;
  float mist = max(smoothstep(0.0, 1.0, reach + wisps - lift), smoothstep(0.85, 1.0, reach));
  vec3 eye = mistCamWorld[3].xyz;
  mist = 1.0 - (1.0 - mist) * (1.0 - cloudCover(eye, world - eye));
  outputColor = vec4(mix(inputColor.rgb, mistColor, mist), inputColor.a);
}
`

/** Metres per second the mist drifts south: slow enough to notice only by watching. */
const MIST_DRIFT_M_PER_S = 3.45
/**
 * How far the mist has drifted, kept outside the effect: the composer is rebuilt when the render
 * tier changes, and a fresh effect would otherwise send the clouds back to where they started.
 */
let driftM = 0
// One live MediaQueryList, read every frame; creating a new one per frame was needless garbage.
let motionQuery: MediaQueryList | null | undefined
const reducedMotion = () => {
  if (motionQuery === undefined) motionQuery = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null
  return motionQuery?.matches ?? false
}

export class PlotMistEffect extends Effect {
  private readonly camera: Camera
  private readonly projectionInverse: Matrix4
  private readonly cameraWorld: Matrix4

  constructor(camera: Camera, frame: MistFrame, color: string) {
    const projectionInverse = new Matrix4()
    const cameraWorld = new Matrix4()
    super('PlotMistEffect', fragmentShader, {
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map<string, Uniform>([
        ['mistProjInv', new Uniform(projectionInverse)],
        ['mistCamWorld', new Uniform(cameraWorld)],
        ['mistPlot', new Uniform(new Vector4(frame.x, frame.z, frame.halfX, frame.halfZ))],
        ['mistWidth', new Uniform(frame.width)],
        ['mistBase', new Uniform(frame.base)],
        ['mistColor', new Uniform(new Color(color))],
        ['mistDrift', new Uniform(driftM)],
      ]),
    })
    this.camera = camera
    this.projectionInverse = projectionInverse
    this.cameraWorld = cameraWorld
  }

  override update(_renderer: WebGLRenderer, _input: WebGLRenderTarget, deltaTime?: number) {
    // Scene +z is south. Capped step so a backgrounded tab does not jump the mist on return.
    if (!reducedMotion()) driftM += MIST_DRIFT_M_PER_S * Math.min(deltaTime ?? 0, 0.1)
    const drift = this.uniforms.get('mistDrift')
    if (drift) drift.value = driftM
    // The render pass has just drawn this frame, so the camera's matrices are current.
    this.projectionInverse.copy(this.camera.projectionMatrixInverse)
    this.cameraWorld.copy(this.camera.matrixWorld)
  }
}
