import { expect, test } from '@playwright/test'
import { itemProgress, relativeDays, summarizeRequest, type ItemSnapshot } from '../src/requestProgress'

const item = (id: number, status_code: string, extra: Partial<ItemSnapshot> = {}): ItemSnapshot => ({ item_id: id, status_code, ...extra })

test('each status maps to its stage, with revisions on the in-progress stage and marked for attention', () => {
  expect(itemProgress('SUBMITTED')).toEqual({ step: 1, total: 6, tone: 'progress' })
  expect(itemProgress('PAYMENT_ORDER').step).toBe(2)
  expect(itemProgress('IN_PROGRESS')).toEqual({ step: 4, total: 6, tone: 'progress' })
  expect(itemProgress('REVISIONS')).toEqual({ step: 4, total: 6, tone: 'attention' })
  expect(itemProgress('COMPLETED')).toEqual({ step: 5, total: 6, tone: 'progress' })
  expect(itemProgress('DELIVERED')).toEqual({ step: 6, total: 6, tone: 'done' })
})

test('a request with several services shows its slowest service and counts deliveries', () => {
  const summary = summarizeRequest([item(1, 'DELIVERED'), item(2, 'PAYMENT_ORDER')], [])
  expect(summary.progress.step).toBe(2)
  expect(summary.deliveredCount).toBe(1)
  expect(summary.itemCount).toBe(2)
  expect(summary.action).not.toBe('done')
})

test('the researcher is asked to act only for revisions, a rejected receipt, or a receipt still to upload', () => {
  const revisions = summarizeRequest([item(1, 'REVISIONS'), item(2, 'IN_PROGRESS')], [])
  expect(revisions).toMatchObject({ action: 'revisions', needsAction: true })

  const rejected = summarizeRequest([item(1, 'PAYMENT_ORDER', { payment: { receipt_status: 'rejected', payment_order_no: 'PO-1' } })], [])
  expect(rejected).toMatchObject({ action: 'receipt_rejected', needsAction: true })

  const upload = summarizeRequest([item(1, 'PAYMENT_ORDER', { payment: { receipt_status: 'awaiting_receipt', payment_order_no: 'PO-1' } })], [])
  expect(upload).toMatchObject({ action: 'upload_receipt', needsAction: true })

  // Without a payment-order number the researcher has nothing to pay against yet.
  const noOrder = summarizeRequest([item(1, 'PAYMENT_ORDER', { payment: { receipt_status: 'awaiting_receipt', payment_order_no: null } })], [])
  expect(noOrder).toMatchObject({ action: 'awaiting_order', needsAction: false })

  const review = summarizeRequest([item(1, 'PAYMENT_ORDER', { payment: { receipt_status: 'pending_review', payment_order_no: 'PO-1' } })], [])
  expect(review).toMatchObject({ action: 'receipt_review', needsAction: false })

  expect(summarizeRequest([item(1, 'SUBMITTED')], []).action).toBe('awaiting_order')
  expect(summarizeRequest([item(1, 'IN_PROGRESS')], []).action).toBe('working')
  expect(summarizeRequest([item(1, 'COMPLETED'), item(2, 'DELIVERED')], []).action).toBe('awaiting_delivery')
  expect(summarizeRequest([item(1, 'DELIVERED'), item(2, 'DELIVERED')], [])).toMatchObject({ action: 'done', needsAction: false })
})

test('the revision note is the latest note on an item still in revisions; last update covers every item', () => {
  const summary = summarizeRequest([item(1, 'REVISIONS'), item(2, 'IN_PROGRESS')], [
    { item_id: 1, status_code: 'REVISIONS', changed_at: '2026-11-01T10:00:00Z', note: 'older note' },
    { item_id: 1, status_code: 'IN_PROGRESS', changed_at: '2026-11-02T10:00:00Z', note: null },
    { item_id: 1, status_code: 'REVISIONS', changed_at: '2026-11-03T10:00:00Z', note: '  fix the tables  ' },
    { item_id: 2, status_code: 'REVISIONS', changed_at: '2026-11-05T10:00:00Z', note: 'item 2 is no longer in revisions' },
    { item_id: 99, status_code: 'REVISIONS', changed_at: '2026-11-09T10:00:00Z', note: 'another request' },
  ])
  expect(summary.revisionNote).toBe('fix the tables')
  expect(summary.lastUpdate).toBe('2026-11-05T10:00:00Z')
})

test('a rejected journal decision is flagged so a finished request is not shown as a success', () => {
  const summary = summarizeRequest([item(1, 'DELIVERED', { decision: 'rejected' })], [])
  expect(summary).toMatchObject({ action: 'done', rejectedPublication: true })
})

test('a revised file sent after the latest revisions request hands the turn back to the center', () => {
  const history = [{ item_id: 1, status_code: 'REVISIONS', changed_at: '2026-11-10T10:00:00.000000+00:00', note: 'fix chapter 3' }]
  expect(summarizeRequest([item(1, 'REVISIONS')], history, null)).toMatchObject({ action: 'revisions', needsAction: true })
  // A version sent for an earlier round of revisions does not count for this one.
  expect(summarizeRequest([item(1, 'REVISIONS')], history, '2026-11-01T10:00:00.000000+00:00')).toMatchObject({ action: 'revisions', needsAction: true })
  const sent = summarizeRequest([item(1, 'REVISIONS')], history, '2026-11-12T08:00:00.000000+00:00')
  expect(sent).toMatchObject({ action: 'revision_review', needsAction: false, lastUpdate: '2026-11-12T08:00:00.000000+00:00' })
})

test('last update counts calendar days in the reader\'s time zone, not UTC', () => {
  const previous = process.env.TZ
  process.env.TZ = 'Africa/Cairo'
  try {
    // 23:00 on the 28th and 01:00 on the 29th, Cairo time: both fall on the 28th in UTC.
    const event = new Date(2026, 10, 28, 23, 0).toISOString()
    const now = new Date(2026, 10, 29, 1, 0)
    expect(relativeDays(event, 'en', now)).toBe('yesterday')
    expect(relativeDays(new Date(2026, 10, 29, 0, 30).toISOString(), 'en', now)).toBe('today')
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
})
