import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Link, useLocation, useParams } from 'react-router'
import { api } from '../api'
import { AssistantDrawer } from '../assistant'
import { PaceSwitch, useOptimize } from '../optimize'
import { PlusIcon, SparkleIcon } from '../icons'
import { byDay, canEdit, cityForDay, dayColor, dayDate, entriesForDay, formatDay } from '../trip'
import { EntryList } from '../entries'
import { AddDestinationDialog, EditDestinationDialog } from '../dialogs'
import { DiscoverSheet, type DiscoverAsk } from '../discover'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { Destination, Entry, ImportResult, Mode, Trip } from '../types'
import { SuggestionsTab } from './Suggestions'
import { ActivityTab, MembersTab } from './CollabTabs'
import { AssistantButton, TripHeader, type Tab } from './TripHeader'
import { DayCard } from './DayCard'
import { DestinationsTab } from './DestinationsTab'
import { useTripQueries } from './TripQueries'

const TripMap = lazy(() => import('../map/TripMap').then((m) => ({ default: m.TripMap })))

/**
 * How much of the top of the screen the sticky trip header (and, on narrow screens, the sticky map) covers, kept in
 * --trip-head / --trip-stack so the map sits under the header and a picked day scrolls into view below both.
 */
function useStickyStack(mapPanel: { current: HTMLElement | null }) {
  const [stack, setStack] = useState(0)
  useEffect(() => {
    const head = document.querySelector<HTMLElement>('.trip-head')
    const root = document.documentElement.style
    const covered = (el: HTMLElement | null) => (el && getComputedStyle(el).position === 'sticky' ? el.offsetHeight : 0)
    const update = () => {
      const h = covered(head)
      // The map only covers the itinerary when it spans the page above it (narrow screens); beside it, it doesn't.
      const m = mapPanel.current && mapPanel.current.offsetWidth > window.innerWidth / 2 ? covered(mapPanel.current) : 0
      root.setProperty('--trip-head', `${h}px`)
      root.setProperty('--trip-stack', `${h + m}px`)
      setStack(h + m)
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(update)
    for (const el of [head, mapPanel.current, document.body]) if (el) ro.observe(el)
    return () => ro.disconnect()
  }, [mapPanel])
  return stack
}


/** The map position of the city a day happens in, if that city has one. */
function cityPoint(trip: Trip, day: number): [number, number] | undefined {
  const c = cityForDay(trip.cities, dayDate(trip, day))
  return c?.lat != null && c.lng != null ? [c.lng, c.lat] : undefined
}

const CHIPS_UP_TO = 5

/** Which day the map shows: chips for short trips, a compact stepper with a menu for long ones. */
function DayPicker({ trip, days, active, onPick }: {
  trip: Trip; days: Destination[][]; active: number | null; onPick: (day: number | null) => void
}) {
  if (days.length <= CHIPS_UP_TO) {
    return (
      <div className="row" style={{ gap: 8 }} role="group" aria-label="Show day on map">
        {days.map((_, i) => (
          <button key={i} className="day-chip" aria-pressed={active === i} onClick={() => onPick(i)}>
            <span className="dot" style={{ background: dayColor(i) }} aria-hidden="true" />Day {i + 1}
          </button>
        ))}
        <button className="day-chip" aria-pressed={active === null} onClick={() => onPick(null)}>All days</button>
      </div>
    )
  }
  const last = days.length - 1
  const at = active ?? -1
  return (
    <div className="day-picker" role="group" aria-label="Show day on map">
      <button className="icon-btn day-step" aria-label="Previous day" disabled={at <= 0} onClick={() => onPick(at - 1)}>‹</button>
      <label className="day-select" style={{ '--c': active === null ? 'var(--muted)' : dayColor(active) } as CSSProperties}>
        <span className="dot" aria-hidden="true" />
        <span className="sr-only">Day shown on map</span>
        <select value={active ?? 'all'} onChange={(e) => onPick(e.target.value === 'all' ? null : Number(e.target.value))}>
          <option value="all">All days · {days.flat().length} places</option>
          {days.map((stops, i) => (
            <option key={i} value={i}>
              Day {i + 1} · {formatDay(dayDate(trip, i))}{stops.length ? ` · ${stops.length} ${stops.length === 1 ? 'stop' : 'stops'}` : ''}
            </option>
          ))}
        </select>
      </label>
      <button className="icon-btn day-step" aria-label="Next day" disabled={at >= last} onClick={() => onPick(at + 1)}>›</button>
      <button className="day-chip" aria-pressed={active === null} onClick={() => onPick(null)}>All days</button>
    </div>
  )
}

const MAP_KEY = 'tp-map-hidden'
const NARROW = '(max-width: 1100px)'

/** Whether the map sits above the itinerary (narrow screens), where it can be collapsed to just the day switcher. */
function useNarrow() {
  const [narrow, setNarrow] = useState(() => typeof matchMedia === 'function' && matchMedia(NARROW).matches)
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const mq = matchMedia(NARROW)
    const on = () => setNarrow(mq.matches)
    mq.addEventListener?.('change', on)
    return () => mq.removeEventListener?.('change', on)
  }, [])
  return narrow
}

