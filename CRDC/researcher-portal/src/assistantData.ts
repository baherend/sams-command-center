import type { SupabaseClient } from '@supabase/supabase-js'
import { targetLabel, toItemTargets } from './serviceTarget.ts'

// Murshid's live-data answers. Two fixed questions only, each a typed query that runs as the
// signed-in user: RLS and the database's role checks decide what comes back. Nothing here builds
// SQL from chat text, and identity always comes from the authenticated app state.

export type AssistantStaffRole =
  | 'admin' | 'reviewer' | 'publication_reviewer' | 'language_reviewer'
  | 'statistician' | 'digital_transformation_officer' | 'plagiarism_officer'
  | 'cashier' | 'viewer'

export type AssistantIdentity =
  | { kind: 'researcher'; researcherId: string }
  | { kind: 'staff'; role: AssistantStaffRole; staffId: string }

export type DatabaseIntent = 'researcher_status' | 'staff_assigned'

/** A live answer and the two-step source shown under it, like the guide's source chain. */
export type LiveAnswer = { text: string; lang: 'ar' | 'en'; source: [string, string] }

// ---------------------------------------------------------------------------------------------
// Intent. Written against how researchers actually ask in Egyptian Arabic ("طلبي وصل لفين؟"),
// and checked in scripts/assistant-data-test.ts against every question in the guide's eval sets
// so that a procedural question ("أقدم بحثي فين؟") is never taken over by a status lookup.

// The asker's own work: a possessive noun, or "بتاعي / my" next to a work noun.
const OWN_NOUN = /(طلبي|طلباتي|بحثي|ابحاثي|أبحاثي|رسالتي|تقديمي|استمارتي|ورقتي)/
const WORK_NOUN = /(طلب|بحث|رسال|تقديم|استمار|ورق|request|paper|thesis|application|submission)/
const POSSESSIVE = /(بتاعي|بتاعتي|بتوعي|بتاعى|الخاص بي|الخاصة بي|\bmy\b)/
// Cues that can only mean "where has it got to".
const STRONG_CUE = /(حال[ةه]|وصل|واصل|اخبار|أخبار|مرحل[ةه]|اتأخر|اتاخر|متأخر|اتقبل|اترفض|اتراجع|status|progress|stage|update on|accepted|rejected|reviewed)/
// Cues that also appear in how-to questions; they count only when no how-to verb is present.
const WEAK_CUE = /(فين|متابع[ةه]|اتابع|أتابع|خلص|خلاص|where|track|done)/
// "What if my paper is rejected?" is a question about procedure, not about a live request.
const CONDITIONAL = /(^|[\s،,؟?])(لو|إذا|اذا|في حال[ةه]?|if)(\s|$)/
const HOW_TO = /(ازاي|إزاي|كيف|كيفية|طريقة|أقدم|اقدم|أقدّم|أرفع|ارفع|أنشر|انشر|أدفع|ادفع|أبعت|ابعت|أسجل|اسجل|\bhow\b|submit|upload|publish|\bpay\b|send)/

// Staff: their own work queue, or (admin) what still needs assigning.
const STAFF_QUEUE = /(طلباتي|طلباتى|المسند[ةه]?|مسند[ةه]? (لي|ليا|إلي|الي)|اللي عندي|اللى عندى|عندي كام|مستني(ني|اني)|مستنيا(ني)?|قايمتي|قائمتي|شغلي|الشغل عندي|محتاج(ة)? تعيين|تحتاج (إلى )?تعيين|مش متعين|غير معين|بدون تعيين|assigned|my queue|my work|my cases|my tasks|waiting (for|on) me|unassigned|needs? assign)/

export function databaseIntent(question: string, kind: AssistantIdentity['kind']): DatabaseIntent | null {
  const q = question.toLowerCase()
  if (kind === 'staff') return STAFF_QUEUE.test(q) ? 'staff_assigned' : null

  const own = OWN_NOUN.test(q) || (POSSESSIVE.test(q) && WORK_NOUN.test(q))
  if (!own || CONDITIONAL.test(q)) return null
  if (STRONG_CUE.test(q)) return 'researcher_status'
  if (WEAK_CUE.test(q) && !HOW_TO.test(q)) return 'researcher_status'
  return null
}

// ---------------------------------------------------------------------------------------------
// Labels.

const STATUS_AR: Record<string, string> = {
  SUBMITTED: 'تم استلام الطلب',
  PAYMENT_ORDER: 'بانتظار السداد',
  PAID: 'تم السداد',
  IN_PROGRESS: 'العمل جارٍ',
  REVISIONS: 'مطلوب تعديل من الباحث',
  COMPLETED: 'اكتملت الخدمة',
  DELIVERED: 'تم التسليم',
}

