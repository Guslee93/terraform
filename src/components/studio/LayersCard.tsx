import type { SiteManifest } from '../../features/sites/manifest'
import type { SceneLayers } from '../../scene/ViewportCanvas'
import { DEFAULT_IMAGERY_LOOK, IMAGERY_LOOK_RANGE, type ImageryLook } from '../../scene/imageryShader'
import { checkboxClass, labelClass, rangeClass, textButtonSmClass } from '../ui/controls'

const LAYER_ROWS: ReadonlyArray<{
  id: keyof SceneLayers
  label: string
  /** Optional package file the row depends on; the row is hidden when the package lacks it. */
  asset?: 'roads' | 'trees' | 'landcover' | 'parcels'
  /** What the layer is not: stated where the layer is switched (feasibility 09 §5). */
  note?: string
}> = [
  { id: 'terrain', label: 'Terrain' },
  { id: 'ground', label: 'Land cover', asset: 'landcover' },
  { id: 'context', label: 'Context buildings' },
  { id: 'streets', label: 'Streets', asset: 'roads' },
  { id: 'trees', label: 'Trees', asset: 'trees', note: 'Trees are shown, not analysed' },
  { id: 'parcels', label: 'Parcels', asset: 'parcels', note: 'Eiendomskart — not a surveyed boundary' },
]

/** The scene layers in the inspector. */
export function LayersCard({ manifest, layers, onToggleLayer, notes = {}, imagery }: {
  /** Per-site notes for a row, such as where the context heights come from (ADR-0033). */
  notes?: Partial<Record<keyof SceneLayers, string>>
  manifest: SiteManifest | null
  layers: SceneLayers
  onToggleLayer: (layer: keyof SceneLayers) => void
  /** The satellite image's look; present only while the image is on screen (ADR-0046 §12). */
  imagery?: { look: ImageryLook; onChange: (look: ImageryLook) => void }
}) {
  const on = LAYER_ROWS.filter((row) => !row.asset || manifest?.assetPaths[row.asset])
  return (
    <div>
          {on.map((row) => (
            <label key={row.id} className="flex min-h-8 cursor-pointer items-center justify-between gap-3 text-body-sm text-ink">
              <span>{row.label}{(notes[row.id] ?? row.note) && <span className="block text-caption text-ink-secondary">{notes[row.id] ?? row.note}</span>}</span>
              <input type="checkbox" checked={layers[row.id]} onChange={() => onToggleLayer(row.id)} className={checkboxClass} />
            </label>
          ))}
          {imagery && <ImageryLookControls {...imagery} />}
    </div>
  )
}

const LOOK_LABELS: Record<keyof ImageryLook, string> = { brightness: 'Brightness', contrast: 'Contrast', saturation: 'Saturation', transparency: 'Transparency' }

function ImageryLookControls({ look, onChange }: { look: ImageryLook; onChange: (look: ImageryLook) => void }) {
  const changed = (Object.keys(DEFAULT_IMAGERY_LOOK) as (keyof ImageryLook)[]).some((key) => look[key] !== DEFAULT_IMAGERY_LOOK[key])
  return (
    <fieldset className="mt-3 border-t border-card-line pt-3">
      <legend className="sr-only">Satellite image</legend>
      <div className="flex items-baseline justify-between gap-3">
        <p aria-hidden="true" className="text-body-sm text-ink">Satellite image</p>
        {changed && <button type="button" onClick={() => onChange(DEFAULT_IMAGERY_LOOK)} className={textButtonSmClass}>Reset</button>}
      </div>
      {(Object.keys(LOOK_LABELS) as (keyof ImageryLook)[]).map((key) => {
        const percent = Math.round(look[key] * 100)
        const [min, max] = IMAGERY_LOOK_RANGE[key]
        return (
          <div key={key} className="mt-2">
            <div className="flex items-baseline justify-between gap-3">
              <label htmlFor={`imagery-${key}`} className={labelClass}>{LOOK_LABELS[key]}</label>
              <span className="text-body-sm tabular-nums text-ink">{percent} %</span>
            </div>
            <input id={`imagery-${key}`} type="range" min={min} max={max} step={5} value={percent}
              aria-valuetext={`${percent} %`}
              onChange={(event) => onChange({ ...look, [key]: Number(event.currentTarget.value) / 100 })}
              className={rangeClass} />
          </div>
        )
      })}
      <p className="mt-1 text-caption text-ink-secondary">On screen only. Exports leave the satellite image out.</p>
    </fieldset>
  )
}
