import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { api } from './api'
import { Modal, PlaceSearch } from './dialogs'
import { canEdit, cityForDay as cityOnDate, dayDate, formatRange } from './trip'
import type { City, Trip } from './types'

/** The city a given day falls in (dates, else the first flexible city, else the first) — used to bias place search. */
export const cityForDay = (trip: Trip, dayIndex: number | null): City | undefined =>
  dayIndex == null
    ? trip.cities.find((c) => c.lat != null)
    : cityOnDate(trip.cities, dayDate(trip, dayIndex))

type Draft = { name: string; lat: number | null; lng: number | null; startDate: string | null; endDate: string | null; locked: boolean }
const body = (c: City, over: Partial<Draft> = {}): Draft => ({
  name: c.name, lat: c.lat, lng: c.lng, startDate: c.startDate, endDate: c.endDate, locked: c.locked, ...over,
})

/** Client-side mirror of the obvious rules; the server stays the authority and its errors are shown too. */
function checkDates(trip: Trip, d: Draft, others: City[]): string | null {
  if (!d.startDate && !d.endDate) return d.locked ? 'Fixed cities need dates.' : null
  if (!d.startDate || !d.endDate) return 'Give both a start and an end date, or neither.'
  if (d.endDate < d.startDate) return 'The end date is before the start date.'
  if (d.startDate < trip.startDate || d.endDate > trip.endDate) return `Dates must be within the trip (${formatRange(trip.startDate, trip.endDate)}).`
  const clash = others.find((o) => o.startDate && o.endDate && o.startDate <= d.endDate! && d.startDate! <= o.endDate)
  return clash ? `Overlaps ${clash.name} (${formatRange(clash.startDate!, clash.endDate!)}).` : null
}

function CityForm({ trip, city, onDone, onCancel }: { trip: Trip; city: City | null; onDone: () => void; onCancel: () => void }) {
  const qc = useQueryClient()
  const [place, setPlace] = useState<{ lat: number | null; lng: number | null; name: string } | null>(
    city ? { name: city.name, lat: city.lat, lng: city.lng } : null)
  const [problem, setProblem] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: (d: Draft) => api(`/api/trips/${trip.id}/cities${city ? `/${city.id}` : ''}`, { method: city ? 'PUT' : 'POST', body: d }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['trip', trip.id] }); onDone() },
  })
  const bias = cityForDay(trip, null)

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const d: Draft = {
      name: place?.name.trim() ?? '', lat: place?.lat ?? null, lng: place?.lng ?? null,
      startDate: String(f.get('start') || '') || null, endDate: String(f.get('end') || '') || null, locked: f.get('locked') === 'on',
    }
    const bad = checkDates(trip, d, trip.cities.filter((c) => c.id !== city?.id))
    setProblem(bad)
    if (!bad) save.mutate(d)
  }

  return (
    <form onSubmit={submit} className="cities-form">
      <PlaceSearch label="City" bias={bias} initial={city?.name ?? ''} required
        onPick={(p, text) => setPlace(p ? { name: p.name, lat: p.lat ?? null, lng: p.lng ?? null } : { name: text, lat: null, lng: null })} />
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <label className="field" style={{ flex: 1 }}>Arrive
          <input name="start" type="date" defaultValue={city?.startDate ?? ''} /></label>
        <label className="field" style={{ flex: 1 }}>Leave
          <input name="end" type="date" defaultValue={city?.endDate ?? ''} /></label>
      </div>
      <label className="row" style={{ gap: 8, fontSize: 14 }}>
        <input name="locked" type="checkbox" defaultChecked={city?.locked ?? false} /> Fixed dates (the assistant won’t move them)
      </label>
      {(problem || save.error) && <div role="alert" className="error">{problem ?? (save.error as Error).message}</div>}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancel</button>
        <button className="btn btn-primary" disabled={save.isPending}>{city ? 'Save' : 'Add City'}</button>
      </div>
    </form>
  )
}

function CityRow({ trip, city, editable, onEdit }: { trip: Trip; city: City; editable: boolean; onEdit: () => void }) {
  const qc = useQueryClient()
  const done = () => qc.invalidateQueries({ queryKey: ['trip', trip.id] })
  const lock = useMutation({
    mutationFn: (locked: boolean) => api(`/api/trips/${trip.id}/cities/${city.id}`, { method: 'PUT', body: body(city, { locked }) }),
    onSuccess: done,
  })
  const remove = useMutation({ mutationFn: () => api(`/api/trips/${trip.id}/cities/${city.id}`, { method: 'DELETE' }), onSuccess: done })
  const err = lock.error ?? remove.error
  return (
    <li className="cities-row">
      <span className="cities-name">{city.name}</span>
      <span className="muted">{city.startDate && city.endDate ? formatRange(city.startDate, city.endDate) : 'Flexible'}</span>
      {editable ? (
        <>
          <label className="row" style={{ gap: 6, fontSize: 13 }}>
            <input type="checkbox" checked={city.locked} disabled={lock.isPending} aria-label={`Fixed dates for ${city.name}`}
              onChange={(e) => lock.mutate(e.target.checked)} /> Fixed
          </label>
          <button className="btn btn-ghost btn-soft" aria-label={`Edit ${city.name}`} onClick={onEdit}>Edit</button>
          <button className="btn btn-ghost btn-soft" aria-label={`Remove ${city.name}`} disabled={remove.isPending}
            onClick={() => { if (confirm(`Remove ${city.name} from this trip?`)) remove.mutate() }}>Remove</button>
        </>
      ) : city.locked && <span className="muted">Fixed</span>}
      {err && <div role="alert" className="error" style={{ flexBasis: '100%' }}>{(err as Error).message}</div>}
    </li>
  )
}

export function CitiesDialog({ trip, onClose }: { trip: Trip; onClose: () => void }) {
  const editable = canEdit(trip)
  const [editing, setEditing] = useState<City | 'new' | null>(null)
  const stop = () => setEditing(null)
  return (
    <Modal title="Cities" onClose={onClose}>
      {trip.cities.length === 0 && <p className="muted" style={{ margin: 0 }}>No cities yet.</p>}
      <ul className="cities-list" aria-label="Cities">
        {trip.cities.map((c) => <CityRow key={c.id} trip={trip} city={c} editable={editable} onEdit={() => setEditing(c)} />)}
      </ul>
      {editable && (editing
        ? <CityForm key={editing === 'new' ? 'new' : editing.id} trip={trip} city={editing === 'new' ? null : editing} onDone={stop} onCancel={stop} />
        : <div><button className="btn btn-soft" onClick={() => setEditing('new')}>+ Add city</button></div>)}
    </Modal>
  )
}

/** Header entry point: opens the dialog (editors can change cities, viewers just read). */
export function CitiesButton({ trip }: { trip: Trip }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button className="btn btn-soft" onClick={() => setOpen(true)}>{canEdit(trip) ? 'Cities' : 'View cities'}</button>
      {open && <CitiesDialog trip={trip} onClose={() => setOpen(false)} />}
    </>
  )
}
