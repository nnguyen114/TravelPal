import { describe, expect, it } from 'vitest'
import { bestTime, byDay, cityForDay, countdown, dayColor, dayDate, formatDay, formatDuration, formatRange, toInput, freeTime, dayRows, sideEntries } from './trip'
import type { City, Destination, Entry, Trip } from './types'

const city = (name: string, startDate: string | null = null, endDate: string | null = null): City =>
  ({ id: name, name, lat: null, lng: null, startDate, endDate, locked: false })
const dest = (id: string, dayIndex: number | null, position: number | null): Destination => ({
  id, name: id, address: null, lat: null, lng: null, providerId: null, notes: null, durationMin: 60,
  dayIndex, position, startTime: null, locked: false, flexibility: 'FLEXIBLE', version: 0,
  visitAfter: null, visitBefore: null, dayTrip: false, hintsSource: null,
})

describe('trip helpers', () => {
  it('computes and formats dates', () => {
    expect(dayDate({ startDate: '2027-06-30' }, 1)).toBe('2027-07-01')
    expect(formatDay('2027-06-10')).toBe('Thu, Jun 10')
    expect(formatRange('2027-06-10', '2027-06-17')).toBe('Jun 10 – 17')
    expect(formatRange('2027-06-28', '2027-07-02')).toBe('Jun 28 – Jul 2')
  })

  it('finds the city allocated to a day', () => {
    const cities = [city('Tokyo'), city('Kyoto', '2027-06-14', '2027-06-16')]
    expect(cityForDay(cities, '2027-06-15')?.name).toBe('Kyoto')
    expect(cityForDay(cities, '2027-06-10')?.name).toBe('Tokyo')
    expect(cityForDay([city('Osaka', '2027-06-01', '2027-06-02')], '2027-06-10')?.name).toBe('Osaka')
  })

  it('describes best times', () => {
    const tag = { visitAfter: null, visitBefore: null, dayTrip: false }
    expect(bestTime(tag)).toBe('')
    expect(bestTime({ ...tag, dayTrip: true, visitAfter: '09:00:00' })).toBe('Day trip')
    expect(bestTime({ ...tag, visitAfter: '20:00:00' })).toBe('Best after 20:00')
    expect(bestTime({ ...tag, visitBefore: '11:00:00' })).toBe('Best before 11:00')
    expect(bestTime({ ...tag, visitAfter: '10:00:00', visitBefore: '16:00:00' })).toBe('Best 10:00–16:00')
  })

  it('formats durations', () => {
    expect(formatDuration(null)).toBe('')
    expect(formatDuration(45)).toBe('45 min')
    expect(formatDuration(60)).toBe('1 hr')
    expect(formatDuration(90)).toBe('1 hr 30 min')
  })

  it('groups destinations into ordered days and ignores out-of-range ones', () => {
    const trip = { dayCount: 2 } as Trip
    const days = byDay(trip, [dest('b', 0, 1), dest('a', 0, 0), dest('idea', null, null), dest('c', 1, 0), dest('x', 5, 0)])
    expect(days.map((d) => d.map((x) => x.id))).toEqual([['a', 'b'], ['c']])
    expect(dayColor(7)).toBe(dayColor(0))
    expect(toInput(dest('a', 0, 0), { locked: true })).not.toHaveProperty('id')
  })
})

describe('countdown', () => {
  const on = (d: string) => new Date(`${d}T09:30:00`)
  it('counts down in days, weeks, then months', () => {
    expect(countdown('2027-04-02', '2027-04-05', on('2027-03-27'))).toBe('In 6 days')
    expect(countdown('2027-04-02', '2027-04-05', on('2027-03-05'))).toBe('In 4 weeks')
    expect(countdown('2027-04-02', '2027-04-05', on('2026-11-13'))).toBe('In 5 months')
    expect(countdown('2027-04-02', '2027-04-05', on('2027-04-01'))).toBe('Tomorrow')
  })
  it('follows the trip while it happens and after', () => {
    expect(countdown('2027-04-02', '2027-04-05', on('2027-04-02'))).toBe('Day 1 of 4')
    expect(countdown('2027-04-02', '2027-04-05', on('2027-04-05'))).toBe('Day 4 of 4')
    expect(countdown('2027-04-02', '2027-04-05', on('2027-04-06'))).toBe('Done. Hope it was great')
  })
})

const at = (id: string, startTime: string | null, durationMin: number | null = 60, position = 0): Destination =>
  ({ ...dest(id, 0, position), startTime, durationMin })
const ent = (title: string, kind: Entry['kind'], startTime: string | null, details: Entry['details'] = {}): Entry =>
  ({ id: title, dayIndex: 0, position: 0, kind, title, startTime, details, source: null, version: 0 })

