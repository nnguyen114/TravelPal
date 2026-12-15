import { useQuery } from '@tanstack/react-query'
import { api } from '../api'
import { useTripLive } from '../live'
import type { Destination, Entry, Trip } from '../types'
import { useProposalCounts } from './Suggestions'

/** Loads the trip, its places and entries (and keeps them live); each query exposes its own loading/error state. */
export function useTripQueries(tripId: string | undefined) {
  useTripLive(tripId)
  const trip = useQuery({ queryKey: ['trip', tripId], queryFn: () => api<Trip>(`/api/trips/${tripId}`) })
  const destinations = useQuery({ queryKey: ['destinations', tripId], queryFn: () => api<Destination[]>(`/api/trips/${tripId}/destinations`) })
  const proposals = useProposalCounts(tripId)
  // Entries never block the page: without them the trip still shows its places.
  const entries = useQuery({ queryKey: ['entries', tripId], queryFn: () => api<Entry[]>(`/api/trips/${tripId}/entries`) })
  return { trip, destinations, entries, proposals }
}
