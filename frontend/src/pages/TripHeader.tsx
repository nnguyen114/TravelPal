import { useState } from 'react'
import { Link } from 'react-router'
import { useAuth } from '../auth'
import { InviteDialog } from '../dialogs'
import { ChatIcon, LinkIcon, LockIcon, Logo } from '../icons'
import { CitiesButton } from '../cities'
import { canEdit, countdown, formatRange } from '../trip'
import type { Trip } from '../types'

export type Tab = 'main' | 'destinations' | 'suggestions' | 'members' | 'activity'
export const TABS: [Tab, string, string][] = [['main', 'Main Trip', ''], ['destinations', 'Destinations', '/destinations'],
  ['suggestions', 'Suggestions', '/suggestions'], ['members', 'Members', '/members'], ['activity', 'Activity', '/activity']]

const AVATAR_BG = ['#FFD9A8', '#BFE6E1', '#D9D4FB', '#FDE7DF']

export function TripHeader({ trip, tab, openProposals }: { trip: Trip; tab: Tab; openProposals: number }) {
  const { user } = useAuth()
  // You're shown on the right (link to My Trips); the stack is everyone else.
  const others = trip.members.filter((m) => m.userId !== user?.id)
  const shown = others.slice(0, 3)
  const [inviting, setInviting] = useState(false)
  const [today] = useState(() => new Date())
  return (
    <header className="topbar trip-head">
      <div className="topbar-inner" style={{ paddingBottom: 0, flexDirection: 'column', alignItems: 'stretch' }}>
        <div className="spread">
          <div className="row" style={{ gap: 14 }}>
            <Link to="/" aria-label="TravelPal home"><Logo /></Link>
            <div>
              <nav aria-label="Breadcrumb" style={{ fontSize: 13 }} className="muted">
                <Link to="/trips" style={{ textDecoration: 'none' }}>My Trips</Link> <span aria-hidden="true">›</span> {trip.name}
              </nav>
              <h1 style={{ marginTop: 2, fontSize: 24, fontWeight: 800 }}>{trip.name}</h1>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <span className="pill pill-date">{formatRange(trip.startDate, trip.endDate)}</span>
              {trip.cities.map((c) => <span key={c.id} className="pill pill-city">{c.name}{c.locked && <LockIcon />}</span>)}
              <CitiesButton trip={trip} />
              <span className="pill pill-soon">{countdown(trip.startDate, trip.endDate, today)}</span>
            </div>
          </div>
          <div className="row" style={{ gap: 14 }}>
            <div style={{ display: 'flex' }} aria-label={`${trip.members.length} members`}>
              {shown.map((m, i) => (
                <span key={m.userId} className="avatar" title={m.displayName} style={{ background: AVATAR_BG[i], marginLeft: i ? -8 : 0 }}>
                  {m.displayName.slice(0, 1).toUpperCase()}
                </span>
              ))}
              {others.length > 3 && <span className="avatar" style={{ background: 'var(--soft)', marginLeft: -8 }}>+{others.length - 3}</span>}
            </div>
            {canEdit(trip) && <Link className="btn" to={`/trips/${trip.id}/import`}>Import</Link>}
            {canEdit(trip) && <button className="btn" onClick={() => setInviting(true)}><LinkIcon /> Invite</button>}
            <Link to="/trips" className="me-link" title="My Trips">
              <span className="avatar" aria-hidden="true">{user?.displayName.slice(0, 1).toUpperCase()}</span>
              <span>{user?.displayName}</span>
            </Link>
          </div>
        </div>
        <nav aria-label="Trip sections" className="tabs">
          {TABS.map(([t, label, path]) => (
            <Link key={t} to={`/trips/${trip.id}${path}`} aria-current={tab === t ? 'page' : undefined} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {label}
              {t === 'suggestions' && openProposals > 0 && (
                <span aria-label={`${openProposals} open`} style={{ background: '#FDE7DF', color: '#A9412A', borderRadius: 999, padding: '1px 8px', fontSize: 12, fontWeight: 700 }}>{openProposals}</span>
              )}
            </Link>
          ))}
        </nav>
      </div>
      {inviting && <InviteDialog trip={trip} onClose={() => setInviting(false)} />}
    </header>
  )
}

/** Opens the assistant drawer; the button remembers itself so focus returns here when the drawer closes. */
export function AssistantButton({ onOpen }: { onOpen: (opener: HTMLElement) => void }) {
  return <button className="btn" onClick={(e) => onOpen(e.currentTarget)}><ChatIcon /> Assistant</button>
}