const STATUS_EN: Record<string, string> = {
  SUBMITTED: 'Submitted',
  PAYMENT_ORDER: 'Awaiting payment',
  PAID: 'Paid',
  IN_PROGRESS: 'In progress',
  REVISIONS: 'Researcher revisions requested',
  COMPLETED: 'Service completed',
  DELIVERED: 'Delivered',
}

const QUEUE_AR: Record<string, string> = { MIXED: 'حالات متعددة', NO_ITEMS: 'بدون خدمات' }
const QUEUE_EN: Record<string, string> = { MIXED: 'Mixed statuses', NO_ITEMS: 'No service items' }

/** Readable label for a status or queue code; never shows the raw code to the user. */
export function statusLabel(code: string | null | undefined, en: boolean): string {
  const key = code ?? ''
  return (en ? (STATUS_EN[key] ?? QUEUE_EN[key]) : (STATUS_AR[key] ?? QUEUE_AR[key]))
    ?? (en ? 'Status unavailable' : 'الحالة غير متاحة')
}

/** Whole days since a timestamp, in the reader's local calendar. */
export function daysSince(iso: string, now: Date = new Date()): number {
  const then = new Date(iso)
  const a = new Date(then.getFullYear(), then.getMonth(), then.getDate()).getTime()
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  return Math.max(0, Math.round((b - a) / 86_400_000))
}

export function waitingText(days: number, en: boolean): string {
  if (en) return days === 0 ? 'since today' : days === 1 ? 'waiting 1 day' : `waiting ${days} days`
  return days === 0 ? 'منذ اليوم' : days === 1 ? 'منذ يوم' : days === 2 ? 'منذ يومين' : days <= 10 ? `منذ ${days} أيام` : `منذ ${days} يومًا`
}

const OPEN_CODES = ['SUBMITTED', 'PAYMENT_ORDER', 'PAID', 'IN_PROGRESS', 'REVISIONS']
const SHOWN = 5
const OPERATIONAL: AssistantStaffRole[] = ['admin', 'reviewer', 'publication_reviewer', 'language_reviewer', 'statistician', 'digital_transformation_officer', 'plagiarism_officer']

const isEnglish = (q: string) => !/[؀-ۿ]/.test(q)
const title = (t: string | null | undefined, en: boolean) => t?.trim() || (en ? 'Untitled request' : 'طلب بدون عنوان')

type StatusRow = { status_id: number; code: string }
type ServiceRow = { service_id: number; name_ar: string; name_en: string | null }

async function serviceNames(db: ReturnType<SupabaseClient['schema']>, ids: number[], en: boolean): Promise<Map<number, string>> {
  if (!ids.length) return new Map()
  const { data, error } = await db.from('services').select('service_id, name_ar, name_en').in('service_id', ids)
  if (error) throw error
  return new Map(((data ?? []) as ServiceRow[]).map((s) => [s.service_id, (en && s.name_en) || s.name_ar]))
}

// ---------------------------------------------------------------------------------------------

