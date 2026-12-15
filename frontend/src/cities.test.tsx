import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { render } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CitiesDialog, cityForDay } from './cities'
import { json, mockApi, trip } from './test-utils'
import type { City } from './types'

const kyoto: City = { id: 'c2', name: 'Kyoto', lat: 35.01, lng: 135.77, startDate: '2027-06-11', endDate: '2027-06-12', locked: false }
const place = { providerId: 'p1', name: 'Kyoto', address: 'Japan', lat: 35.01, lng: 135.77 }

function open(t = trip()) {
  render(<QueryClientProvider client={new QueryClient()}><CitiesDialog trip={t} onClose={() => {}} /></QueryClientProvider>)
}
afterEach(() => vi.unstubAllGlobals())

describe('cityForDay', () => {
  const t = trip({ cities: [{ ...kyoto, startDate: '2027-06-11', endDate: '2027-06-12' },
    { id: 'c1', name: 'Tokyo', lat: 1, lng: 2, startDate: null, endDate: null, locked: false }] })
  it('picks the dated city, else the flexible one', () => {
    expect(cityForDay(t, 1)?.name).toBe('Kyoto')
    expect(cityForDay(t, 0)?.name).toBe('Tokyo')
    expect(cityForDay(t, null)?.name).toBe('Kyoto')
  })
})

describe('CitiesDialog', () => {
  it('adds Kyoto with dates and fixed', async () => {
    const calls = mockApi({
      'GET /api/places/search': () => json(200, [place]),
      'POST /api/trips/t1/cities': () => json(201, {}),
    })
    open()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: '+ Add city' }))
    await user.type(screen.getByLabelText('City'), 'Kyoto{Enter}')
    await user.click(await screen.findByRole('button', { name: /Kyoto/ }))
    await user.type(screen.getByLabelText('Arrive'), '2027-06-11')
    await user.type(screen.getByLabelText('Leave'), '2027-06-12')
    await user.click(screen.getByRole('checkbox', { name: /^Fixed dates \(/ }))
    await user.click(screen.getByRole('button', { name: 'Add City' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual(
      { name: 'Kyoto', lat: 35.01, lng: 135.77, startDate: '2027-06-11', endDate: '2027-06-12', locked: true }))
  })

  it('rejects dates outside the trip without calling the server', async () => {
    const calls = mockApi({ 'GET /api/places/search': () => json(200, []) })
    open()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: '+ Add city' }))
    await user.type(screen.getByLabelText('City'), 'Osaka')
    await user.type(screen.getByLabelText('Arrive'), '2027-07-01')
    await user.type(screen.getByLabelText('Leave'), '2027-07-02')
    await user.click(screen.getByRole('button', { name: 'Add City' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/within the trip/)
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('edits via PUT, toggles fixed, removes after confirming, shows server errors', async () => {
    const calls = mockApi({
      'PUT /api/trips/t1/cities/c2': () => json(200, {}),
      'DELETE /api/trips/t1/cities/c2': () => json(409, { detail: 'Cannot remove the last city' }),
    })
    vi.stubGlobal('confirm', () => true)
    open(trip({ cities: [kyoto] }))
    const user = userEvent.setup()
    await user.click(screen.getByRole('checkbox', { name: 'Fixed dates for Kyoto' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ name: 'Kyoto', locked: true }))
    await user.click(screen.getByRole('button', { name: 'Edit Kyoto' }))
    await user.clear(screen.getByLabelText('Leave'))
    await user.type(screen.getByLabelText('Leave'), '2027-06-11')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(2))
    expect(calls.filter((c) => c.method === 'PUT')[1].body).toMatchObject({ startDate: '2027-06-11', endDate: '2027-06-11' })
    await user.click(screen.getByRole('button', { name: 'Remove Kyoto' }))
    expect(await screen.findByText('Cannot remove the last city')).toBeInTheDocument()
  })

  it('is read-only for viewers', () => {
    open(trip({ role: 'VIEWER', cities: [kyoto] }))
    const list = screen.getByRole('list', { name: 'Cities' })
    expect(within(list).getByText('Kyoto')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Edit|Remove|Add city/ })).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
  })
})