function Itinerary({ trip, destinations, entries, firstDay, onAssistant }: {
  trip: Trip; destinations: Destination[]; entries: Entry[]; firstDay: number | null; onAssistant: (opener: HTMLElement) => void
}) {
  const days = useMemo(() => byDay(trip, destinations), [trip, destinations])
  const [mode, setMode] = useState<Mode>('BALANCED')
  const optimize = useOptimize(trip.id)
  const unscheduled = destinations.filter((d) => d.dayIndex === null).length
  const undated = entriesForDay(entries, null)
  const [activeDay, setActiveDay] = useState<number | null>(firstDay ?? 0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [adding, setAdding] = useState<number | null | undefined>(undefined)
  const [editing, setEditing] = useState<Destination | null>(null)
  const [discover, setDiscover] = useState<DiscoverAsk | null>(null)
  const list = useRef<HTMLElement>(null)
  const mapPanel = useRef<HTMLElement>(null)
  const [mapHidden, setMapHidden] = useState(() => sessionStorage.getItem(MAP_KEY) === '1')
  const narrow = useNarrow()
  const collapsed = mapHidden && narrow
  const stack = useStickyStack(mapPanel)
  function toggleMap() {
    sessionStorage.setItem(MAP_KEY, mapHidden ? '0' : '1')
    setMapHidden(!mapHidden)
  }
  // After someone picks a day, the scroll that brings it into view mustn't hand the map to its neighbour.
  const pickedAt = useRef(0)

  // As day sections scroll past, the map follows the one at the top of the viewport.
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver((entries) => {
      const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
      if (top && performance.now() - pickedAt.current > 1200) setActiveDay(Number((top.target as HTMLElement).dataset.day))
    }, { rootMargin: `-${stack + 8}px 0px -55% 0px` })
    list.current?.querySelectorAll('[data-day]').forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [days.length, stack])

  // Arriving from an import: open on its first imported day.
  useEffect(() => {
    if (firstDay !== null) list.current?.querySelector(`[data-day="${firstDay}"]`)?.scrollIntoView({ block: 'start' })
  }, [firstDay])

  /** Show a day on the map and bring it into view in the itinerary. */
  function pickDay(day: number | null) {
    pickedAt.current = performance.now()
    setActiveDay(day)
    if (day !== null) list.current?.querySelector(`[data-day="${day}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  function selectFromMap(id: string) {
    setSelectedId(id)
    list.current?.querySelector(`[data-stop="${id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  const firstCity = trip.cities.find((c) => c.lat != null)
  return (
    <main className="workspace">
      <section ref={list} aria-label="Itinerary" className="itinerary">
        <div className="spread">
          {canEdit(trip)
            ? <PaceSwitch value={mode} onChange={setMode} />
            : <span className="muted" style={{ fontSize: 14, fontWeight: 600 }}>{trip.dayCount} days · {destinations.length} places</span>}
          <div className="row toolbar" style={{ gap: 10 }}>
            {canEdit(trip) && <button className="btn" onClick={() => setAdding(activeDay)}><PlusIcon /> Add Destination</button>}
            <AssistantButton onOpen={onAssistant} />
            {canEdit(trip) && <button className="btn btn-primary" disabled={optimize.isPending || destinations.length === 0}
              onClick={() => optimize.mutate({ mode, scope: 'TRIP' })}><SparkleIcon /> Optimize Trip</button>}
          </div>
        </div>
        {optimize.error && <div role="alert" className="error">{optimize.error.message}</div>}
        {destinations.length === 0 && (
          <div className="card" style={{ padding: 22 }}>
            <h2 style={{ fontSize: 18, fontWeight: 800 }}>Start with the places you want to go</h2>
            <p className="muted" style={{ margin: '6px 0 0', fontSize: 14 }}>
              Add them one at a time, or paste a whole list into the <strong>Assistant</strong>. Then Optimize Trip sorts them into days.
            </p>
          </div>
        )}
        {days.map((stops, i) => (
          <DayCard key={i} trip={trip} index={i} stops={stops} entries={entriesForDay(entries, i)} allEntries={entries} prevEntries={i > 0 ? entriesForDay(entries, i - 1) : []} active={activeDay === i} selectedId={selectedId}
            onSelect={(id) => { setSelectedId(id); setActiveDay(i) }} onAdd={() => setAdding(i)} onEdit={setEditing}
            onOptimize={() => optimize.mutate({ mode, scope: 'DAY', dayIndex: i })}
            onFindMore={(free) => setDiscover({ dayIndex: i, context: `Near Day ${i + 1} · free ${free}` })} />
        ))}
        {undated.length > 0 && (
          <section className="card day-card" aria-labelledby="undated-notes">
            <h2 id="undated-notes" style={{ fontSize: 18, fontWeight: 800 }}>Not on a day</h2>
            <EntryList trip={trip} entries={undated} date={null} />
          </section>
        )}
        {unscheduled > 0 && (
          <div className="spread" style={{ background: 'var(--accent-soft)', borderRadius: 20, padding: '18px 22px' }}>
            <div>
              <div style={{ fontSize: 15, fontWeight: 800 }}>{unscheduled} unscheduled {unscheduled === 1 ? 'place' : 'places'}</div>
              <div style={{ fontSize: 13, color: 'var(--ink-2)', marginTop: 2 }}>Saved ideas stay here until you add them to a day.</div>
            </div>
            <Link to={`/trips/${trip.id}/destinations`} style={{ fontWeight: 700, fontSize: 14, minHeight: 44, display: 'flex', alignItems: 'center' }}>View in Destinations</Link>
          </div>
        )}
      </section>

      <section ref={mapPanel} aria-label="Map" className="card map-panel">
        <div className="map-bar">
          <DayPicker trip={trip} days={days} active={activeDay} onPick={pickDay} />
          <button className="btn btn-soft map-toggle" aria-expanded={!collapsed} onClick={toggleMap}>{collapsed ? 'Show map' : 'Hide map'}</button>
        </div>
        {!collapsed && <div className="map-box">
          <Suspense fallback={null}>
            <TripMap days={days.map((stops, i) => ({ color: dayColor(i), stops, home: cityPoint(trip, i) }))} activeDay={activeDay} selectedId={selectedId}
              onSelect={selectFromMap} center={firstCity ? [firstCity.lng!, firstCity.lat!] : undefined} />
          </Suspense>
          <div className="map-note">
            <svg width="34" height="8" viewBox="0 0 34 8" aria-hidden="true"><path d="M2 4 L32 4" stroke="#14A098" strokeWidth="3" strokeDasharray="2 6" strokeLinecap="round" /></svg>
            <span>Dotted lines show visit order, not walking routes or travel times.</span>
          </div>
        </div>}
      </section>

      {adding !== undefined && <AddDestinationDialog trip={trip} day={adding} onClose={() => setAdding(undefined)} />}
      {editing && <EditDestinationDialog trip={trip} dest={editing} onClose={() => setEditing(null)} onMoreLikeThis={() => {
        setDiscover({ dayIndex: editing.dayIndex, like: { id: editing.id, name: editing.name }, context: `More like ${editing.name}` })
        setEditing(null)
      }} />}
      {discover && <DiscoverSheet trip={trip} ask={discover} onClose={() => setDiscover(null)} />}
    </main>
  )
}


/** "Imported 23 places and 9 notes. Undo": shown once after an import, with the same Undo as in Activity. */
function ImportToast({ trip, result }: { trip: Trip; result: ImportResult }) {
  const qc = useQueryClient()
  const [closed, setClosed] = useState(false)
  const undo = useMutation({
    // This import's own event: another import (or one undone already) is never the one reversed.
    mutationFn: () => api(`/api/trips/${trip.id}/events/${result.eventId}/undo`, { method: 'POST' }),
    onSettled: () => {
      for (const key of ['destinations', 'entries', 'events', 'trip']) qc.invalidateQueries({ queryKey: [key, trip.id] })
    },
  })
  if (closed) return null
  const n = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`
  const skipped = result.skipped.length
  return (
    <div className="toast" role="status">
      <span>
        {undo.isSuccess ? 'Import undone.' : undo.error ? undo.error.message
          : `Imported ${n(result.added.places, 'place')} and ${n(result.added.entries, 'note')}.${skipped ? ` ${n(skipped, 'place')} already in the trip ${skipped === 1 ? 'was' : 'were'} skipped.` : ''}`}
      </span>
      {!undo.isSuccess && canEdit(trip) && <button className="btn btn-soft" disabled={undo.isPending} onClick={() => undo.mutate()}>Undo</button>}
      <button className="icon-btn" aria-label="Dismiss" onClick={() => setClosed(true)}>×</button>
    </div>
  )
}

export function TripPage({ tab }: { tab: Tab }) {
  const { tripId } = useParams()
  const imported = (useLocation().state as { imported?: ImportResult } | null)?.imported
  const [askOpen, setAskOpen] = useState(false)
  const opener = useRef<HTMLElement | null>(null)
  function closeAsk() {
    setAskOpen(false)
    opener.current?.focus()
  }
  const openAsk = (el: HTMLElement) => { opener.current = el; setAskOpen(true) }
  const { trip, destinations, entries, proposals } = useTripQueries(tripId)
  if (trip.error || destinations.error) {
    return (
      <main className="page">
        <div role="alert" className="error">{(trip.error ?? destinations.error)!.message}</div>
        <p><Link to="/trips">Back to My Trips</Link></p>
      </main>
    )
  }
  if (!trip.data || !destinations.data) return null
  return (
    <>
      <TripHeader trip={trip.data} tab={tab} openProposals={proposals.data?.OPEN ?? 0} />
      {tab === 'main' && <Itinerary trip={trip.data} destinations={destinations.data} entries={entries.data ?? []} firstDay={imported?.firstDayIndex ?? null} onAssistant={openAsk} />}
      {imported && <ImportToast trip={trip.data} result={imported} />}
      {tab === 'destinations' && <DestinationsTab trip={trip.data} destinations={destinations.data} onAssistant={openAsk} />}
      {tab === 'suggestions' && <SuggestionsTab trip={trip.data} destinations={destinations.data} />}
      {tab === 'members' && <MembersTab trip={trip.data} />}
      {tab === 'activity' && <ActivityTab trip={trip.data} />}
      <AssistantDrawer key={trip.data.id} trip={trip.data} open={askOpen} onClose={closeAsk} />
    </>
  )
}