export async function answerDatabaseQuestion(
  supabase: SupabaseClient,
  identity: AssistantIdentity,
  question: string,
): Promise<LiveAnswer | null> {
  const intent = databaseIntent(question, identity.kind)
  if (!intent) return null
  const en = isEnglish(question)
  const lang = en ? 'en' : 'ar'
  const db = supabase.schema('crdc')

  if (intent === 'researcher_status' && identity.kind === 'researcher') {
    const source: [string, string] = en ? ['Your account', 'Your requests'] : ['حسابك', 'طلباتك']
    const { data: requests, error, count } = await db.from('service_requests')
      .select('request_id, work_title, created_at', { count: 'exact' })
      .eq('researcher_id', identity.researcherId)
      .order('created_at', { ascending: false })
      .limit(SHOWN)
    if (error) throw error
    if (!requests?.length) {
      return { lang, source, text: en ? 'You have no requests yet. You can start one from "New request".' : 'لا توجد طلبات على حسابك بعد. يمكنك تقديم طلب من «طلب جديد».' }
    }
    const ids = requests.map((r) => r.request_id)
    const { data: items, error: itemError } = await db.from('request_items').select('request_id, service_id, status_id').in('request_id', ids).order('item_id')
    if (itemError) throw itemError
    const names = await serviceNames(db, [...new Set((items ?? []).map((i) => i.service_id as number))], en)
    const { data: statuses, error: statusError } = await db.from('request_statuses').select('status_id, code')
    if (statusError) throw statusError
    const codeById = new Map(((statuses ?? []) as StatusRow[]).map((s) => [s.status_id, s.code]))
    const labels = new Map<number, string[]>()
    for (const item of items ?? []) {
      const service = names.get(item.service_id)
      const label = `${service ? `${service}: ` : ''}${statusLabel(codeById.get(item.status_id), en)}`
      labels.set(item.request_id, [...(labels.get(item.request_id) ?? []), label])
    }
    // One line per request, then one line per service, so a request with two services is not ambiguous.
    const lines = requests.map((r, i) => `${i + 1}. ${title(r.work_title, en)}\n${(labels.get(r.request_id) ?? [statusLabel(null, en)]).map((l) => `• ${l}`).join('\n')}`)
    const total = count ?? requests.length
    const head = en ? 'Latest status of your requests:' : 'آخر حالة لطلباتك:'
    const more = total > requests.length
      ? '\n' + (en ? `Showing the latest ${requests.length} of ${total}. Open "My requests" for the rest.` : `هذه أحدث ${requests.length} من ${total} طلبات. افتح «طلباتي» لرؤية الباقي.`)
      : ''
    return { lang, source, text: `${head}\n${lines.join('\n')}${more}` }
  }

  if (intent === 'staff_assigned' && identity.kind === 'staff') {
    const admin = identity.role === 'admin'
    const source: [string, string] = en ? ['Your account', admin ? 'Unassigned work' : 'Your work queue'] : ['حسابك', admin ? 'بنود بدون تعيين' : 'قائمة عملك']
    if (!OPERATIONAL.includes(identity.role)) {
      return { lang, source, text: en ? 'Your role has no assigned-work queue.' : 'لا توجد قائمة أعمال مسندة لدورك الحالي.' }
    }
    const { data: statuses, error: statusError } = await db.from('request_statuses').select('status_id, code')
    if (statusError) throw statusError
    const statusRows = (statuses ?? []) as StatusRow[]
    const codeById = new Map(statusRows.map((s) => [s.status_id, s.code]))
    const openIds = statusRows.filter((s) => OPEN_CODES.includes(s.code)).map((s) => s.status_id)

    // Oldest first: what has waited longest is what needs attention. Admins are never assigned
    // items, so for them the useful queue is open items that nobody has been assigned to yet.
    const base = db.from('request_items')
      .select('item_id, request_id, service_id, status_id, created_at', { count: 'exact' })
      .in('status_id', openIds)
    const scoped = admin ? base.is('assigned_staff_id', null) : base.eq('assigned_staff_id', identity.staffId)
    const { data: items, error, count } = await scoped.order('created_at', { ascending: true }).limit(SHOWN)
    if (error) throw error
    if (!items?.length) {
      return { lang, source, text: admin
        ? (en ? 'Every open item is assigned.' : 'كل البنود المفتوحة مُسندة.')
        : (en ? 'Nothing is waiting for you right now.' : 'لا يوجد عمل مُسند إليك حاليًا.') }
    }
    const requestIds = [...new Set(items.map((i) => i.request_id))]
    const { data: requests, error: requestError } = await db.from('service_requests').select('request_id, work_title').in('request_id', requestIds)
    if (requestError) throw requestError
    const titleById = new Map((requests ?? []).map((r) => [r.request_id, r.work_title as string]))
    const names = await serviceNames(db, [...new Set(items.map((i) => i.service_id as number))], en)
    // 20/30-day flags from the center's guide; optional, so a failure here only drops the flag.
    const { data: centerRows } = await db.rpc('get_item_center_days', { p_item_ids: items.map((i) => i.item_id) })
    const centerById = toItemTargets(centerRows)
    const lines = items.map((it, i) =>
      `${i + 1}. ${title(titleById.get(it.request_id), en)}\n• ${[names.get(it.service_id), statusLabel(codeById.get(it.status_id), en), waitingText(daysSince(it.created_at), en), targetLabel(centerById.get(it.item_id), en)].filter(Boolean).join(' — ')}`)
    const total = count ?? items.length
    const head = admin
      ? (en ? `${total} open item(s) need assigning, oldest first:` : `بنود مفتوحة تحتاج إلى تعيين (${total})، الأقدم أولًا:`)
      : (en ? `${total} open item(s) assigned to you, oldest first:` : `بنود مفتوحة مُسندة إليك (${total})، الأقدم أولًا:`)
    return { lang, source, text: `${head}\n${lines.join('\n')}` }
  }
  return null
}
