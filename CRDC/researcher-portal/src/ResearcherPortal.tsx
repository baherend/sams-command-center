import { HeaderControls } from './headerControls'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { supabase } from './supabase'
import { friendlyErrorText, UiError, useSingleFlight, type LocalizedText } from './errors'
import { useI18n, pickName, type Lang } from './i18n'
import ResearcherGuideHome from './ResearcherGuideHome'
import ResearcherProfileView from './ResearcherProfileView'
import { ACTION_TEXT, itemProgress, relativeDays, summarizeRequest, type ItemProgress, type ItemSnapshot, type ReceiptStatus, type RequestSummary } from './requestProgress'

type ApplicantType = 'egyptian' | 'foreign'
type WorkType = 'thesis' | 'paper'
type View = 'home' | 'catalog' | 'requests' | 'profile'

type ResearcherProfile = {
  researcher_id: string
  full_name: string
  applicant_type: ApplicantType
  email: string
  degree_id: number | null
  degree_name: string | null
  degree_name_en?: string | null
  specialty: string | null
  nationality: string | null
  national_id: string | null
  passport_no: string | null
  created_at: string
}

type Service = { service_id: number; code: string; name_ar: string; name_en?: string | null; is_active: boolean }
type FeeOption = {
  fee_id: number
  service_id: number
  option_code: string
  applicant_type: ApplicantType
  currency: 'EGP' | 'USD'
  base_fee: number | string
  included_pages: number | null
  extra_page_fee: number | string | null
  certificate_fee: number | string
  requirement_code: string | null
}
type DegreeRequirement = { requirement_code: string; min_count: number; name_ar: string; name_en?: string | null }
type RequestRow = {
  request_id: number | string
  work_type: WorkType
  work_title: string
  page_count: number | null
  created_at: string
}
type StatusRow = { status_id: number; code: string; name_ar: string; name_en?: string | null; sort_order: number }
type ItemRow = {
  item_id: number | string
  request_id: number | string
  fee_id: number
  service_id: number
  status_id: number
  currency: string
  amount_due: number | string
  payment_id: number | string | null
  created_at: string
}
type HistoryRow = { history_id: number; item_id: number | string; status_id: number; changed_at: string; note: string | null }
type ListData = {
  items: { item_id: number | string; request_id: number | string; status_id: number; payment_id: number | string | null }[]
  payments: { payment_id: number | string; receipt_status: ReceiptStatus; payment_order_no: string | null }[]
  history: { item_id: number | string; status_id: number; changed_at: string; note: string | null }[]
  decisions: { item_id: number | string; decision: PublicationRow['decision'] }[]
  versions: { request_id: number | string; uploaded_at: string }[]
}
type FileVersionRow = { version_id: number; version_no: number; uploaded_at: string }
const EMPTY_LIST: ListData = { items: [], payments: [], history: [], decisions: [], versions: [] }
const RESEARCH_FILE_TYPES: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
}
const latestUpload = (rows: { uploaded_at: string }[]) => rows.reduce<string | null>((latest, row) => (latest === null || row.uploaded_at > latest ? row.uploaded_at : latest), null)
type PublicationRow = {
  submission_id: number
  item_id: number | string
  journal_id: number
  issue_id: number | null
  paper_language: 'ar' | 'en'
  decision: 'pending' | 'revisions' | 'accepted' | 'rejected'
  accepted_at: string | null
}
type PaymentRow = {
  payment_id: number | string
  payment_order_no: string | null
  receipt_no: string | null
  amount: number | string
  currency: string
  channel: string
  paid_at: string | null
  receipt_status: 'awaiting_receipt' | 'pending_review' | 'rejected' | 'verified'
  receipt_storage_path: string | null
  submitted_by_researcher_at: string | null
  rejection_reason: string | null
}

const statusName = (status: StatusRow | undefined, lang: Lang = 'ar') => status ? pickName(status, lang) : (lang === 'en' ? 'Unspecified' : 'غير محدد')
const formatDate = (value: string | null | undefined, lang: Lang = 'ar') =>
  value ? new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'ar-EG', { dateStyle: 'medium' }).format(new Date(value)) : '—'
const money = (amount: number | string, currency: string, lang: Lang = 'ar') =>
  new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'ar-EG', { maximumFractionDigits: 2 }).format(Number(amount)) + ` ${currency}`
// Amounts mix digits with a Latin currency code; isolate them so they do not get reordered inside RTL text.
const Money = ({ amount, currency }: { amount: number | string; currency: string }) => {
  const { lang } = useI18n()
  return <span dir="ltr">{money(amount, currency, lang)}</span>
}
const Ltr = ({ children }: { children: string }) => <span dir="ltr">{children}</span>

