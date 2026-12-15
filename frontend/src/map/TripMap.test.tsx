import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ fail: false, handlers: {} as Record<string, () => void>, map: {} as Record<string, ReturnType<typeof vi.fn>>, markers: [] as unknown[] }))
vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}))
vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?url', () => ({ default: 'w.js' }))
vi.mock('maplibre-gl', () => ({
  setWorkerUrl: vi.fn(),
  NavigationControl: class {},
  LngLatBounds: class { n = 0; extend() { this.n++; return this } isEmpty() { return this.n === 0 } },
  Marker: class {
    o: { element: HTMLElement }
    constructor(o: { element: HTMLElement }) { this.o = o; h.markers.push(this) }
    setLngLat() { return this }
    addTo() { document.body.append(this.o.element); return this }
    remove() { this.o.element.remove() }
  },
  Map: class {
    constructor() {
      if (h.fail) throw new Error('no webgl')
      h.map = { fitBounds: vi.fn(), flyTo: vi.fn(), easeTo: vi.fn(), remove: vi.fn(), addSource: vi.fn(), addLayer: vi.fn(), addControl: vi.fn(), setData: vi.fn() }
      Object.assign(this, h.map)
    }
    on(ev: string, fn: () => void) { h.handlers[ev] = fn }
    getSource() { return { setData: h.map.setData } }
    getBounds() { return { contains: () => true } }
  },
}))

import { TripMap } from './TripMap'

const stop = (id: string, lng: number) => ({ id, name: id, lat: 1, lng }) as never
const mk = () => [{ color: '#f00', stops: [stop('a', 1), stop('b', 2)] }, { color: '#0f0', stops: [stop('c', 3)] }]
const noop = () => {}

describe('TripMap', () => {
  beforeEach(() => { h.fail = false; h.markers.length = 0 })

  it('selection does not move the camera or recreate markers; equal data keeps marker identity', () => {
    const { rerender } = render(<TripMap days={mk()} activeDay={0} selectedId={null} onSelect={noop} />)
    h.handlers['style.load']()
    expect(h.map.fitBounds).toHaveBeenCalledTimes(1)
    const before = h.markers.length
    const btn = document.querySelector('button[aria-label="Day 1: a"]')
    rerender(<TripMap days={mk()} activeDay={0} selectedId="a" onSelect={noop} />)
    expect(document.querySelector('button[aria-label="Day 1: a"]')).toBe(btn)
    expect(btn!.classList.contains('is-selected')).toBe(true)
    expect(h.markers.length).toBe(before)
    expect(h.map.fitBounds).toHaveBeenCalledTimes(1)
    expect(h.map.flyTo).not.toHaveBeenCalled()
  })

  it('frames once when the active day changes', () => {
    const { rerender } = render(<TripMap days={mk()} activeDay={0} selectedId={null} onSelect={noop} />)
    h.handlers['style.load']()
    rerender(<TripMap days={mk()} activeDay={1} selectedId={null} onSelect={noop} />)
    rerender(<TripMap days={mk()} activeDay={1} selectedId={null} onSelect={noop} />)
    expect(h.map.fitBounds).toHaveBeenCalledTimes(2)
  })

  it('shows a quiet message when the map cannot start', () => {
    h.fail = true
    const { getByText } = render(<TripMap days={mk()} activeDay={0} selectedId={null} onSelect={noop} />)
    expect(getByText('Map unavailable. The itinerary still works.')).toBeTruthy()
  })
})
