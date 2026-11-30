import type { SupabaseClient } from '@supabase/supabase-js'

export type AssistantStaffRole =
  | 'admin' | 'reviewer' | 'publication_reviewer' | 'language_reviewer'
  | 'statistician' | 'digital_transformation_officer' | 'plagiarism_officer'
  | 'cashier' | 'viewer'

export type AssistantIdentity =
  | { kind: 'researcher'; researcherId: string }
  | { kind: 'staff'; role: AssistantStaffRole; staffId: string }

export function databaseIntent(question: string, kind: AssistantIdentity['kind']): 'researcher_status' | 'staff_assigned' | null {
  const q = question.toLowerCase()
  if (kind === 'researcher' && /(حالة|حاله|وصل|اتابع|متابعة|متابعه|status|progress|track).*(طلب|تقديم|استمارة|بحث|رسالة|رساله|application|submission|request|paper|thesis)|(طلب|تقديم|استمارة|بحث|رسالة|رساله|application|submission|request|paper|thesis).*(حالة|حاله|status|progress)/i.test(q)) {
    return 'researcher_status'
  }
  if (kind === 'staff' && /(طلباتى|طلباتي|المسند|المسندة|الشغل عندي|assigned|my queue|my work|requests assigned)/i.test(q)) {
    return 'staff_assigned'
  }
  return null
}

const STATUS_AR: Record<string, string> = {
  SUBMITTED: 'تم استلام الطلب',
  PAYMENT_ORDER: 'بانتظار إصدار/سداد إذن الدفع',
  PAID: 'تم السداد',
  IN_PROGRESS: 'العمل جارٍ',
  REVISIONS: 'مطلوب تعديل من الباحث',
  COMPLETED: 'اكتملت الخدمة',
  DELIVERED: 'تم التسليم',
}

const STATUS_EN: Record<string, string> = {
  SUBMITTED: 'Submitted',
  PAYMENT_ORDER: 'Awaiting payment order/payment',
  PAID: 'Paid',
  IN_PROGRESS: 'In progress',
  REVISIONS: 'Researcher revisions requested',
  COMPLETED: 'Service completed',
  DELIVERED: 'Delivered',
}

const isEnglish = (q: string) => !/[\u0600-\u06FF]/.test(q)

export async function answerDatabaseQuestion(
  supabase: SupabaseClient,
  identity: AssistantIdentity,
  question: string,
): Promise<string | null> {
  const intent = databaseIntent(question, identity.kind)
  if (!intent) return null
  const en = isEnglish(question)

  if (intent === 'researcher_status' && identity.kind === 'researcher') {
    const { data: requests, error } = await supabase.schema('crdc').from('service_requests')
      .select('request_id, work_title, created_at')
      .eq('researcher_id', identity.researcherId)
      .order('created_at', { ascending: false })
      .limit(5)
    if (error) throw error
    if (!requests?.length) return en ? 'I could not find any requests on your researcher account.' : 'مش لاقي طلبات مسجلة على حساب الباحث بتاعك.'
    const ids = requests.map((r) => r.request_id)
    const { data: items, error: itemError } = await supabase.schema('crdc').from('request_items')
      .select('request_id, status_id')
      .in('request_id', ids)
    if (itemError) throw itemError
    const statusIds = [...new Set((items ?? []).map((i) => i.status_id))]
    const { data: statuses, error: statusError } = statusIds.length
      ? await supabase.schema('crdc').from('request_statuses').select('status_id, code, name_ar, name_en').in('status_id', statusIds)
      : { data: [], error: null }
    if (statusError) throw statusError
    const statusById = new Map((statuses ?? []).map((s) => [s.status_id, s]))
    const grouped = new Map<string | number, string[]>()
    for (const item of items ?? []) {
      const status = statusById.get(item.status_id)
      const label = en ? (status?.name_en || STATUS_EN[status?.code ?? ''] || 'Status unavailable')
        : (status?.name_ar || STATUS_AR[status?.code ?? ''] || 'الحالة غير متاحة')
      grouped.set(item.request_id, [...(grouped.get(item.request_id) ?? []), label])
    }
    const lines = requests.map((r, index) => {
      const labels = [...new Set(grouped.get(r.request_id) ?? [])]
      return `${index + 1}. ${r.work_title || (en ? 'Research request' : 'طلب بحث')}: ${labels.join(en ? '; ' : '، ') || (en ? 'Status not available' : 'الحالة غير متاحة')}`
    })
    return (en ? 'Here is the latest status of your requests:' : 'دي آخر حالة للطلبات المسجلة على حسابك:') + '\n' + lines.join('\n')
  }

  if (intent === 'staff_assigned' && identity.kind === 'staff') {
    const allowed = ['admin', 'reviewer', 'publication_reviewer', 'language_reviewer', 'statistician', 'digital_transformation_officer', 'plagiarism_officer']
    if (!allowed.includes(identity.role)) {
      return en ? 'Your current staff role does not have an assigned-work queue available through Murshid.' : 'صلاحية حسابك الحالية لا تتيح عرض قائمة الأعمال المسندة من خلال مرشد.'
    }
    const { data, error } = await supabase.schema('crdc').rpc('staff_request_page', {
      p_after_created_at: null, p_after_request_id: null, p_direction: 'next',
      p_work_type: null, p_status_code: null, p_search: null,
    })
    if (error) throw error
    const rows = (data ?? []).slice(0, 5)
    if (!rows.length) return en ? 'There are no requests in your accessible work queue right now.' : 'مفيش طلبات ظاهرة في قائمة العمل المتاحة لحسابك حاليًا.'
    return (en ? 'Requests in your accessible work queue:' : 'الطلبات الموجودة في قائمة العمل المتاحة لحسابك:') + '\n' +
      rows.map((r: { work_title?: string; queue_status_code?: string }, i: number) => `${i + 1}. ${r.work_title || (en ? 'Research request' : 'طلب بحث')} — ${r.queue_status_code || (en ? 'Status unavailable' : 'الحالة غير متاحة')}`).join('\n')
  }
  return null
}