describe('freeTime', () => {
  it('asks for times instead of claiming a gap when stops are untimed', () => {
    expect(freeTime([at('a', '09:00'), at('b', null), at('c', null)])).toEqual({ kind: 'untimed', count: 2 })
  })
  it('finds a genuinely free afternoon', () => {
    expect(freeTime([at('a', '09:00', 120)])).toEqual({ kind: 'gap', from: '11:00', to: '19:00' })
  })
  it('merges overlapping stops and assumes an hour when the duration is missing', () => {
    expect(freeTime([at('a', '09:00', 240), at('b', '10:00', 60), at('c', '14:00', null)])).toEqual({ kind: 'gap', from: '15:00', to: '19:00' })
  })
  it('counts timed entries as busy', () => {
    const dinner = ent('Dinner', 'MEAL', '17:00')
    expect(freeTime([at('a', '09:00', 60)], [ent('Lunch', 'MEAL', '12:00'), dinner])).toEqual({ kind: 'gap', from: '13:00', to: '17:00' })
    expect(freeTime([at('a', '09:00', 60)], [ent('Hotel', 'LODGING', '10:15'), ent('Lunch', 'MEAL', '12:00'), ent('Dinner', 'MEAL', '14:00'), ent('Tea', 'MEAL', '16:00'), ent('Late', 'MEAL', '17:30')])).toBeNull()
  })
  it('treats an overnight flight as busy from departure and again on arrival day', () => {
    const flight = ent('LAX → HND', 'FLIGHT', '10:15', { departs: '10:15', arrivesDay: 1, arrives: '15:20' })
    expect(freeTime([at('a', '09:00', 60)], [flight])).toBeNull()
    expect(freeTime([at('a', '16:00', 60)], [], [flight])).toEqual({ kind: 'gap', from: '17:00', to: '19:00' })
    expect(freeTime([at('a', '09:00', 60)], [], [flight])).toEqual({ kind: 'gap', from: '15:20', to: '19:00' })
  })
})

describe('freeTime multi-day flights', () => {
  const fl = (dayIndex: number, arrivesDay: number, arrives: string) =>
    ({ ...ent('F' + dayIndex, 'FLIGHT', '22:00', { departs: '22:00', arrivesDay, arrives }), dayIndex })
  it('keeps intermediate days busy and arrival day busy until landing (offsets 2 and 3)', () => {
    const f = fl(0, 2, '14:00')
    expect(freeTime([], [], [], { entries: [f], dayIndex: 1 })).toBeNull()
    expect(freeTime([], [], [], { entries: [f], dayIndex: 2 })).toEqual({ kind: 'gap', from: '14:00', to: '19:00' })
    const g = fl(0, 3, '12:00')
    expect(freeTime([], [], [], { entries: [g], dayIndex: 2 })).toBeNull()
    expect(freeTime([], [], [], { entries: [g], dayIndex: 3 })).toEqual({ kind: 'gap', from: '12:00', to: '19:00' })
    expect(freeTime([], [], [], { entries: [g], dayIndex: 4 })).toEqual({ kind: 'gap', from: '09:00', to: '19:00' })
  })
  it('combines two overnight flights', () => {
    const entries = [fl(0, 1, '11:00'), fl(1, 1, '15:00')]
    expect(freeTime([], [], [], { entries, dayIndex: 1 })).toEqual({ kind: 'gap', from: '11:00', to: '19:00' })
    expect(freeTime([], [], [], { entries, dayIndex: 2 })).toEqual({ kind: 'gap', from: '15:00', to: '19:00' })
  })
})

describe('dayRows', () => {
  it('keeps visit order, slots timed entries by time, and flags stale stop times', () => {
    const stops = [at('late', '09:54', 60, 0), at('early', '08:30', 60, 1), at('noon', '12:00', 60, 2)]
    const rows = dayRows(stops, [ent('Dinner', 'MEAL', '19:00'), ent('Brunch', 'MEAL', '11:00'), ent('Note', 'NOTE', null)])
    expect(rows.map((r) => (r.type === 'stop' ? r.stop.id : r.entry.title))).toEqual(['late', 'early', 'Brunch', 'noon', 'Dinner'])
    expect(rows.flatMap((r) => (r.type === 'stop' ? [r.outOfOrder] : []))).toEqual([false, true, false])
  })
  it('puts notes, choices and untimed entries aside', () => {
    expect(sideEntries([ent('n', 'NOTE', '10:00'), ent('c', 'CHOICE', null), ent('m', 'MEAL', '12:00'), ent('u', 'MEAL', null)]).map((e) => e.title)).toEqual(['n', 'c', 'u'])
  })
})
