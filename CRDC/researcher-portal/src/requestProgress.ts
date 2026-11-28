// Pure helpers for the researcher's request-tracking view: how far each service
// has progressed, and who has to act next. No Supabase calls here, so the rules
// can be unit-tested without a database.

export type Decision = 'pending' | 'revisions' | 'accepted' | 'rejected'
export type ReceiptStatus = 'awaiting_receipt' | 'pending_review' | 'rejected' | 'verified'

export type ItemSnapshot = {
  item_id: number | string
  status_code: string | undefined
  payment?: { receipt_status: ReceiptStatus; payment_order_no: string | null } | null
  decision?: Decision | null
}

export type HistorySnapshot = { item_id: number | string; status_code: string | undefined; changed_at: string; note: string | null }

// REVISIONS is not a step of its own: it sits on the "in progress" step, shown as needing attention.
export const STAGES = ['SUBMITTED', 'PAYMENT_ORDER', 'PAID', 'IN_PROGRESS', 'COMPLETED', 'DELIVERED'] as const
export const STAGE_COUNT = STAGES.length

export type Tone = 'progress' | 'attention' | 'done'
export type ItemProgress = { step: number; total: number; tone: Tone }

export function itemProgress(code: string | undefined): ItemProgress {
  if (code === 'REVISIONS') return { step: STAGES.indexOf('IN_PROGRESS') + 1, total: STAGE_COUNT, tone: 'attention' }
  const index = STAGES.indexOf((code ?? '') as typeof STAGES[number])
  if (index === STAGE_COUNT - 1) return { step: STAGE_COUNT, total: STAGE_COUNT, tone: 'done' }
  return { step: index + 1, total: STAGE_COUNT, tone: 'progress' }
}

export type NextAction =
  | 'revisions' | 'receipt_rejected' | 'upload_receipt'
  | 'receipt_review' | 'awaiting_order' | 'working' | 'awaiting_delivery' | 'done'

export const RESEARCHER_ACTIONS: ReadonlySet<NextAction> = new Set(['revisions', 'receipt_rejected', 'upload_receipt'])

export type RequestSummary = {
  progress: ItemProgress
  action: NextAction
  needsAction: boolean
  deliveredCount: number
  itemCount: number
  revisionNote: string | null
  lastUpdate: string | null
  rejectedPublication: boolean
}

export function summarizeRequest(items: ItemSnapshot[], history: HistorySnapshot[]): RequestSummary {
  const progresses = items.map((item) => itemProgress(item.status_code))
  // A request is only as far along as its slowest service.
  const slowest = progresses.length
    ? progresses.reduce((low, next) => (next.step < low.step ? next : low))
    : itemProgress('SUBMITTED')
  const anyRevisions = items.some((item) => item.status_code === 'REVISIONS')
  const progress = slowest
  const deliveredCount = items.filter((item) => item.status_code === 'DELIVERED').length
  const awaitingPayment = items.filter((item) => item.status_code === 'PAYMENT_ORDER')

  let action: NextAction
  if (anyRevisions) action = 'revisions'
  else if (awaitingPayment.some((item) => item.payment?.receipt_status === 'rejected')) action = 'receipt_rejected'
  else if (awaitingPayment.some((item) => item.payment?.receipt_status === 'awaiting_receipt' && item.payment.payment_order_no !== null)) action = 'upload_receipt'
  else if (items.some((item) => item.payment?.receipt_status === 'pending_review')) action = 'receipt_review'
  else if (items.length > 0 && deliveredCount === items.length) action = 'done'
  else if (slowest.step <= 2) action = 'awaiting_order'
  else if (items.every((item) => item.status_code === 'COMPLETED' || item.status_code === 'DELIVERED')) action = 'awaiting_delivery'
  else action = 'working'

  const itemIds = new Set(items.map((item) => String(item.item_id)))
  const revisionItems = new Set(items.filter((item) => item.status_code === 'REVISIONS').map((item) => String(item.item_id)))
  let revisionNote: string | null = null
  let revisionAt = ''
  let lastUpdate: string | null = null
  for (const event of history) {
    if (!itemIds.has(String(event.item_id))) continue
    if (lastUpdate === null || event.changed_at > lastUpdate) lastUpdate = event.changed_at
    if (revisionItems.has(String(event.item_id)) && event.status_code === 'REVISIONS' && event.note?.trim() && event.changed_at >= revisionAt) {
      revisionAt = event.changed_at
      revisionNote = event.note.trim()
    }
  }

  return {
    progress,
    action,
    needsAction: RESEARCHER_ACTIONS.has(action),
    deliveredCount,
    itemCount: items.length,
    revisionNote,
    lastUpdate,
    rejectedPublication: items.some((item) => item.decision === 'rejected'),
  }
}

export const ACTION_TEXT: Record<NextAction, { ar: string; en: string }> = {
  revisions: { ar: 'مطلوب منك: اقرأ ملاحظات التعديل وأرسل النسخة المعدّلة', en: 'Action needed: read the revision notes and send the revised version' },
  receipt_rejected: { ar: 'مطلوب منك: رُفض إيصال السداد، ارفعه مرة أخرى', en: 'Action needed: your payment receipt was rejected, upload it again' },
  upload_receipt: { ar: 'مطلوب منك: ارفع إيصال السداد', en: 'Action needed: upload your payment receipt' },
  receipt_review: { ar: 'لدى المركز: مراجعة إيصال السداد', en: 'With the center: reviewing your payment receipt' },
  awaiting_order: { ar: 'لدى المركز: إصدار إذن الدفع', en: 'With the center: issuing the payment order' },
  working: { ar: 'لدى المركز: العمل جارٍ على طلبك', en: 'With the center: work on your request is under way' },
  awaiting_delivery: { ar: 'لدى المركز: اكتملت الخدمة وجارٍ التسليم', en: 'With the center: the service is complete and being delivered' },
  done: { ar: 'اكتمل الطلب', en: 'Request complete' },
}

// "today", "yesterday", "3 days ago" — whole days only.
export function relativeDays(iso: string, lang: 'ar' | 'en', now: Date = new Date()): string {
  const day = 24 * 60 * 60 * 1000
  const startOf = (date: Date) => Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  const diff = Math.round((startOf(new Date(iso)) - startOf(now)) / day)
  return new Intl.RelativeTimeFormat(lang === 'en' ? 'en-US' : 'ar-EG', { numeric: 'auto' }).format(Math.min(diff, 0), 'day')
}
