import { expect, it } from 'vitest'
import { dest } from './test-utils'
import { diffPlan } from './optimize'
import type { PlanResult } from './types'

it('classifies every kind of stop', () => {
  const destinations = [
    dest('new', null, null), dest('moved', 2, 0, { startTime: '11:00:00' }), dest('time', 0, 0, { startTime: '16:30:00' }),
    dest('o1', 1, 0), dest('o2', 1, 1), dest('same', 3, 0), dest('lock', 3, 1, { locked: true }),
    dest('over', null, null), dest('rev', null, null), dest('revPlaced', 4, 0), dest('gone', 4, 1),
  ]
  const it_ = (id: string, dayIndex: number | null, position: number | null, startTime: string | null) => ({ id, dayIndex, position, startTime })
  const result: PlanResult = {
    items: [
      it_('new', 0, 1, '12:00'), it_('moved', 1, 2, '10:00'), it_('time', 0, 0, '14:00'),
      it_('o1', 1, 1, '09:00'), it_('o2', 1, 0, '09:00'), // swapped
      it_('same', 3, 0, '09:00'), it_('lock', 3, 1, '09:00'),
      it_('over', null, null, null), it_('rev', null, null, null), it_('revPlaced', 4, 0, '09:00'),
      it_('gone', 2, 0, '09:00'), // leaves day 4: must not make revPlaced look reordered
    ],
    moved: [], added: [], unscheduled: ['over'], keptLocked: ['lock'], needsReview: [{ id: 'rev', reason: 'No map location' }, { id: 'revPlaced', reason: 'Runs late' }],
    scheduled: 8, total: 11, explanation: '', notes: [],
  }
  const kinds = Object.fromEntries(diffPlan(destinations, result).map((e) => [e.id, e.kind]))
  expect(kinds).toEqual({
    new: 'new', moved: 'moved', time: 'time', o1: 'order', o2: 'order', same: 'unchanged', lock: 'locked',
    over: 'unscheduled', rev: 'review', revPlaced: 'unchanged', gone: 'moved',
  })
  const e = diffPlan(destinations, result)
  expect(e.find((x) => x.id === 'moved')).toMatchObject({ from: { day: 2, time: '11:00' }, to: { day: 1, time: '10:00' } })
  expect(e.find((x) => x.id === 'revPlaced')?.review).toBe('Runs late')
})