const PORTAL_NAV_ICONS: Record<View, string> = {
  home: 'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5zM8 7h7',
  catalog: 'M12 5v14M5 12h14',
  requests: 'M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2',
  profile: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 20a7 7 0 0 1 14 0',
}
function PortalNavIcon({ path }: { path: string }) {
  return <svg className="public-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={path} /></svg>
}
export default function ResearcherPortal({ profile, onSignOut, onProfileUpdated }: { profile: ResearcherProfile; onSignOut: () => void; onProfileUpdated: (profile: ResearcherProfile) => void }) {
  const { t, lang, dir, isEn } = useI18n()
  const [view, setView] = useState<View>('catalog')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const menuToggleRef = useRef<HTMLButtonElement>(null)
  const sidebarRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!drawerOpen) return
    sidebarRef.current?.querySelector<HTMLElement>('nav button')?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setDrawerOpen(false); menuToggleRef.current?.focus(); return }
      if (event.key !== 'Tab') return
      const items = Array.from(sidebarRef.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])') ?? [])
      if (!items.length) return
      const first = items[0], last = items[items.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [drawerOpen])
  const [services, setServices] = useState<Service[]>([])
  const [fees, setFees] = useState<FeeOption[]>([])
  const [requirements, setRequirements] = useState<DegreeRequirement[]>([])
  const [requests, setRequests] = useState<RequestRow[]>([])
  const [requestStatusIds, setRequestStatusIds] = useState<Map<string, number[]>>(new Map())
  const [listData, setListData] = useState<ListData>(EMPTY_LIST)
  const [statuses, setStatuses] = useState<StatusRow[]>([])
  const [detail, setDetail] = useState<{
    request: RequestRow
    items: ItemRow[]
    fees: FeeOption[]
    services: Service[]
    history: HistoryRow[]
    statuses: StatusRow[]
    publications: PublicationRow[]
    journals: { journal_id: number; name_ar: string; name_en?: string | null }[]
    issues: { issue_id: number; issue_year: number; issue_month: number }[]
    payments: PaymentRow[]
    versions: FileVersionRow[]
  } | null>(null)
  const [workType, setWorkType] = useState<WorkType>('thesis')
  const [selectedFeeIds, setSelectedFeeIds] = useState<number[]>([])
  const [loading, setLoading] = useState(true)
  const [detailLoading, setDetailLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const singleFlight = useSingleFlight()
  const [error, setError] = useState<LocalizedText | null>(null)
  const [notice, setNotice] = useState<LocalizedText | null>(null)

  const loadCatalog = useCallback(async () => {
    if (!supabase) return
    const [{ data: serviceRows, error: serviceError }, { data: statusRows, error: statusError }] = await Promise.all([
      supabase.schema('crdc').from('services').select('service_id, code, name_ar, name_en, is_active').eq('is_active', true).order('service_id'),
      supabase.schema('crdc').from('request_statuses').select('status_id, code, name_ar, name_en, sort_order').order('sort_order'),
    ])
    if (serviceError) throw serviceError
    if (statusError) throw statusError
    const activeServices = (serviceRows ?? []) as Service[]
    setServices(activeServices)
    setStatuses((statusRows ?? []) as StatusRow[])

    if (activeServices.length) {
      const { data: feeRows, error: feeError } = await supabase.schema('crdc').from('fee_schedule')
        .select('fee_id, service_id, option_code, applicant_type, currency, base_fee, included_pages, extra_page_fee, certificate_fee, requirement_code')
        .eq('applicant_type', profile.applicant_type)
        .eq('currency', profile.applicant_type === 'egyptian' ? 'EGP' : 'USD')
        .in('service_id', activeServices.map((service) => service.service_id))
        .order('service_id').order('fee_id')
      if (feeError) throw feeError
      setFees((feeRows ?? []) as FeeOption[])
    } else setFees([])

    if (profile.degree_id) {
      const { data: requirementRows, error: requirementError } = await supabase.schema('crdc').from('degree_requirements')
        .select('requirement_code, min_count').eq('degree_id', profile.degree_id)
      if (requirementError) throw requirementError
      const rows = requirementRows ?? []
      if (rows.length) {
        const { data: typeRows, error: typeError } = await supabase.schema('crdc').from('requirement_types')
          .select('requirement_code, name_ar, name_en').in('requirement_code', rows.map((row) => row.requirement_code))
        if (typeError) throw typeError
        const labels = new Map((typeRows ?? []).map((row) => [row.requirement_code, row.name_ar]))
        setRequirements(rows.map((row) => ({ ...row, name_ar: labels.get(row.requirement_code) ?? row.requirement_code })) as DegreeRequirement[])
      } else setRequirements([])
    } else setRequirements([])
  }, [profile.applicant_type, profile.degree_id])

  const loadRequests = useCallback(async () => {
    if (!supabase) return
    const { data, error: queryError } = await supabase.schema('crdc').from('service_requests')
      .select('request_id, work_type, work_title, page_count, created_at')
      .eq('researcher_id', profile.researcher_id).order('created_at', { ascending: false })
    if (queryError) throw queryError
    setRequests((data ?? []) as RequestRow[])
    const requestIds = (data ?? []).map((request) => request.request_id)
    if (requestIds.length) {
      const { data: itemRows, error: itemError } = await supabase.schema('crdc').from('request_items')
        .select('item_id, request_id, status_id, payment_id').in('request_id', requestIds)
      if (itemError) throw itemError
      const items = (itemRows ?? []) as ListData['items']
      const grouped = new Map<string, number[]>()
      for (const item of items) {
        const key = String(item.request_id)
        grouped.set(key, [...(grouped.get(key) ?? []), item.status_id])
      }
      setRequestStatusIds(grouped)
      // Progress and "who acts next" for each card. RLS limits every query to this researcher's rows.
      const itemIds = items.map((item) => String(item.item_id))
      const paymentIds = [...new Set(items.flatMap((item) => item.payment_id ? [String(item.payment_id)] : []))]
      const [paymentsResult, historyResult, decisionsResult, versionsResult] = await Promise.all([
        paymentIds.length ? supabase.schema('crdc').from('payments').select('payment_id, receipt_status, payment_order_no').in('payment_id', paymentIds) : Promise.resolve({ data: [], error: null }),
        itemIds.length ? supabase.schema('crdc').from('request_status_history').select('item_id, status_id, changed_at, note').in('item_id', itemIds) : Promise.resolve({ data: [], error: null }),
        itemIds.length ? supabase.schema('crdc').from('publication_submissions').select('item_id, decision').in('item_id', itemIds) : Promise.resolve({ data: [], error: null }),
        supabase.schema('crdc').from('research_file_versions').select('request_id, uploaded_at').in('request_id', requestIds),
      ])
      for (const result of [paymentsResult, historyResult, decisionsResult, versionsResult]) if (result.error) throw result.error
      setListData({
        items,
        payments: (paymentsResult.data ?? []) as ListData['payments'],
        history: (historyResult.data ?? []) as ListData['history'],
        decisions: (decisionsResult.data ?? []) as ListData['decisions'],
        versions: (versionsResult.data ?? []) as ListData['versions'],
      })
    } else { setRequestStatusIds(new Map()); setListData(EMPTY_LIST) }
  }, [profile.researcher_id])

  useEffect(() => {
    let alive = true
    setLoading(true)
    void Promise.all([loadCatalog(), loadRequests()]).catch((loadError: unknown) => {
      if (alive) setError(friendlyErrorText(loadError))
    }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [loadCatalog, loadRequests])

  const loadRequestDetail = useCallback(async (requestId: string) => {
    if (!supabase) return
    setDetail(null)
    setDetailLoading(true)
    setError(null)
    try {
      const { data: request, error: requestError } = await supabase.schema('crdc').from('service_requests')
        .select('request_id, work_type, work_title, page_count, created_at')
        .eq('request_id', requestId).eq('researcher_id', profile.researcher_id).single()
      if (requestError) throw requestError
      const { data: itemRows, error: itemsError } = await supabase.schema('crdc').from('request_items')
        .select('item_id, request_id, fee_id, service_id, status_id, currency, amount_due, payment_id, created_at')
        .eq('request_id', requestId).order('created_at')
      if (itemsError) throw itemsError
      const items = (itemRows ?? []) as ItemRow[]
      const itemIds = items.map((item) => String(item.item_id))
      const feeIds = [...new Set(items.map((item) => item.fee_id))]
      const serviceIds = [...new Set(items.map((item) => item.service_id))]
      const paymentIds = [...new Set(items.flatMap((item) => item.payment_id ? [String(item.payment_id)] : []))]
      const [feesResult, servicesResult, historyResult, publicationResult, paymentsResult, statusResult, versionsResult] = await Promise.all([
        feeIds.length ? supabase.schema('crdc').from('fee_schedule').select('fee_id, service_id, option_code, applicant_type, currency, base_fee, included_pages, extra_page_fee, certificate_fee, requirement_code').in('fee_id', feeIds) : Promise.resolve({ data: [], error: null }),
        serviceIds.length ? supabase.schema('crdc').from('services').select('service_id, code, name_ar, name_en, is_active').in('service_id', serviceIds) : Promise.resolve({ data: [], error: null }),
        itemIds.length ? supabase.schema('crdc').from('request_status_history').select('history_id, item_id, status_id, changed_at, note').in('item_id', itemIds).order('changed_at') : Promise.resolve({ data: [], error: null }),
        itemIds.length ? supabase.schema('crdc').from('publication_submissions').select('submission_id, item_id, journal_id, issue_id, paper_language, decision, accepted_at').in('item_id', itemIds) : Promise.resolve({ data: [], error: null }),
        paymentIds.length ? supabase.schema('crdc').from('payments').select('payment_id, payment_order_no, receipt_no, amount, currency, channel, paid_at, receipt_status, receipt_storage_path, submitted_by_researcher_at, rejection_reason').in('payment_id', paymentIds) : Promise.resolve({ data: [], error: null }),
        supabase.schema('crdc').from('request_statuses').select('status_id, code, name_ar, name_en, sort_order').order('sort_order'),
        supabase.schema('crdc').from('research_file_versions').select('version_id, version_no, uploaded_at').eq('request_id', requestId).order('version_no'),
      ])
      for (const result of [feesResult, servicesResult, historyResult, publicationResult, paymentsResult, statusResult, versionsResult]) {
        if (result.error) throw result.error
      }
      const publications = (publicationResult.data ?? []) as PublicationRow[]
      const journalIds = [...new Set(publications.map((publication) => publication.journal_id))]
      const issueIds = [...new Set(publications.flatMap((publication) => publication.issue_id ? [publication.issue_id] : []))]
      const [journalsResult, issuesResult] = await Promise.all([
        journalIds.length ? supabase.schema('crdc').from('journals').select('journal_id, name_ar, name_en').in('journal_id', journalIds) : Promise.resolve({ data: [], error: null }),
        issueIds.length ? supabase.schema('crdc').from('journal_issues').select('issue_id, issue_year, issue_month').in('issue_id', issueIds) : Promise.resolve({ data: [], error: null }),
      ])
      if (journalsResult.error) throw journalsResult.error
      if (issuesResult.error) throw issuesResult.error
      setDetail({
        request: request as RequestRow,
        items,
        fees: (feesResult.data ?? []) as FeeOption[],
        services: (servicesResult.data ?? []) as Service[],
        history: (historyResult.data ?? []) as HistoryRow[],
        statuses: (statusResult.data ?? []) as StatusRow[],
        publications,
        journals: (journalsResult.data ?? []) as { journal_id: number; name_ar: string; name_en?: string | null }[],
        issues: (issuesResult.data ?? []) as { issue_id: number; issue_year: number; issue_month: number }[],
        payments: (paymentsResult.data ?? []) as PaymentRow[],
        versions: (versionsResult.data ?? []) as FileVersionRow[],
      })
      setView('requests')
    } catch (loadError) {
      setError(friendlyErrorText(loadError))
    } finally {
      setDetailLoading(false)
    }
  }, [profile.researcher_id])

  async function submitPaymentReceipt(payment: PaymentRow, formData: FormData) {
    if (!supabase || !detail) return
    const receiptNo = String(formData.get('receipt_no') ?? '').trim()
    const paidAt = String(formData.get('paid_at') ?? '')
    const channel = String(formData.get('channel') ?? '')
    const file = formData.get('receipt_file')
    if (!(file instanceof File) || file.size === 0) throw new UiError('اختر ملف الإيصال أولًا.', 'Please select the receipt file first.')
    if (file.size > 5 * 1024 * 1024) throw new UiError('يجب ألا يزيد حجم الإيصال على ٥ ميجابايت.', 'Receipt file size must be 5 MB or less.')
    const extensions: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' }
    const extension = extensions[file.type]
    if (!extension) throw new UiError('ارفع الإيصال بصيغة PDF أو JPG أو PNG.', 'Upload the receipt in PDF, JPG, or PNG format.')
    if (!receiptNo || receiptNo.length > 100) throw new UiError('أدخل رقم الإيصال في حدود ١٠٠ حرف.', 'Enter a receipt number within 100 characters.')
    if (!paidAt || paidAt > new Date().toISOString().slice(0, 10)) throw new UiError('اختر تاريخ سداد صحيحًا.', 'Please select a valid payment date.')

    const { data: userData, error: userError } = await supabase.auth.getUser()
    if (userError) throw userError
    if (!userData.user) throw new UiError('سجّل الدخول أولًا ثم حاول مرة أخرى.', 'Please sign in first and try again.')
    const path = `${userData.user.id}/${detail.request.request_id}/${payment.payment_id}/${crypto.randomUUID()}.${extension}`
    const { error: uploadError } = await supabase.storage.from('payment-receipts').upload(path, file, {
      contentType: file.type,
      upsert: false,
    })
    if (uploadError) throw uploadError
    const { error: rpcError } = await supabase.schema('crdc').rpc('submit_payment_receipt', {
      p_payment_id: Number(payment.payment_id),
      p_channel: channel,
      p_receipt_no: receiptNo,
      p_paid_at: paidAt,
      p_receipt_storage_path: path,
    })
    if (rpcError) throw rpcError
    await loadRequestDetail(String(detail.request.request_id))
    setNotice(channel === 'bank' ? { ar: 'وصل إيصال السداد البنكي للمراجعة، وستظهر لك النتيجة بعد الاعتماد.', en: 'Bank receipt submitted for review; results will appear after verification.' } : { ar: 'وصل إيصال السداد إلى الخزينة، وستظهر لك النتيجة بعد المراجعة.', en: 'Receipt submitted to treasury; results will appear after review.' })
  }

  // Upload every selected revision as its own immutable version in the private bucket.
  async function submitRevisedFile(formData: FormData) {
    if (!supabase || !detail) return
    const files = formData.getAll('revised_files').filter((value): value is File => value instanceof File && value.size > 0)
    if (!files.length) throw new UiError('اختر ملفًا واحدًا على الأقل للنسخة المعدّلة.', 'Select at least one revised file.')
    if (files.length > 20) throw new UiError('يمكن إرسال ٢٠ ملفًا كحد أقصى في المرة الواحدة.', 'You can send up to 20 files at a time.')
    const prepared = files.map((file) => ({ file, extension: RESEARCH_FILE_TYPES[file.type] }))
    if (prepared.some(({ extension }) => !extension)) throw new UiError('ارفع الملفات بصيغة PDF أو Word فقط.', 'Upload PDF or Word files only.')
    if (files.some((file) => file.size > 20 * 1024 * 1024)) throw new UiError('الحد الأقصى لحجم كل ملف ٢٠ ميجابايت.', 'Each file must be 20 MB or smaller.')
    const { data: userData, error: userError } = await supabase.auth.getUser()
    if (userError) throw userError
    if (!userData.user) throw new UiError('سجّل الدخول أولًا ثم حاول مرة أخرى.', 'Please sign in first and try again.')
    const requestId = String(detail.request.request_id)
    let sent = 0
    for (const { file, extension } of prepared) {
      const path = `${userData.user.id}/${requestId}/${crypto.randomUUID()}.${extension}`
      const { error: uploadError } = await supabase.storage.from('research-files').upload(path, file, { contentType: file.type, upsert: false })
      if (uploadError) {
        await Promise.all([loadRequestDetail(requestId), loadRequests()])
        throw sent
          ? new UiError({ ar: `تم إرسال ${sent} من أصل ${files.length} ملفات. تعذّر إرسال الباقي؛ تحقّق من النسخ المحفوظة قبل إعادة المحاولة.`, en: `${sent} of ${files.length} files were sent. The remaining files failed; check saved versions before retrying.` })
          : uploadError
      }
      const { error: rpcError } = await supabase.schema('crdc').rpc('submit_revised_research_file', { p_request_id: Number(requestId), p_path: path })
      if (rpcError) {
        await Promise.all([loadRequestDetail(requestId), loadRequests()])
        throw sent
          ? new UiError({ ar: `تم إرسال ${sent} من أصل ${files.length} ملفات. تعذّر تسجيل الملف التالي؛ تحقّق من النسخ المحفوظة قبل إعادة المحاولة.`, en: `${sent} of ${files.length} files were sent. The next file could not be registered; check saved versions before retrying.` })
          : rpcError
      }
      sent += 1
    }
    await Promise.all([loadRequestDetail(requestId), loadRequests()])
    setNotice({
      ar: files.length === 1 ? 'وصلت النسخة المعدّلة إلى المركز، وستتغير حالة الطلب بعد مراجعتها.' : `تم إرسال ${files.length} ملفات معدّلة إلى المركز بنجاح، وستظهر جميع النسخ للموظف للمراجعة.`,
      en: files.length === 1 ? 'Your revised version reached the center; the status will change after it is reviewed.' : `${files.length} revised files reached the center successfully; all versions are available to the reviewer.`,
    })
  }

  const statusById = useMemo(() => new Map(statuses.map((status) => [status.status_id, status])), [statuses])
  const summaries = useMemo(() => {
    const code = (statusId: number) => statusById.get(statusId)?.code
    const payments = new Map(listData.payments.map((payment) => [String(payment.payment_id), payment]))
    const decisions = new Map(listData.decisions.map((row) => [String(row.item_id), row.decision]))
    const history = listData.history.map((event) => ({ ...event, status_code: code(event.status_id) }))
    const byRequest = new Map<string, ItemSnapshot[]>()
    for (const item of listData.items) {
      const key = String(item.request_id)
      byRequest.set(key, [...(byRequest.get(key) ?? []), {
        item_id: item.item_id,
        status_code: code(item.status_id),
        payment: item.payment_id ? payments.get(String(item.payment_id)) ?? null : null,
        decision: decisions.get(String(item.item_id)) ?? null,
      }])
    }
    return new Map(requests.map((request) => [String(request.request_id), summarizeRequest(
      byRequest.get(String(request.request_id)) ?? [], history,
      latestUpload(listData.versions.filter((version) => String(version.request_id) === String(request.request_id))))]))
  }, [listData, requests, statusById])
  // Requests waiting on the researcher come first; otherwise newest first, as loaded.
  const sortedRequests = useMemo(() => [...requests].sort((a, b) =>
    Number(summaries.get(String(b.request_id))?.needsAction ?? false) - Number(summaries.get(String(a.request_id))?.needsAction ?? false)), [requests, summaries])
  const actionCount = useMemo(() => [...summaries.values()].filter((summary) => summary.needsAction).length, [summaries])
  const detailSummary = useMemo(() => {
    if (!detail) return null
    const code = (statusId: number) => detail.statuses.find((status) => status.status_id === statusId)?.code
    return summarizeRequest(detail.items.map((item) => {
      const payment = detail.payments.find((row) => String(row.payment_id) === String(item.payment_id))
      return {
        item_id: item.item_id,
        status_code: code(item.status_id),
        payment: payment ? { receipt_status: payment.receipt_status, payment_order_no: payment.payment_order_no } : null,
        decision: detail.publications.find((row) => String(row.item_id) === String(item.item_id))?.decision ?? null,
      }
    }), detail.history.map((event) => ({ ...event, status_code: code(event.status_id) })), latestUpload(detail.versions))
  }, [detail])
  const detailInRevisions = Boolean(detail?.items.some((item) => detail.statuses.find((status) => status.status_id === item.status_id)?.code === 'REVISIONS'))
  const selectedFees = fees.filter((fee) => selectedFeeIds.includes(fee.fee_id))
  const pageCountRequired = selectedFees.some((fee) => fee.included_pages !== null)

  function toggleFee(feeId: number) {
    setSelectedFeeIds((current) => current.includes(feeId) ? current.filter((id) => id !== feeId) : [...current, feeId])
  }

  async function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const formElement = event.currentTarget
    await singleFlight(() => sendRequest(formElement))
  }

  async function sendRequest(formElement: HTMLFormElement) {
    if (!supabase) return
    const form = new FormData(formElement)
    const title = String(form.get('work_title') ?? '').trim()
    const rawPageCount = String(form.get('page_count') ?? '').trim()
    const pageCount = rawPageCount === '' ? null : Number(rawPageCount)
    const fileInput = form.get('research_file')
    const researchFile = fileInput instanceof File && fileInput.size > 0 ? fileInput : null
    const fileExtensions: Record<string, string> = {
      'application/pdf': 'pdf',
      'application/msword': 'doc',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    }
    const researchFileExtension = researchFile ? fileExtensions[researchFile.type] : undefined
    if (researchFile && !researchFileExtension) { setError({ ar: 'ارفع ملف البحث بصيغة PDF أو Word.', en: 'Upload the research file as PDF or Word.' }); return }
    if (researchFile && researchFile.size > 20 * 1024 * 1024) { setError({ ar: 'الحد الأقصى لحجم ملف البحث ٢٠ ميجابايت.', en: 'The research file must be 20 MB or smaller.' }); return }
    if (selectedFeeIds.length === 0) { setError({ ar: 'اختر خدمة واحدة على الأقل.', en: 'Please select at least one service.' }); return }
    if (!title) { setError({ ar: 'أدخل عنوان الرسالة أو البحث.', en: 'Please enter the thesis or paper title.' }); return }
    if (pageCountRequired && pageCount === null) { setError({ ar: 'أدخل عدد الصفحات لاستكمال الطلب.', en: 'Please enter the page count to complete the request.' }); return }
    if (pageCount !== null && (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > 2000)) { setError({ ar: 'يجب أن يكون عدد الصفحات من ١ إلى ٢٠٠٠.', en: 'Page count must be between 1 and 2000.' }); return }
    setSubmitting(true)
    setError(null)
    setNotice(null)
    try {
      const { data: requestId, error: rpcError } = await supabase.schema('crdc').rpc('create_service_request', {
        p_work_type: workType,
        p_work_title: title,
        p_page_count: pageCount,
        p_fee_ids: selectedFeeIds,
      })
      if (rpcError) throw rpcError
      // The request exists from here on, so a file problem must not read as a failed request.
      let fileFailed = false
      if (researchFile && researchFileExtension && requestId !== null && requestId !== undefined) {
        try {
          const { data: userData, error: userError } = await supabase.auth.getUser()
          if (userError || !userData.user) throw userError ?? new Error('No signed-in user')
          // Private bucket; path scoped to the user and request. Staff open it through a signed URL.
          const storagePath = `${userData.user.id}/${requestId}/${crypto.randomUUID()}.${researchFileExtension}`
          const { error: uploadError } = await supabase.storage.from('research-files')
            .upload(storagePath, researchFile, { contentType: researchFile.type, upsert: false })
          if (uploadError) throw uploadError
          const { error: attachError } = await supabase.schema('crdc').rpc('attach_research_file', { p_request_id: requestId, p_path: storagePath })
          if (attachError) throw attachError
        } catch {
          fileFailed = true
        }
      }
      setNotice(fileFailed
        ? { ar: 'تم تسجيل طلبك، لكن تعذّر رفع ملف البحث. تواصل مع المركز لإرساله.', en: 'Your request was submitted, but the research file could not be uploaded. Contact the center to send it.' }
        : { ar: 'تم تسجيل طلبك بنجاح، ويمكنك متابعة حالته من صفحة «طلباتي».', en: 'Request submitted. Track it under My Requests.' })
      setSelectedFeeIds([])
      formElement.reset()
      await loadRequests()
      setView('requests')
      if (requestId !== null && requestId !== undefined) await loadRequestDetail(String(requestId))
    } catch (submitError) {
      setError(friendlyErrorText(submitError))
    } finally {
      setSubmitting(false)
    }
  }

  const navItems: { id: View; label: string }[] = [
    { id: 'home', label: isEn ? 'Home & Services Guide' : 'الرئيسية والدليل الإجرائي' },
    { id: 'catalog', label: (isEn ? 'Service Catalog & New Request' : 'كتالوج الخدمات وتقديم طلب جديد') },
    { id: 'requests', label: (isEn ? 'My Requests' : 'طلباتي') },
    { id: 'profile', label: (isEn ? 'My Profile' : 'ملفي الشخصي') },
  ]

  function chooseView(next: View) {
    setView(next)
    setDrawerOpen(false)
    setError(null)
    setDetail(null)
    if (next === 'requests') void loadRequests().catch((loadError: unknown) => setError(friendlyErrorText(loadError)))
  }

  return (
    <div className="public-layout researcher-layout" dir={dir}>
      <header className="public-mobilebar researcher-mobilebar">
        <button ref={menuToggleRef} type="button" className="public-menu-button" aria-expanded={drawerOpen} aria-controls="researcher-sidebar" aria-label={t('فتح القائمة', 'Open menu')} onClick={() => setDrawerOpen((value) => !value)}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
        </button>
        <a className="public-mobilebar-brand" href="#home" onClick={(e) => { e.preventDefault(); chooseView('home') }} aria-label={t('مركز الاستشارات والبحوث والتطوير', 'Consultation, Research & Development Center')}>
          <img className="brand-seal" src="/brand/crdc-seal-96.webp" width={36} height={36} alt="" />
          <strong>{t('مركز الاستشارات والبحوث والتطوير', 'Consultation, Research & Development Center')}</strong>
        </a>
        <div className="researcher-top-actions"><span className="welcome-name">{isEn ? 'Welcome,' : 'أهلًا،'} {profile.full_name}</span><HeaderControls /><button type="button" className="quiet-button" onClick={onSignOut}>{isEn ? 'Sign Out' : 'تسجيل الخروج'}</button></div>
      </header>
      <div className="public-backdrop" data-open={drawerOpen} onClick={() => setDrawerOpen(false)} aria-hidden="true" />
      <aside ref={sidebarRef} id="researcher-sidebar" className="public-sidebar researcher-sidebar" data-open={drawerOpen}>
        <a className="brand" href="#home" onClick={(e) => { e.preventDefault(); chooseView('home') }}>
          <img className="brand-seal" src="/brand/crdc-seal-96.webp" width={48} height={48} alt="" />
          <span><strong>{t('مركز الاستشارات والبحوث والتطوير', 'Consultation, Research & Development Center')}</strong><small>{t('أكاديمية السادات للعلوم الإدارية', 'Sadat Academy for Management Sciences')}</small></span>
        </a>
        <nav className="public-sidebar-nav researcher-sidebar-nav" aria-label={t('التنقل في حساب الباحث', 'Researcher portal navigation')}>
          {navItems.map((item) => <button key={item.id} type="button" className={view === item.id ? 'active' : ''} aria-current={view === item.id ? 'page' : undefined} onClick={() => chooseView(item.id)}><PortalNavIcon path={PORTAL_NAV_ICONS[item.id]} /><span>{item.label}</span>{item.id === 'requests' && actionCount > 0 && <span className="nav-badge" aria-label={isEn ? `${actionCount} need your action` : `${formatCount(actionCount, lang)} بحاجة إلى إجراء منك`}>{formatCount(actionCount, lang)}</span>}</button>)}
        </nav>
        <div className="public-sidebar-actions">
          <div className="sidebar-user-meta"><strong>{profile.full_name}</strong><small>{profile.degree_name ? pickName({ name_ar: profile.degree_name, name_en: profile.degree_name_en }, lang) : (profile.applicant_type === 'egyptian' ? t('باحث مصري', 'Egyptian Researcher') : t('باحث وافد', 'International Researcher'))}</small></div>
          <button type="button" className="public-signin" onClick={() => { setDrawerOpen(false); onSignOut() }}>{isEn ? 'Sign Out' : 'تسجيل الخروج'}</button>
        </div>
        <img className="public-academy" src="/brand/sams-logo-192.jpg" width={44} height={44} alt={t('شعار أكاديمية السادات للعلوم الإدارية', 'Sadat Academy for Management Sciences logo')} />
      </aside>
      <main className="page-shell researcher-shell">

      {notice && <p className="message success portal-message" role="status">{notice[lang]}</p>}
      {error && <p className="message error portal-message" role="alert">{error[lang]}</p>}
      {loading ? <div className="loading portal-loading"><span className="spinner" /> {t('جارٍ تحميل بيانات حسابك...', 'Loading your account data...')}</div> : (
        <section className="portal-content" aria-live="polite">
          {view === 'home' && <ResearcherGuideHome applicantType={profile.applicant_type} onStartRequest={() => chooseView('catalog')} />}
          {view === 'catalog' && <>
            <div className="portal-card" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', marginBottom: '1rem' }}><div><span className="eyebrow">{isEn ? 'CRDC Procedural Guide' : 'الدليل الإجرائي للمركز'}</span><p style={{ margin: '0.25rem 0 0' }}>{isEn ? 'New to the center? Explore the 5 services, degree requirements, payment steps, and accredited journals.' : 'تعرّف على خدمات المركز الخمس، ومتطلبات درجتك العلمية، وخطوات السداد، والمجلات المعتمدة.'}</p></div><button type="button" className="quiet-button" onClick={() => chooseView('home')}>{isEn ? '📖 Open Services Guide' : '📖 استعراض الدليل الإجرائي'}</button></div><div className="portal-heading"><span className="eyebrow">{isEn ? 'Center Services' : 'خدمات المركز'}</span><h1>{isEn ? 'Submit a New Request' : 'تقديم طلب جديد'}</h1><p>{isEn ? 'Each thesis or paper has a separate request. You can select multiple services for the same work.' : 'لكل رسالة أو بحث طلب مستقل، ويمكنك اختيار أكثر من خدمة للعمل نفسه.'}</p></div>
            <div className="catalog-layout">
              <form className="portal-card form-stack" onSubmit={submitRequest}>
                <div className="card-heading"><span className="card-icon">✳</span><div><span className="eyebrow">{isEn ? 'Work Details' : 'بيانات العمل'}</span><h2>{isEn ? 'Select Request Type & Services' : 'حدد نوع الطلب والخدمات'}</h2></div></div>
                <label>{isEn ? 'Work Type' : 'نوع العمل'}<select name="work_type" value={workType} onChange={(event) => setWorkType(event.target.value as WorkType)}><option value="thesis">{isEn ? 'Academic Thesis' : 'رسالة علمية'}</option><option value="paper">{isEn ? 'Research Paper for Publication' : 'بحث للنشر'}</option></select></label>
                <label>{isEn ? 'Thesis or Paper Title' : 'عنوان الرسالة أو البحث'}<input name="work_title" required minLength={3} maxLength={300} placeholder={isEn ? 'Enter the title of your work' : 'أدخل عنوان العمل'} /></label>
                <label>{isEn ? 'Page Count' : 'عدد الصفحات'}{!pageCountRequired && <small>{isEn ? 'Optional depending on selected services' : 'اختياري حسب الخدمات المختارة'}</small>}<input name="page_count" type="number" min="1" max="2000" step="1" required={pageCountRequired} placeholder={isEn ? 'e.g., 25' : 'مثال: 25'} /></label>
                <label>{isEn ? 'Research / Thesis File (PDF or Word)' : 'ملف البحث أو الرسالة (PDF أو Word)'}<small>{isEn ? 'Optional · PDF or Word up to 20 MB, visible only to the staff assigned to your request' : 'اختياري · PDF أو Word حتى ٢٠ ميجابايت، ولا يطّلع عليه إلا الموظف المكلَّف بطلبك'}</small><input name="research_file" type="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" /></label>
                <div className="service-groups">
                  {services.map((service) => {
                    const options = fees.filter((fee) => fee.service_id === service.service_id)
                    if (!options.length) return null
                    return <fieldset className="service-group" key={service.service_id}>
                      <legend>{pickName(service, lang)}</legend>
                      {options.map((fee) => <label className="fee-option" key={fee.fee_id}>
                        <input type="checkbox" checked={selectedFeeIds.includes(fee.fee_id)} onChange={() => toggleFee(fee.fee_id)} />
                        <span className="fee-option-copy"><strong>{optionLabel(fee.option_code, lang)}</strong><small>{t('السعر الأساسي ', 'Base fee ')}<Money amount={fee.base_fee} currency={fee.currency} />{fee.included_pages ? isEn ? ` · includes ${fee.included_pages} pages` : ` · يشمل ${fee.included_pages} صفحة` : ''}{fee.extra_page_fee !== null ? (isEn ? ' · plus extra pages per official tariff' : ' · وأي صفحات إضافية حسب التعريفة المسجلة') : ''}</small></span>
                      </label>)}
                    </fieldset>
                  })}
                  {!fees.length && <p className="empty-state">{t('لا توجد خدمات متاحة حاليًا لنوع حسابك.', 'No services are currently available for your applicant type.')}</p>}
                </div>
                <p className="form-footnote">{isEn ? 'The final amount is calculated according to the approved tariff. The listed price is the base fee only, excluding extra pages.' : 'يُحسب المبلغ النهائي ويُسجَّل في قاعدة البيانات وفق التعريفة المعتمدة. السعر المعروض هنا أساسي فقط، ولا يشمل الصفحات الإضافية.'}</p>
                <button className="primary-button" disabled={submitting || fees.length === 0}>{submitting ? (isEn ? 'Submitting request...' : 'جارٍ تسجيل الطلب...') : (isEn ? 'Submit Request' : 'تقديم الطلب')} <span>{isEn ? '→' : '←'}</span></button>
              </form>
<aside className="portal-card requirement-card"><span className="eyebrow">{isEn ? 'Degree Requirements' : 'متطلبات درجتك'}</span><h2>{isEn ? 'Academic Requirements' : 'المتطلبات الأكاديمية'}</h2><p>{isEn ? 'These are the registered requirements for your degree to review before submitting.' : 'هذه المتطلبات المسجلة لدرجتك في النظام، لمراجعتها قبل تقديم الطلب.'}</p>
                {requirements.length ? <ul className="requirement-list">{requirements.map((requirement) => <li key={requirement.requirement_code}><span>{pickName(requirement, lang)}</span><strong>{requirement.min_count} {isEn ? 'time(s)' : 'مرة'}</strong></li>)}</ul> : <p className="empty-state">{t('لا توجد متطلبات مسجلة لهذه الدرجة العلمية.', 'No specific requirements are registered for this degree.')}</p>}
              </aside>
            </div>
          </>}

          {view === 'requests' && <>
            <div className="portal-heading"><span className="eyebrow">{isEn ? 'Request Tracking' : 'متابعة الطلبات'}</span><h1>{detail ? t('تفاصيل الطلب', 'Request Details') : t('طلباتي', 'My Requests')}</h1><p>{t('كل طلب خاص بعمل واحد، وتظهر حالة كل خدمة على حدة.', 'Each request belongs to a single work, and each service item shows its own status.')}</p></div>
            {detailLoading ? <div className="loading portal-loading"><span className="spinner" /> {t('جارٍ تحميل تفاصيل الطلب...', 'Loading request details...')}</div> : detail ? <>
              <button className="back-button" onClick={() => setDetail(null)}>{isEn ? '← Back to My Requests' : '→ العودة إلى طلباتي'}</button>
              <article className="portal-card request-detail-card">
                <div className="request-card-heading"><div><span className="eyebrow">{detail.request.work_type === 'thesis' ? t('رسالة علمية', 'Academic Thesis') : t('بحث للنشر', 'Research Paper')}</span><h2>{detail.request.work_title}</h2></div><span className="date-chip">{formatDate(detail.request.created_at, lang)}</span></div>
                <p className="detail-pages">{t('عدد الصفحات:', 'Page count:')} {detail.request.page_count ?? '—'}</p>
                {detailSummary && <RequestActionLine summary={detailSummary} />}
                {(detailInRevisions || detail.versions.length > 0) && <RevisedFileSection versions={detail.versions} canSend={detailInRevisions} onSubmit={submitRevisedFile} onError={setError} />}
                <div className="item-list">{detail.items.map((item) => {
                  const fee = detail.fees.find((row) => row.fee_id === item.fee_id)
                  const service = detail.services.find((row) => row.service_id === item.service_id)
                  const payment = detail.payments.find((row) => String(row.payment_id) === String(item.payment_id))
                  const publication = detail.publications.find((row) => String(row.item_id) === String(item.item_id))
                  const journal = publication && detail.journals.find((row) => row.journal_id === publication.journal_id)
                  const issue = publication?.issue_id && detail.issues.find((row) => row.issue_id === publication.issue_id)
                  return <section className="request-item" key={item.item_id}>
                    <div className="request-item-heading"><div><span className="eyebrow">{service ? pickName(service, lang) : t('خدمة', 'Service')}</span><h3>{optionLabel(fee?.option_code ?? '', lang)}</h3></div><span className="status-pill">{statusName(detail.statuses.find((status) => status.status_id === item.status_id), lang)}</span></div>
                    <ProgressSteps progress={itemProgress(detail.statuses.find((status) => status.status_id === item.status_id)?.code)} neutral={publication?.decision === 'rejected'} />
                    <div className="item-facts"><span>{t('المبلغ المسجل', 'Recorded Amount')}</span><strong><Money amount={item.amount_due} currency={item.currency} /></strong><span>{t('حالة السداد', 'Payment Status')}</span><strong>{payment ? (payment.paid_at ? ` · ${formatDate(payment.paid_at, lang)}` : t('إذن الدفع مسجل', 'Payment Order Issued')) : t('لم يُسجل دفع بعد', 'Not Paid Yet')}</strong>{payment?.payment_order_no && <><span>{t('رقم إذن الدفع', 'Payment Order No.')}</span><strong><Ltr>{payment.payment_order_no}</Ltr></strong></>}{payment?.receipt_no && <><span>{t('رقم الإيصال', 'Receipt No.')}</span><strong><Ltr>{payment.receipt_no}</Ltr></strong></>}</div>
                    {publication && <div className="publication-facts"><strong>{t('بيانات النشر', 'Publication Details')}</strong><span>{t('المجلة:', 'Journal:')} {journal ? pickName(journal, lang) : '—'}</span><span>{t('اللغة:', 'Language:')} {publication.paper_language === 'ar' ? t('العربية', 'Arabic') : t('الإنجليزية', 'English')}</span><span>{t('قرار النشر:', 'Decision:')} {decisionLabel(publication.decision, isEn)}</span>{issue && <span>{t('العدد:', 'Issue:')} {issue.issue_month}/{issue.issue_year}</span>}{publication.accepted_at && <span>{t('تاريخ القبول:', 'Accepted on:')} {formatDate(publication.accepted_at, lang)}</span>}</div>}
                    <div className="timeline"><h4>{t('سجل الحالة', 'Status History')}</h4>{detail.history.filter((event) => String(event.item_id) === String(item.item_id)).map((event) => <div className="timeline-row" key={event.history_id}><span className="timeline-dot" /><div><strong>{statusName(detail.statuses.find((status) => status.status_id === event.status_id), lang)}</strong>{event.note && <p>{event.note}</p>}<time>{formatDate(event.changed_at, lang)}</time></div></div>)}</div>
                  </section>
                })}</div>
                {detail.payments.map((payment) => {
                  const paymentItems = detail.items.filter((item) => String(item.payment_id) === String(payment.payment_id))
                  if (!paymentItems.length) return null
                  const paymentStatus = payment.receipt_status === 'pending_review' ? t('بانتظار مراجعة الخزينة', 'Pending Treasury Review')
                    : payment.receipt_status === 'verified' ? t('تم اعتماد السداد', 'Payment Verified')
                      : payment.receipt_status === 'rejected' ? t('مرفوض — يرجى إعادة الرفع', 'Rejected — Please Re-upload')
                        : t('ارفع إيصال الدفع', 'Upload Payment Receipt')
                  const canSubmitReceipt = ['awaiting_receipt','rejected'].includes(payment.receipt_status)
                    && payment.payment_order_no !== null
                    && paymentItems.every((item) => detail.statuses.find((status) => status.status_id === item.status_id)?.code === 'PAYMENT_ORDER')
                  return <section className="portal-card payment-receipt-card" data-testid="payment-receipt-card" key={payment.payment_id}>
                    <div className="payment-receipt-heading"><div><span className="eyebrow">{t('إيصال السداد', 'Payment Receipt')}</span><h3>{t('إذن الدفع ', 'Payment Order ')}<Ltr>{payment.payment_order_no ?? String(payment.payment_id)}</Ltr></h3></div><span className={`status-pill receipt-status-${payment.receipt_status}`}>{paymentStatus}</span></div>
                    <p>{t('المبلغ المطلوب ', 'Amount due ')}<strong><Money amount={payment.amount} currency={payment.currency} /></strong></p>
                    {payment.receipt_status === 'rejected' && payment.rejection_reason && <p className="message error receipt-rejection-reason">{t('سبب الرفض:', 'Rejection reason:')} {payment.rejection_reason}</p>}
                    {payment.receipt_status === 'pending_review' && payment.receipt_no && <p>{t('رقم الإيصال: ', 'Receipt No.: ')}<Ltr>{payment.receipt_no}</Ltr></p>}
                    {payment.receipt_status === 'verified' && payment.paid_at && <p>{t('تاريخ السداد:', 'Paid on:')} {formatDate(payment.paid_at, lang)}</p>}
                    {canSubmitReceipt && <PaymentReceiptForm payment={payment} items={paymentItems} services={detail.services} onSubmit={submitPaymentReceipt} onError={(message) => setError(message)} />}
                  </section>
                })}
                {!detail.items.length && <p className="empty-state">{t('لا توجد خدمات مرتبطة بهذا الطلب.', 'No service items linked to this request.')}</p>}
              </article>
            </> : requests.length ? <div className="request-list">{sortedRequests.map((request) => {
              const summary = summaries.get(String(request.request_id))
              const tone = summary?.needsAction ? 'needs-action' : summary?.action === 'done' ? (summary.rejectedPublication ? 'done-neutral' : 'done') : 'progress'
              return <button className={`request-card request-card-${tone}`} key={request.request_id} onClick={() => void loadRequestDetail(String(request.request_id))}>
<span className="request-type">{request.work_type === 'thesis' ? t('رسالة علمية', 'Academic Thesis') : t('بحث للنشر', 'Research Paper')}</span><strong>{request.work_title}</strong><span className="request-card-meta">{formatDate(request.created_at, lang)} · {request.page_count ?? '—'} {t('صفحة', 'pages')}{summary?.lastUpdate && <> · {t('آخر تحديث', 'Updated')} {relativeDays(summary.lastUpdate, lang)}</>}</span><span className="request-card-status">{tone === 'done' && <span aria-hidden="true">✓ </span>}{overallStatus(request.request_id, statuses, statusById, requestStatusIds, lang)}</span><span className="request-arrow">{isEn ? '→' : '←'}</span>
              {summary && <span className="request-progress-block"><ProgressSteps progress={summary.progress} neutral={summary.rejectedPublication} />{summary.itemCount > 1 && <small className="delivered-count">{isEn ? `${summary.deliveredCount} of ${summary.itemCount} services delivered` : `سُلِّمت ${formatCount(summary.deliveredCount, lang)} من ${formatCount(summary.itemCount, lang)} خدمات`}</small>}<RequestActionLine summary={summary} /></span>}
            </button>
            })}</div> : <div className="portal-card empty-requests"><span className="success-orbit"><span>↗</span></span><h2>{isEn ? 'No Requests Yet' : 'لا توجد طلبات بعد'}</h2><p>{t('عند تقديم طلب جديد، يمكنك متابعة تفاصيله وحالته من هنا.', 'Once you submit a new request, you can track its details and status here.')}</p><button className="primary-button" onClick={() => chooseView('catalog')}>{t('استعراض الخدمات ', 'Browse Services ')}<span>{isEn ? '→' : '←'}</span></button></div>}
          </>}

          {view === 'profile' && <ResearcherProfileView profile={profile} onProfileUpdated={onProfileUpdated} setNotice={setNotice} setError={setError} />}
        </section>
      )}

      <footer className="page-footer"><span>CRDC</span><span>{t('مركز الاستشارات والبحوث والتطوير', 'Consultation, Research & Development Center')}</span><span>{t('نموذج أولي، وبياناتك محمية', 'Prototype · Your data is secure')}</span></footer>
    </main>
    </div>
  )
}

function overallStatus(requestId: number | string, statuses: StatusRow[], statusById: Map<number, StatusRow>, requestStatusIds: Map<string, number[]>, lang: Lang = 'ar') {
  const itemStatuses = requestStatusIds.get(String(requestId)) ?? []
  const names = [...new Set(itemStatuses.map((id) => statusName(statusById.get(id), lang)))]
  const fallback = statuses.find((status) => status.code === 'SUBMITTED')
  return names.length === 1 ? names[0] : names.length > 1 ? (lang === 'en' ? 'Services in multiple stages' : 'الخدمات في مراحل مختلفة') : (fallback ? pickName(fallback, lang) : (lang === 'en' ? 'Submitted' : 'تم التقديم'))
}

const formatCount = (value: number, lang: Lang) => new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'ar-EG').format(value)

