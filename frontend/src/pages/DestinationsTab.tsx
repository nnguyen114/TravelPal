import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type CSSProperties } from 'react'
import { api } from '../api'
import { AddDestinationDialog, EditDestinationDialog } from '../dialogs'
import { PlusIcon, SparkleIcon } from '../icons'
import { PaceSwitch, useOptimize } from '../optimize'
import { bestTime, canEdit, dayColor, dayDate, formatDay, toInput } from '../trip'
import { Empty } from '../art'
import { AssistantButton } from './TripHeader'
import { DiscoverSheet, type DiscoverAsk } from '../discover'
import type { Destination, Mode, Trip } from '../types'

type Filter = 'all' | 'scheduled' | 'unscheduled'

/**
 * An idea's day picker. A failed save shows on this row with Retry for the chosen day; the list is refreshed
 * either way, so a retry after someone else's edit uses the latest version.
 */
function AddToDay({ trip, d }: { trip: Trip; d: Destination }) {
  const qc = useQueryClient()
  const [day, setDay] = useState('')
  const save = useMutation({
    mutationFn: (to: number) => api(`/api/trips/${trip.id}/destinations/${d.id}`, { method: 'PUT', body: toInput(d, { dayIndex: to }) }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['destinations', trip.id] }),
  })
  return (
    <span className="row" style={{ gap: 8 }}>
      <label className="row" style={{ fontSize: 13, fontWeight: 700, gap: 8 }}>
        Add to Day
        <select aria-label={`Add ${d.name} to day`} value={day} disabled={save.isPending}
          style={{ minHeight: 40, borderRadius: 10, border: '1.5px solid var(--line-2)', padding: '0 8px' }}
          onChange={(e) => { setDay(e.target.value); if (e.target.value) save.mutate(Number(e.target.value)) }}>
          <option value="" disabled>Choose…</option>
          {Array.from({ length: trip.dayCount }, (_, i) => <option key={i} value={i}>Day {i + 1}</option>)}
        </select>
      </label>
      {save.error && (
        <span role="alert" className="error row" style={{ gap: 8, fontSize: 13 }}>
          {save.error.message}
          <button className="btn btn-soft" onClick={() => save.mutate(Number(day))}>Retry</button>
        </span>
      )}
    </span>
  )
}

export function DestinationsTab({ trip, destinations, onAssistant }: { trip: Trip; destinations: Destination[]; onAssistant: (opener: HTMLElement) => void }) {
  const [filter, setFilter] = useState<Filter>('all')
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<Destination | null>(null)
  const [discover, setDiscover] = useState<DiscoverAsk | null>(null)
  const [mode, setMode] = useState<Mode>('BALANCED')
  const optimize = useOptimize(trip.id)
  const ideas = destinations.filter((d) => d.dayIndex === null)
  const shown = destinations.filter((d) => filter === 'all' || (filter === 'scheduled') === (d.dayIndex !== null))
  const count = (f: Filter) => destinations.filter((d) => f === 'all' || (f === 'scheduled') === (d.dayIndex !== null)).length

  return (
    <main className="page" style={{ maxWidth: 960, paddingTop: 24 }}>
      <div className="spread">
        <div className="segmented" role="group" aria-label="Filter destinations">
          {(['all', 'scheduled', 'unscheduled'] as Filter[]).map((f) => (
            <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {f[0].toUpperCase() + f.slice(1)} · {count(f)}
            </button>
          ))}
        </div>
        <div className="row toolbar" style={{ gap: 10 }}>
          <AssistantButton onOpen={onAssistant} />
          <button className="btn" onClick={() => setDiscover({ dayIndex: null, context: `Anywhere in ${trip.cities[0]?.name ?? 'the trip'}` })}>Find More Places</button>
          {canEdit(trip) && <button className="btn" onClick={() => setAdding(true)}><PlusIcon /> Add Destination</button>}
        </div>
      </div>
      {canEdit(trip) && ideas.length > 0 && (
        <section className="fit-ideas" aria-label="Fit ideas into days">
          <div>
            <strong>{ideas.length} {ideas.length === 1 ? 'idea isn\'t' : 'ideas aren\'t'} on a day yet</strong>
            <span>Fit them into the days by where they are. You'll see a preview before anything changes.</span>
          </div>
          <div className="row" style={{ gap: 10 }}>
            <PaceSwitch value={mode} onChange={setMode} />
            <button className="btn btn-primary" disabled={optimize.isPending}
              onClick={() => optimize.mutate({ mode, scope: 'SELECTION', destinationIds: ideas.map((d) => d.id) })}>
              <SparkleIcon /> Fit into days
            </button>
          </div>
        </section>
      )}
      {optimize.error && <div role="alert" className="error" style={{ marginTop: 16 }}>{optimize.error.message}</div>}
      <ul style={{ listStyle: 'none', margin: '20px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {shown.length === 0 && <li><Empty title="No places here yet.">Add a few spots you're curious about. They can sit here until you decide on a day.</Empty></li>}
        {shown.map((d) => (
          <li key={d.id} className="card spread dest-row" style={d.dayIndex === null ? undefined : { '--c': dayColor(d.dayIndex) } as CSSProperties}>
            <button className="stop-main row" style={{ gap: 12, flexWrap: 'nowrap' }} onClick={() => setEditing(d)}>
              {/* Name first for screen readers; the day chip still shows first (CSS order). */}
              <span style={{ minWidth: 0 }}>
                <span style={{ display: 'block', fontWeight: 700 }}>{d.name}</span>
                {(d.startTime || bestTime(d)) && (
                  <span className="muted" style={{ display: 'block', fontSize: 13 }}>
                    {[d.startTime?.slice(0, 5), bestTime(d)].filter(Boolean).join(' · ')}
                  </span>
                )}
              </span>
              <span className="sr-only">, </span>
              {d.dayIndex === null
                ? <span className="day-tag day-tag-idea">Idea</span>
                : <span className="day-tag" title={formatDay(dayDate(trip, d.dayIndex))}>Day {d.dayIndex + 1}</span>}
            </button>
            {d.dayIndex === null && canEdit(trip) && <AddToDay trip={trip} d={d} />}
          </li>
        ))}
      </ul>
      {adding && <AddDestinationDialog trip={trip} day={null} onClose={() => setAdding(false)} />}
      {editing && <EditDestinationDialog trip={trip} dest={editing} onClose={() => setEditing(null)} onMoreLikeThis={() => {
        setDiscover({ dayIndex: null, like: { id: editing.id, name: editing.name }, context: `More like ${editing.name}` })
        setEditing(null)
      }} />}
      {discover && <DiscoverSheet trip={trip} ask={discover} onClose={() => setDiscover(null)} />}
    </main>
  )
}
