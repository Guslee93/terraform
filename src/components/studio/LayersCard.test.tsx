import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { DEFAULT_IMAGERY_LOOK, type ImageryLook } from '../../scene/imageryShader'
import type { SceneLayers } from '../../scene/ViewportCanvas'
import { LayersCard } from './LayersCard'

const layers: SceneLayers = { terrain: true, ground: true, context: true, streets: true, trees: true, parcels: false }

function Harness() {
  const [look, setLook] = useState<ImageryLook>(DEFAULT_IMAGERY_LOOK)
  return <LayersCard manifest={null} layers={layers} onToggleLayer={() => {}} imagery={{ look, onChange: setLook }} />
}

describe('satellite image controls (ADR-0046 §12)', () => {
  it('are absent while no satellite image is on screen', () => {
    render(<LayersCard manifest={null} layers={layers} onToggleLayer={() => {}} />)
    expect(screen.queryByRole('slider', { name: 'Brightness' })).toBeNull()
  })

  it('change brightness, contrast, saturation and transparency, and reset all four', async () => {
    render(<Harness />)
    const sliders = {
      Brightness: ['100', '120'],
      Contrast: ['100', '130'],
      Saturation: ['100', '40'],
      Transparency: ['0', '60'],
    } as const
    for (const [name, [start]] of Object.entries(sliders)) expect(screen.getByRole('slider', { name })).toHaveValue(start)
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull()

    for (const [name, [, moved]] of Object.entries(sliders)) {
      fireEvent.change(screen.getByRole('slider', { name }), { target: { value: moved } })
      expect(screen.getByRole('slider', { name })).toHaveAttribute('aria-valuetext', `${moved} %`)
    }

    await userEvent.click(screen.getByRole('button', { name: 'Reset' }))
    for (const [name, [start]] of Object.entries(sliders)) expect(screen.getByRole('slider', { name })).toHaveValue(start)
  })
})