// Steps fill in the center's teal; the last filled step turns amber when the researcher must revise; all steps turn green once delivered.
// A delivered service whose paper the journal rejected stays neutral grey: green would read as a success.
// The bar is decorative: the stage count and the status text next to it carry the same meaning for screen readers and colour-blind users.
function ProgressSteps({ progress, neutral = false }: { progress: ItemProgress; neutral?: boolean }) {
  const { lang, isEn } = useI18n()
  return <span className={`progress-steps progress-${progress.tone}${neutral ? ' progress-neutral' : ''}`}>
    <span className="progress-track" aria-hidden="true">{Array.from({ length: progress.total }, (_, index) =>
      <span key={index} className={index >= progress.step ? 'progress-step' : progress.tone === 'attention' && index === progress.step - 1 ? 'progress-step is-attention' : 'progress-step is-filled'} />)}</span>
    <small className="progress-label">{progress.step < 1 ? '' : isEn ? `Stage ${progress.step} of ${progress.total}` : `المرحلة ${formatCount(progress.step, lang)} من ${formatCount(progress.total, lang)}`}</small>
  </span>
}

function RequestActionLine({ summary }: { summary: RequestSummary }) {
  const { lang, t } = useI18n()
  return <span className={`request-action ${summary.needsAction ? 'is-researcher' : 'is-center'}`}>
    <span className="request-action-text">{ACTION_TEXT[summary.action][lang]}</span>
    {summary.action === 'revisions' && summary.revisionNote && <span className="request-action-note">{summary.revisionNote}</span>}
    {summary.rejectedPublication && <span className="request-action-note">{t('قرار المجلة: مرفوض', 'Journal decision: rejected')}</span>}
  </span>
}

