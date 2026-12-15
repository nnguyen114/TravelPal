import { LngLatBounds, Map as MapLibre, Marker, NavigationControl, setWorkerUrl, type GeoJSONSource } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'

// MapLibre looks for its worker next to its own bundle, where production builds don't put it. Importing the file
// with ?url makes Vite ship it, and this points MapLibre at it.
setWorkerUrl(workerUrl)
import { useEffect, useRef, useState } from 'react'
import type { Destination } from '../types'
import './TripMap.css'

/** home: where the day happens (its city), used when none of its places has a map location yet. */
type MapDay = { color: string; stops: Destination[]; home?: [number, number] }
type Props = { days: MapDay[]; activeDay: number | null; selectedId: string | null; onSelect: (id: string) => void; center?: [number, number] }

// ponytail: OpenFreeMap tiles are free and keyless; move to a paid tile provider (MapTiler etc.) if we need an SLA.
const STYLE = 'https://tiles.openfreemap.org/styles/liberty'

type Entry = { marker: Marker; btn: HTMLButtonElement; el: HTMLDivElement; lng: number; lat: number }

const reduceMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** Geographic context and visit order only. Lines connect stops in order; they are not routes. */
export function TripMap({ days, activeDay, selectedId, onSelect, center }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const map = useRef<MapLibre | null>(null)
  const markers = useRef(new Map<string, Entry>())
  const loaded = useRef(false)
  const routeSig = useRef('')
  const framedDay = useRef<number | null | undefined>(undefined) // undefined: never framed
  const [failed, setFailed] = useState(false)
  const latest = useRef({ days, activeDay, selectedId, onSelect })
  latest.current = { days, activeDay, selectedId, onSelect }

  /** Fit the active day (or everything). Only called for deliberate navigation: first load, day change, Recenter. */
  function frame(): boolean {
    const m = map.current
    const { days, activeDay } = latest.current
    if (!m || !loaded.current) return false
    const bounds = new LngLatBounds()
    days.forEach((day, i) => {
      if (activeDay === null || activeDay === i) day.stops.forEach((s) => { if (s.lat != null && s.lng != null) bounds.extend([s.lng, s.lat]) })
    })
    const duration = reduceMotion() ? 0 : 400
    const home = activeDay === null ? undefined : days[activeDay]?.home
    if (!bounds.isEmpty()) m.fitBounds(bounds, { padding: { top: 50, left: 50, right: 50, bottom: 100 }, maxZoom: 15, duration })
    else if (home) m.flyTo({ center: home, zoom: 10, duration }) // nothing to frame: at least show the right place
    else return false
    return true
  }

  /** Reconcile markers and route data with the props, touching only what changed. */
  function sync() {
    const m = map.current
    if (!m || !loaded.current) return
    const { days, activeDay, selectedId } = latest.current
    const seen = new Set<string>()
    const features: GeoJSON.Feature[] = []
    days.forEach((day, i) => {
      const active = activeDay === null || activeDay === i
      const pts = day.stops.filter((s) => s.lat != null && s.lng != null)
      if (pts.length > 1) {
        features.push({
          type: 'Feature', properties: { color: day.color, opacity: active ? 1 : 0.25 },
          geometry: { type: 'LineString', coordinates: pts.map((s) => [s.lng!, s.lat!]) },
        })
      }
      pts.forEach((s) => {
        seen.add(s.id)
        let e = markers.current.get(s.id)
        if (!e) {
          // MapLibre owns the marker element's transform, so style an inner button.
          const el = document.createElement('div')
          const btn = document.createElement('button')
          btn.className = 'map-marker'
          btn.addEventListener('click', (ev) => { ev.stopPropagation(); latest.current.onSelect(s.id) })
          el.append(btn)
          e = { marker: new Marker({ element: el }).setLngLat([s.lng!, s.lat!]).addTo(m), btn, el, lng: s.lng!, lat: s.lat! }
          markers.current.set(s.id, e)
        }
        if (e.lng !== s.lng || e.lat !== s.lat) { e.marker.setLngLat([s.lng!, s.lat!]); e.lng = s.lng!; e.lat = s.lat! }
        const label = `Day ${i + 1}: ${s.name}`
        const n = String(day.stops.indexOf(s) + 1)
        if (e.btn.textContent !== n) e.btn.textContent = n
        if (e.btn.getAttribute('aria-label') !== label) e.btn.setAttribute('aria-label', label)
        if (e.btn.style.background !== day.color) e.btn.style.background = day.color
        e.btn.classList.toggle('is-selected', s.id === selectedId)
        e.btn.classList.toggle('is-dimmed', !active)
        e.el.style.zIndex = s.id === selectedId ? '3' : active ? '2' : '1'
      })
    })
    markers.current.forEach((e, id) => { if (!seen.has(id)) { e.marker.remove(); markers.current.delete(id) } })
    const sig = JSON.stringify(features)
    if (sig !== routeSig.current) {
      routeSig.current = sig
      ;(m.getSource('routes') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features })
    }
  }

  useEffect(() => {
    const mk = markers.current
    let m: MapLibre
    try {
      m = new MapLibre({ container: box.current!, style: STYLE, center: center ?? [0, 20], zoom: center ? 11 : 1.5, attributionControl: { compact: true } })
      m.addControl(new NavigationControl({ showCompass: false }), 'top-right')
    } catch {
      setFailed(true) // e.g. no WebGL
      return
    }
    // 'style.load' (not 'load', which waits for every tile) is all the route layer needs.
    m.on('style.load', () => {
      m.addSource('routes', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
      m.addLayer({
        id: 'routes', type: 'line', source: 'routes', layout: { 'line-cap': 'round' },
        paint: { 'line-color': ['get', 'color'], 'line-width': 4, 'line-opacity': ['get', 'opacity'], 'line-dasharray': [0.5, 2] },
      })
      loaded.current = true
      sync()
      if (frame()) framedDay.current = latest.current.activeDay
    })
    // Tile hiccups later are fine; an error before the style loads means there is no map at all.
    m.on('error', () => { if (!loaded.current) setFailed(true) })
    map.current = m
    return () => { loaded.current = false; mk.clear(); routeSig.current = ''; framedDay.current = undefined; map.current = null; m.remove() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Data: incremental, never moves the camera.
  useEffect(sync, [days, activeDay, selectedId])

  // Camera: only on deliberate navigation (active day change), or once data first has something to frame.
  useEffect(() => {
    if (framedDay.current === activeDay) return
    if (frame()) framedDay.current = activeDay
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days, activeDay])

  // Selection only highlights; pan just far enough if the marker is off-screen.
  useEffect(() => {
    const m = map.current
    const e = selectedId ? markers.current.get(selectedId) : undefined
    if (!m || !e) return
    if (!m.getBounds().contains([e.lng, e.lat])) m.easeTo({ center: [e.lng, e.lat], duration: reduceMotion() ? 0 : 300 })
  }, [selectedId])

  if (failed) return <div className="map-failed" role="status">Map unavailable. The itinerary still works.</div>

  const shown = activeDay === null ? null : days[activeDay]
  const unmapped = shown && shown.stops.length > 0 && !shown.stops.some((s) => s.lat != null && s.lng != null)
  return (
    <>
      <div ref={box} style={{ position: 'absolute', inset: 0 }} role="region" aria-label="Trip map" />
      <button type="button" className="map-recenter" aria-label="Recenter map" onClick={() => frame()}>Recenter</button>
      {unmapped && (
        <div className="map-empty" role="status">
          Day {activeDay! + 1}'s places aren't on the map yet. Open one and search for it to place it.
        </div>
      )}
    </>
  )
}
