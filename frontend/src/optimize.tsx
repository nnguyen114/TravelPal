import { useMutation } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { api } from './api'
import type { Destination, Mode, PlanResult, Preview } from './types'

type OptimizeInput = {
  mode: Mode; scope: 'TRIP' | 'DAY' | 'SELECTION'; dayIndex?: number | null; destinationIds?: string[]; instructions?: string | null
}

/** Starts an optimizer run and opens its preview. Nothing changes until the preview is applied. */
export function useOptimize(tripId: string, replace = false) {
  const navigate = useNavigate()
  return useMutation({
    mutationFn: (body: OptimizeInput) => api<Preview>(`/api/trips/${tripId}/optimize`, { method: 'POST', body }),
    onSuccess: (p) => navigate(`/trips/${tripId}/optimize/${p.id}`, { replace }),
  })
}

const MODES: [Mode, string][] = [['RELAXED', 'Relaxed'], ['BALANCED', 'Balanced'], ['PACKED', 'Packed']]

export function PaceSwitch({ value, onChange, disabled }: { value: Mode; onChange: (m: Mode) => void; disabled?: boolean }) {
  return (
    <div className="segmented" role="group" aria-label="Pace">
      {MODES.map(([m, label]) => (
        <button key={m} aria-pressed={value === m} disabled={disabled} onClick={() => onChange(m)}>{label}</button>
      ))}
    </div>
  )
}

export type DiffKind = 'new' | 'moved' | 'time' | 'order' | 'unchanged' | 'locked' | 'unscheduled' | 'review' | 'removed'
export type Slot = { day: number | null; time: string | null; rank: number | null }
export type DiffEntry = { id: string; name: string; kind: DiffKind; from: Slot; to: Slot; review: string | null }
export const CHANGE_KINDS: DiffKind[] = ['new', 'moved', 'time', 'order', 'removed']

const hm = (t: string | null) => (t ? t.slice(0, 5) : null)

/**
 * Classifies every stop in a plan against what is saved now. Exactly one kind per stop, in the plan's item order:
 * locked (pinned, kept), removed (was on a day, now pushed out), unscheduled (no day in the plan), review (no day and flagged), new (was unscheduled),
 * moved (day changed), time (same day, new time), order (same day and time, new place in the day's order).
 * A stop that is placed and flagged keeps its own kind; `review` carries the reason.
 */
export function diffPlan(destinations: Destination[], result: PlanResult): DiffEntry[] {
  const byId = new Map(destinations.map((d) => [d.id, d]))
  const reasons = new Map(result.needsReview.map((n) => [n.id, n.reason]))
  const rank = (get: (id: string) => { day: number | null; pos: number | null }, ids: string[]) => {
    // Rank within a day among the stops that stay on that day, so a neighbour leaving doesn't count as a reorder.
    const out = new Map<string, number>()
    const days = new Set(ids.map((id) => get(id).day))
    for (const day of days) {
      ids.filter((id) => get(id).day === day).sort((a, b) => (get(a).pos ?? 0) - (get(b).pos ?? 0))
        .forEach((id, i) => out.set(id, i))
    }
    return out
  }
  const prev = (id: string) => ({ day: byId.get(id)?.dayIndex ?? null, pos: byId.get(id)?.position ?? null })
  const next = (id: string) => {
    const it = result.items.find((i) => i.id === id)
    return { day: it?.dayIndex ?? null, pos: it?.position ?? null }
  }
  const stayers = result.items.map((i) => i.id).filter((id) => {
    const a = prev(id).day
    return a !== null && a === next(id).day
  })
  const before = rank(prev, stayers)
  const after = rank(next, stayers)

  return result.items.map((it) => {
    const d = byId.get(it.id)
    const from: Slot = { day: d?.dayIndex ?? null, time: hm(d?.startTime ?? null), rank: before.get(it.id) ?? null }
    const to: Slot = { day: it.dayIndex, time: hm(it.startTime), rank: after.get(it.id) ?? null }
    const review = reasons.get(it.id) ?? null
    let kind: DiffKind
    if (result.keptLocked.includes(it.id)) kind = 'locked'
    else if (to.day === null && from.day !== null) kind = 'removed'
    else if (to.day === null) kind = review ? 'review' : 'unscheduled'
    else if (from.day === null) kind = 'new'
    else if (from.day !== to.day) kind = 'moved'
    else if (from.time !== to.time) kind = 'time'
    else if (from.rank !== to.rank) kind = 'order'
    else kind = 'unchanged'
    return { id: it.id, name: d?.name ?? 'Removed place', kind, from, to, review }
  })
}