export const OPTION_LABELS: Record<string, { ar: string; en: string }> = {
  PUB_ARBITRATION: { ar: 'تحكيم البحث', en: 'Research Arbitration' },
  PUB_PUBLISH: { ar: 'نشر البحث', en: 'Research Publication' },
  LANG_AR: { ar: 'تدقيق لغوي عربي', en: 'Arabic Proofreading' },
  LANG_EN: { ar: 'تدقيق لغوي إنجليزي', en: 'English Proofreading' },
  STAT_REVIEW: { ar: 'مراجعة إحصائية', en: 'Statistical Review' },
  STAT_ANALYSIS: { ar: 'تحليل إحصائي', en: 'Statistical Analysis' },
  DT_COURSE_EXAM: { ar: 'دورة واختبار التحول الرقمي', en: 'Digital Transformation Course & Exam' },
  DT_EXAM_ONLY: { ar: 'اختبار التحول الرقمي فقط', en: 'Digital Transformation Exam Only' },
  DT_RETAKE: { ar: 'إعادة اختبار التحول الرقمي', en: 'Digital Transformation Exam Retake' },
  PLAG: { ar: 'قياس نسبة الاقتباس', en: 'Plagiarism Check' },
}

function optionLabel(code: string, lang: Lang = 'ar') {
  const isEn = lang === 'en'
  const entry = OPTION_LABELS[code]
  return entry ? (isEn ? entry.en : entry.ar) : code
}

