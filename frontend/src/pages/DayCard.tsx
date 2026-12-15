import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { CSSProperties } from 'react'
import { ApiError, api } from '../api'
import { LockIcon } from '../icons'
import { bestTime, canEdit, cityForDay, dayColor, dayDate, dayRows, formatDay, formatDuration, freeTime, sideEntries } from '../trip'
import { EntryList } from '../entries'
import type { Destination, Entry, Trip } from '../types'

function useReorder(trip: Trip) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ day, ids, expected }: { day: number; ids: string[]; expected: string[] }) =>
      api(`/api/trips/${trip.id}/days/${day}/order`, { method: 'PUT', body: { ids, expected } }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['destinations', trip.id] }),
  })
}

/** First meaningful part of an address: a leading bare house number ("16, Example Street, ...") is joined to the street. */
export function addressLabel(address: string | null | undefined): string | undefined {
  const [first, second] = (address ?? '').split(',').map((p) => p.trim())
  return first && /^\d+[a-z]?([-–/]\d+[a-z]?)?$/i.test(first) && second ? `${first} ${second}` : first || undefined
}

export function DayCard({ trip, index, stops, entries, prevEntries, allEntries, active, selectedId, onSelect, onAdd, onEdit, onOptimize, onFindMore }: {
  trip: Trip; index: number; stops: Destination[]; entries: Entry[]; prevEntries: Entry[]; allEntries: Entry[]; active: boolean; selectedId: string | null
  onSelect: (id: string) => void; onAdd: () => void; onEdit: (d: Destination) => void; onOptimize: () => void
  onFindMore: (free: string) => void
}) {
  const free = stops.length > 0 ? freeTime(stops, entries, prevEntries, { entries: allEntries, dayIndex: index }) : null
  const date = dayDate(trip, index)
  const color = dayColor(index)
  const reorder = useReorder(trip)
  const editable = canEdit(trip)

  function move(i: number, by: number) {
    const expected = stops.map((s) => s.id)
    const ids = [...expected]
    ;[ids[i], ids[i + by]] = [ids[i + by], ids[i]]
    reorder.mutate({ day: index, ids, expected })
  }

  const city = cityForDay(trip.cities, date)?.name
  if (stops.length === 0 && entries.length === 0) {
    // Long trips have many open days: keep them to one slim row each so the planned days stand out.
    return (
      <article className="card day-card day-empty" data-day={index} data-active={active} aria-labelledby={`day-${index}`} style={{ '--c': color } as CSSProperties}>
        <span className="dot" style={{ width: 10, height: 10, background: color }} aria-hidden="true" />
        <h2 id={`day-${index}`}>Day {index + 1}</h2>
        <span className="muted day-empty-date">{formatDay(date)}{city && ` · ${city}`}</span>
        <span className="muted day-empty-note">Nothing planned yet.</span>
        {editable && <button className="btn btn-soft" onClick={onAdd} aria-label={`Add a place to Day ${index + 1}`}>+ Add</button>}
      </article>
    )
  }

  return (
    <article className="card day-card" data-day={index} data-active={active} aria-labelledby={`day-${index}`} style={{ '--c': color } as CSSProperties}>
      <div className="spread">
        <div className="row">
          <span className="dot" style={{ width: 12, height: 12, background: color }} aria-hidden="true" />
          <h2 id={`day-${index}`} style={{ fontSize: 18, fontWeight: 800 }}>Day {index + 1}</h2>
          <span className="muted" style={{ fontSize: 14, fontWeight: 500 }}>{formatDay(date)} · {cityForDay(trip.cities, date)?.name}</span>
        </div>
        {stops.length > 0 && <span className="muted" style={{ fontSize: 13, fontWeight: 600 }}>{stops.length} {stops.length === 1 ? 'stop' : 'stops'}</span>}
      </div>
      <EntryList trip={trip} entries={sideEntries(entries)} date={date} />
      {reorder.error instanceof ApiError && reorder.error.status === 409 && (
        <div role="alert" className="error">Someone else reordered this day. Showing the latest.</div>
      )}
      <EntryList trip={trip} entries={[]} date={date} rows={dayRows(stops, entries)} renderStop={({ stop: s, index: i, outOfOrder }) => (
          <li key={s.id} className="stop" data-selected={s.id === selectedId} data-stop={s.id}>
            <span className="num" style={{ background: color }}>{i + 1}</span>
            <span style={{ width: 52, flex: 'none', fontSize: 14, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{s.startTime?.slice(0, 5) ?? '—'}{outOfOrder && <span className="pill pill-warn" title="This time was set before the stops were reordered" style={{ display: 'block', fontSize: 11 }}>time stale</span>}</span>
            <button className="stop-main" onClick={() => onSelect(s.id)} onDoubleClick={() => onEdit(s)}>
              <span style={{ display: 'block', fontSize: 15, fontWeight: 700 }}>{s.name}</span>
              <span className="muted" style={{ display: 'block', fontSize: 13, marginTop: 2 }}>
                {[addressLabel(s.address), s.durationMin && `about ${formatDuration(s.durationMin)}`, bestTime(s),
                  s.lat == null && 'not on the map yet'].filter(Boolean).join(' · ')}
              </span>
            </button>
            <span className="stop-actions">
              {s.locked && <span className="pill pill-warn"><LockIcon /> Locked</span>}
              {editable && (
                <>
                  <button className="icon-btn" aria-label={`Move ${s.name} up`} disabled={i === 0 || reorder.isPending} onClick={() => move(i, -1)}>↑</button>
                  <button className="icon-btn" aria-label={`Move ${s.name} down`} disabled={i === stops.length - 1 || reorder.isPending} onClick={() => move(i, 1)}>↓</button>
                </>
              )}
              <button className="btn btn-soft" onClick={() => onEdit(s)}>{editable ? 'Edit' : 'Details'}</button>
            </span>
          </li>
      )} />
      {free?.kind === 'untimed' && (
        <div className="free-time">
          <span><strong>{free.count} {free.count === 1 ? 'place needs' : 'places need'} a time</strong> · free time can't be worked out until each stop has one</span>
        </div>
      )}
      {free?.kind === 'gap' && (
        <div className="free-time">
          <span><strong>Free time</strong> · {free.from} – {free.to}, nothing planned</span>
          <button className="btn-ghost" style={{ border: 0, background: 'none', color: 'var(--accent)', fontWeight: 700, minHeight: 44 }}
            onClick={() => onFindMore(`${free.from} – ${free.to}`)}>Find More Places</button>
        </div>
      )}
      {editable && (
        <div className="row" style={{ marginTop: 14, gap: 8 }}>
          <button className="btn btn-soft" onClick={onAdd}>+ Add</button>
          {stops.length > 1 && <button className="btn btn-soft" onClick={onOptimize}>Optimize Day</button>}
        </div>
      )}
    </article>
  )
}
