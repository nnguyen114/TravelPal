import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { api } from '../api'
import { CHANGE_KINDS, diffPlan, PaceSwitch, useOptimize } from '../optimize'
import type { DiffEntry, Slot } from '../optimize'
import { canEdit, cityForDay, dayColor, dayDate, formatDay } from '../trip'
import type { Destination, PlanResult, Preview, Trip } from '../types'

const NOTE = {
  suggestion: 'Suggestion',
  verified: 'VERIFIED',
  unsure: 'UNSURE',
}

const slot = (s: Slot) => (s.day === null ? 'Not scheduled' : `Day ${s.day + 1}${s.time ? `, ${s.time}` : ''}`)
const change = (e: DiffEntry) =>
  e.kind === 'order' ? `Day ${(e.to.day ?? 0) + 1}, stop ${(e.from.rank ?? 0) + 1} → ${(e.to.rank ?? 0) + 1}`
    : e.kind === 'new' ? `Now ${slot(e.to)}` : `${slot(e.from)} → ${slot(e.to)}`

function Plan({ trip, preview, result, destinations, changes, entries }:
  { trip: Trip; preview: Preview; result: PlanResult; destinations: Destination[]; changes: DiffEntry[]; entries: DiffEntry[] }) {
  const [full, setFull] = useState(false)
  const byId = new Map(destinations.map((d) => [d.id, d]))
  const scheduled = entries.filter((e) => e.to.day !== null).length
  const count = (k: DiffEntry['kind']) => entries.filter((e) => e.kind === k).length
  const unscheduled = entries.filter((e) => e.to.day === null)
  const leftOut = unscheduled.filter((e) => !e.review) // flagged ones are listed once, under Needs review
  const review = entries.filter((e) => e.review)
  const removed = changes.filter((e) => e.kind === 'removed')
  const summary = [`${scheduled} of ${entries.length} scheduled`, `${count('moved')} moved`,
    count('time') ? `${count('time')} retimed` : '', count('order') ? `${count('order')} reordered` : '',
    `${count('new')} newly scheduled`, removed.length ? `${removed.length} removed from days` : '', `${unscheduled.length} unscheduled`, review.length ? `${review.length} need review` : '']
    .filter(Boolean).join(' · ')
  const dayCount = trip.dayCount
  const groups = Array.from({ length: dayCount }, (_, i) => changes.filter((e) => e.to.day === i)).map((list, i) => ({ i, list })).filter((g) => g.list.length)
  const days = Array.from({ length: dayCount }, (_, i) =>
    result.items.filter((it) => it.dayIndex === i).sort((a, b) => (a.position ?? 0) - (b.position ?? 0)))
  const scope = preview.request.scope === 'DAY' ? [preview.request.dayIndex!] : days.map((_, i) => i)
  const kind = new Map(entries.map((e) => [e.id, e]))

  return (
    <>
      <p className="review-summary">{summary}</p>
      <div className="review-tabs" role="group" aria-label="View">
        <button aria-pressed={!full} onClick={() => setFull(false)}>Changes ({changes.length})</button>
        <button aria-pressed={full} onClick={() => setFull(true)}>Full itinerary</button>
      </div>

      {!full && (
        <section aria-label="Changes" className="review-changes">
          {changes.length === 0 && <p className="muted">No stops would change.</p>}
          {removed.length > 0 && (
            <div className="review-group">
              <h2>Removed from days</h2>
              <ul>
                {removed.map((e) => (
                  <li key={e.id}><span className="review-name">{e.name}</span><span className="review-delta">{change(e)}</span></li>
                ))}
              </ul>
            </div>
          )}
          {groups.map(({ i, list }) => (
            <div key={i} className="review-group">
              <h2><span className="dot" style={{ background: dayColor(i) }} aria-hidden="true" /> Day {i + 1}
                <span className="muted"> · {formatDay(dayDate(trip, i))}</span></h2>
              <ul>
                {list.map((e) => (
                  <li key={e.id}><span className="review-name">{e.name}</span><span className="review-delta">{change(e)}</span></li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}

      {full && (
        <section aria-label="Full itinerary" className="review-changes">
          {scope.map((i) => (
            <div key={i} className="review-group" aria-label={`Day ${i + 1} preview`} role="group">
              <h2><span className="dot" style={{ background: dayColor(i) }} aria-hidden="true" /> Day {i + 1}
                <span className="muted"> · {formatDay(dayDate(trip, i))} · {cityForDay(trip.cities, dayDate(trip, i))?.name}</span></h2>
              <ul>
                {days[i].length === 0 && <li className="muted">Free day</li>}
                {days[i].map((it) => {
                  const e = kind.get(it.id)!
                  return (
                    <li key={it.id}>
                      <span className="review-time">{it.startTime ?? '—'}</span>
                      <span className="review-name">{byId.get(it.id)?.name ?? 'Removed place'}</span>
                      <span className="review-delta">{e.kind === 'locked' ? 'Locked' : CHANGE_KINDS.includes(e.kind) ? e.kind === 'new' ? 'Newly scheduled' : e.kind === 'moved' ? 'Moved' : e.kind === 'time' ? 'Retimed' : 'Reordered' : ''}</span>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </section>
      )}

      {leftOut.length > 0 && (
        <section className="review-group" aria-label="Not scheduled">
          <h2>Not scheduled ({leftOut.length})</h2>
          <ul>
            {leftOut.map((e) => (
              <li key={e.id}><span className="review-name">{e.name}</span><span className="review-delta">{e.kind === 'removed' ? `Was ${slot(e.from)}` : e.review ?? 'Stays in Unscheduled'}</span></li>
            ))}
          </ul>
        </section>
      )}
      {review.length > 0 && (
        <section className="review-group" aria-label="Needs review">
          <h2>Needs review ({review.length})</h2>
          <ul>
            {review.map((e) => (
              <li key={e.id}><span className="review-name">{e.name}</span><span className="review-delta">{e.review} · {slot(e.to)}</span></li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label="Why this plan" className="review-notes">
        <p>{result.explanation}</p>
        {result.notes.map((n, i) => (
          <p key={i}><span className={`review-note-${n.kind}`}>{NOTE[n.kind]}</span> {n.text}</p>
        ))}
      </section>
    </>
  )
}

export function OptimizePage() {
  const { tripId, previewId } = useParams() as { tripId: string; previewId: string }
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [modifying, setModifying] = useState(false)
  const trip = useQuery({ queryKey: ['trip', tripId], queryFn: () => api<Trip>(`/api/trips/${tripId}`) })
  const destinations = useQuery({ queryKey: ['destinations', tripId], queryFn: () => api<Destination[]>(`/api/trips/${tripId}/destinations`) })
  const preview = useQuery({
    queryKey: ['preview', previewId],
    queryFn: () => api<Preview>(`/api/trips/${tripId}/previews/${previewId}`),
    refetchInterval: (q) => (q.state.data?.status === 'PENDING' ? 1500 : false),
  })
  const rerun = useOptimize(tripId, true)
  const back = () => navigate(`/trips/${tripId}`)
  const apply = useMutation({
    mutationFn: () => api(`/api/trips/${tripId}/previews/${previewId}/apply`, { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['destinations', tripId] })
      back()
    },
  })
  const discard = useMutation({
    mutationFn: () => api(`/api/trips/${tripId}/previews/${previewId}/discard`, { method: 'POST' }),
    onSuccess: back,
  })

  const p = preview.data
  const t = trip.data
  const error = preview.error ?? trip.error ?? destinations.error ?? apply.error ?? discard.error ?? rerun.error
  const again = (patch: { mode?: Preview['request']['mode']; instructions?: string | null }) =>
    p && rerun.mutate({ mode: p.request.mode, scope: p.request.scope, dayIndex: p.request.dayIndex, destinationIds: p.request.destinationIds,
      instructions: p.request.instructions, ...patch })
  const busy = apply.isPending || discard.isPending || rerun.isPending
  const ready = p?.status === 'READY' && p.result && t && destinations.data && !destinations.error
  const entries = ready ? diffPlan(destinations.data!, p.result!) : []
  const changes = entries.filter((e) => CHANGE_KINDS.includes(e.kind))
  const canApply = !!ready && !p.stale && canEdit(t) && changes.length > 0 && !busy
  const slow = p?.status === 'PENDING' && Date.now() - new Date(p.createdAt).getTime() > 60_000

  return (
    <main style={{ maxWidth: 1180, margin: '0 auto', padding: '28px 32px 48px' }} className="optimize-page">
      <nav aria-label="Breadcrumb" style={{ fontSize: 13 }} className="muted">
        <Link to={`/trips/${tripId}`} style={{ textDecoration: 'none' }}>{t?.name ?? 'Trip'}</Link> <span aria-hidden="true">›</span> Optimize
      </nav>
      <div className="spread" style={{ alignItems: 'flex-end', marginTop: 8 }}>
        <div>
          <h1 style={{ fontSize: 24, fontWeight: 700 }}>Review changes</h1>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: 14 }}>Nothing changes until you apply. Locked plans stay where they are.</p>
        </div>
        {p && <PaceSwitch value={p.request.mode} disabled={busy || p.status === 'PENDING'} onChange={(mode) => again({ mode })} />}
      </div>

      {error && <div role="alert" className="error" style={{ marginTop: 16 }}>{error.message}</div>}
      {p?.stale && p.status === 'READY' && (
        <div role="status" className="spread" style={{ marginTop: 16, background: 'var(--warn-bg)', color: 'var(--warn-ink)', borderRadius: 14, padding: '12px 16px', fontWeight: 600 }}>
          The trip changed after this preview was made. Run it again to include the latest edits.
          <button className="btn" onClick={() => again({})}>Refresh preview</button>
        </div>
      )}
      {p?.status === 'PENDING' && (
        <div className="card" role="status" style={{ marginTop: 22, padding: 28, textAlign: 'center' }}>
          <div style={{ fontSize: 18, fontWeight: 800 }}>Building your plan…</div>
          <p className="muted" style={{ margin: '6px 0 0' }}>{slow ? 'This is taking longer than usual. You can leave and come back, or start again.' : 'Grouping places by neighborhood and fitting them into days.'}</p>
          {slow && <button className="btn" style={{ marginTop: 12 }} disabled={rerun.isPending} onClick={() => again({})}>Start again</button>}
        </div>
      )}
      {p?.status === 'FAILED' && (
        <div className="card" style={{ marginTop: 22, padding: 22 }}>
          <div role="alert" className="error">{p.error}</div>
          <button className="btn" style={{ marginTop: 12 }} onClick={() => again({})}>Try again</button>
        </div>
      )}
      {p && (p.status === 'APPLIED' || p.status === 'DISCARDED') && (
        <p className="muted" style={{ marginTop: 22 }}>This preview was {p.status.toLowerCase()}. <Link to={`/trips/${tripId}`}>Back to the trip</Link></p>
      )}
      {p?.status === 'READY' && p.result && t && destinations.isPending && <p className="muted" role="status">Loading places…</p>}
      {ready && <Plan trip={t} preview={p} result={p.result!} destinations={destinations.data!} changes={changes} entries={entries} />}

      {modifying && p && (
        <form className="card" style={{ marginTop: 16, padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}
          onSubmit={(e) => { e.preventDefault(); again({ instructions: String(new FormData(e.currentTarget).get('instructions')) }); setModifying(false) }}>
          <label className="field">
            What should change?
            <textarea name="instructions" rows={2} maxLength={2000} defaultValue={p.request.instructions ?? ''}
              placeholder="Start at 10:00, keep Day 3 slow, an extra hour at teamLab" />
          </label>
          <button className="btn btn-primary" disabled={rerun.isPending}>Run again</button>
        </form>
      )}

      {p?.status === 'READY' && t && canEdit(t) && (
        <div className="review-bar">
          <button className="btn btn-ghost" disabled={busy} onClick={() => discard.mutate()}>Discard</button>
          <button className="btn" disabled={busy} onClick={() => setModifying(true)}>Modify</button>
          <button className="btn btn-primary" disabled={!canApply} onClick={() => apply.mutate()}>
            {changes.length === 0 && ready ? 'Nothing to apply' : `Apply ${changes.length} change${changes.length === 1 ? '' : 's'}`}
          </button>
        </div>
      )}
    </main>
  )
}