function RevisedFileSection({ versions, canSend, onSubmit, onError }: {
  versions: FileVersionRow[]
  canSend: boolean
  onSubmit: (formData: FormData) => Promise<void>
  onError: (message: LocalizedText | null) => void
}) {
  const { t, lang } = useI18n()
  const [submitting, setSubmitting] = useState(false)
  const singleFlight = useSingleFlight()
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    setSubmitting(true)
    onError(null)
    try {
      await singleFlight(() => onSubmit(new FormData(form)))
      form.reset()
    } catch (submitError) {
      onError(friendlyErrorText(submitError))
    } finally {
      setSubmitting(false)
    }
  }
  return <section className="revised-file-section" data-testid="revised-file-section">
    <h3>{t('النسخ والملفات المعدّلة', 'Revised Files')}</h3>
    {versions.length > 0 && <ul className="revised-file-list">{versions.map((version) => <li key={version.version_id}>
      <span>{t('النسخة ', 'Version ')}{formatCount(version.version_no, lang)}</span><time>{formatDate(version.uploaded_at, lang)}</time>
    </li>)}</ul>}
    {canSend && <form className="revised-file-form" onSubmit={handleSubmit}>
      <label>{t('ارفع الملفات بعد تنفيذ التعديلات (PDF أو Word)', 'Upload the revised files (PDF or Word)')}<small>{t('يمكنك اختيار عدة ملفات في المرة الواحدة. الحد الأقصى ٢٠ ميجابايت لكل ملف. لا يطّلع عليها إلا الموظف المكلَّف بطلبك، وتبقى جميع النسخ السابقة محفوظة.', 'Select multiple files at once. Maximum 20 MB per file. Only the staff assigned to your request can access them; all previous versions are kept.')}</small>
        <input name="revised_files" type="file" required multiple accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" /></label>
      <button className="primary-button" type="submit" disabled={submitting}>{submitting ? t('جارٍ إرسال الملفات...', 'Sending files...') : t('إرسال الملفات المعدّلة', 'Send Revised Files')}</button>
    </form>}
  </section>
}

