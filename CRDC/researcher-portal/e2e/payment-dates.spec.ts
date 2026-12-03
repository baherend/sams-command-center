import { expect, test } from '@playwright/test'
import { cairoToday, paymentOrderDate } from '../src/paymentDates'

const ORDER = 3 // status_id of the payment order status in these examples
const row = (item_id: number | string, status_id: number, changed_at: string) => ({ item_id, status_id, changed_at })

test('paymentOrderDate returns the Cairo calendar date of the earliest payment order event', () => {
  const history = [
    row(1, 1, '2026-12-01T08:00:00Z'),
    row(1, ORDER, '2026-12-02T10:00:00Z'),
    row(2, ORDER, '2026-12-02T09:00:00Z'),
  ]
  expect(paymentOrderDate(history, ORDER, [1, 2])).toBe('2026-12-02')
})

test('paymentOrderDate uses Cairo time, so a late-evening UTC event belongs to the next Cairo day', () => {
  expect(paymentOrderDate([row(1, ORDER, '2026-12-01T22:30:00Z')], ORDER, [1])).toBe('2026-12-02')
})

test('paymentOrderDate ignores other statuses and other items', () => {
  const history = [
    row(1, 1, '2026-11-20T10:00:00Z'),
    row(9, ORDER, '2026-11-25T10:00:00Z'),
    row(1, ORDER, '2026-12-02T10:00:00Z'),
  ]
  expect(paymentOrderDate(history, ORDER, [1])).toBe('2026-12-02')
  expect(paymentOrderDate(history, ORDER, ['1'])).toBe('2026-12-02')
})

test('paymentOrderDate returns null when there is no payment order event or no status id', () => {
  expect(paymentOrderDate([], ORDER, [1])).toBeNull()
  expect(paymentOrderDate([row(1, 1, '2026-12-02T10:00:00Z')], ORDER, [1])).toBeNull()
  expect(paymentOrderDate([row(1, ORDER, '2026-12-02T10:00:00Z')], undefined, [1])).toBeNull()
  expect(paymentOrderDate([row(1, ORDER, 'not-a-date')], ORDER, [1])).toBeNull()
})

test('cairoToday formats a moment as the Cairo calendar date', () => {
  expect(cairoToday(new Date('2026-12-01T22:30:00Z'))).toBe('2026-12-02')
  expect(cairoToday(new Date('2026-12-02T10:00:00Z'))).toBe('2026-12-02')
})
