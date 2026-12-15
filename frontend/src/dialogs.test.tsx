import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { AddDestinationDialog, EditDestinationDialog } from './dialogs'
import { dest, json, mockApi, trip } from './test-utils'

afterEach(() => vi.unstubAllGlobals())
const wrap = (ui: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>)

const place = { name: 'Gion', address: 'Kyoto', lat: 35.0, lng: 135.77, providerId: 'p1' }

it('re-biases place search when the Day select changes', async () => {
  const t = trip({ cities: [
    { id: 'c1', name: 'Tokyo', lat: 35.68, lng: 139.76, startDate: '2027-06-10', endDate: '2027-06-10', locked: false },
    { id: 'c2', name: 'Kyoto', lat: 35.01, lng: 135.76, startDate: '2027-06-11', endDate: '2027-06-12', locked: false }] })
  const calls = mockApi({ 'GET /api/places/search': () => json(200, [place]) })
  wrap(<AddDestinationDialog trip={t} day={0} onClose={() => {}} />)
  await userEvent.type(screen.getByLabelText('Place'), 'Gion{Enter}')
  await waitFor(() => expect(calls.some((c) => c.url.includes('lat=35.68'))).toBe(true))
  expect(await screen.findByRole('list', { name: 'Search results' })).toBeInTheDocument()
  await userEvent.selectOptions(screen.getByLabelText('Day'), '2')
  await waitFor(() => expect(screen.queryByRole('list', { name: 'Search results' })).not.toBeInTheDocument())
  await waitFor(() => expect(calls.some((c) => c.url.includes('lat=35.01') && c.url.includes('lng=135.76'))).toBe(true))
})

it('drops a picked location when "Review latest" swaps in the server record', async () => {
  const stale = dest('d1', 0, 0, { name: 'Cafe', lat: null, lng: null, address: null })
  const fresh = dest('d1', 0, 0, { name: 'Cafe', lat: 1.5, lng: 2.5, address: 'Their pick', version: 1 })
  let puts = 0
  const calls = mockApi({
    'GET /api/places/search': () => json(200, [place]),
    'PUT /api/trips/t1/destinations/d1': () => (puts++ === 0 ? json(409, { detail: 'stale' }) : json(200, fresh)),
    'GET /api/trips/t1/destinations': () => json(200, [fresh]),
  })
  wrap(<EditDestinationDialog trip={trip()} dest={stale} onClose={() => {}} />)
  await userEvent.type(screen.getByLabelText('Map location (not set yet)'), '{Enter}')
  await userEvent.click(await screen.findByRole('button', { name: /Gion/ }))
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Review latest' }))
  await waitFor(() => expect(screen.queryByText(/This place changed/)).not.toBeInTheDocument())
  await userEvent.type(screen.getByLabelText('Notes'), 'hi')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(2))
  expect(calls.filter((c) => c.method === 'PUT')[1].body).toMatchObject({ lat: 1.5, lng: 2.5, address: 'Their pick', notes: 'hi' })
})