const DECISION_LABELS: Record<PublicationRow['decision'], { ar: string; en: string }> = {
  pending: { ar: 'قيد التحكيم', en: 'Under Review' },
  revisions: { ar: 'تعديلات مطلوبة', en: 'Revisions Required' },
  accepted: { ar: 'مقبول', en: 'Accepted' },
  rejected: { ar: 'مرفوض', en: 'Rejected' },
}

function decisionLabel(decision: PublicationRow['decision'], isEn = false) {
  const entry = DECISION_LABELS[decision]
  return isEn ? entry.en : entry.ar
}

function PaymentReceiptForm({
  payment,
  items,
  services,
  onSubmit,
  onError,
}: {
  payment: PaymentRow
  items: ItemRow[]
  services: Service[]
  onSubmit: (payment: PaymentRow, formData: FormData) => Promise<void>
  onError: (message: LocalizedText | null) => void
}) {
  const { t, lang } = useI18n()
  const [submitting, setSubmitting] = useState(false)
  const singleFlight = useSingleFlight()

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    setSubmitting(true)
    onError(null)
    try {
      await singleFlight(() => onSubmit(payment, new FormData(form)))
    } catch (submitError) {
      onError(friendlyErrorText(submitError))
    } finally {
      setSubmitting(false)
    }
  }

  return <form className="payment-receipt-form" onSubmit={handleSubmit}>
    <div className="receipt-covered-items"><strong>{t('الخدمات المشمولة بالإيصال', 'Services Covered by Receipt')}</strong><ul>{items.map((item) => <li key={item.item_id}>
      <span>{(() => { const s = services.find((service) => service.service_id === item.service_id); return s ? pickName(s, lang) : t('خدمة', 'Service') })()}</span>
      <Money amount={item.amount_due} currency={item.currency} />
    </li>)}</ul></div>
    <label>{t('قناة السداد', 'Payment Channel')}<select name="channel" defaultValue={payment.currency === 'USD' ? 'bank' : 'treasury'} required>
      {payment.currency === 'USD' ? <option value="bank">{t('البنك', 'Bank')}</option> : <option value="treasury">{t('الخزينة', 'Treasury')}</option>}
    </select></label>
    <label>{t('رقم الإيصال', 'Receipt Number')}<input name="receipt_no" required maxLength={100} autoComplete="off" /></label>
    <label>{t('تاريخ السداد', 'Payment Date')}<input name="paid_at" type="date" required max={new Date().toISOString().slice(0, 10)} /></label>
    <label>صورة أو ملف الإيصال<input name="receipt_file" type="file" required accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" /><small>PDF أو JPG أو PNG، بحد أقصى ٥ ميجابايت.</small></label>
    <button className="primary-button" type="submit" disabled={submitting}>{submitting ? 'جارٍ رفع الإيصال...' : 'إرسال الإيصال للمراجعة'}</button>
  </form>
}






