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

  it('change brightness and saturation, and reset both', async () => {
    render(<Harness />)
    const brightness = screen.getByRole('slider', { name: 'Brightness' })
    const saturation = screen.getByRole('slider', { name: 'Saturation' })
    expect(brightness).toHaveValue('100')
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull()

    fireEvent.change(brightness, { target: { value: '120' } })
    fireEvent.change(saturation, { target: { value: '40' } })
    expect(brightness).toHaveAttribute('aria-valuetext', '120 %')
    expect(saturation).toHaveAttribute('aria-valuetext', '40 %')

    await userEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(brightness).toHaveValue('100')
    expect(saturation).toHaveValue('100')
  })
})
