import { HeaderControls } from './headerControls'
import { Suspense, lazy, useEffect, useMemo, useState, useRef } from 'react'
import { supabase } from './supabase'
import { UiError, friendlyErrorText, useSingleFlight, type LocalizedText } from './errors'
const AnalyticsDashboard = lazy(() => import('./AnalyticsDashboard'))
import { useI18n, pickName, type Lang } from './i18n'
import { targetLabel, toItemTargets, type ItemTarget } from './serviceTarget'
import AdminSearchSidebar from './AdminSearchSidebar'
import CashierQueueView from './CashierQueueView'
import ConsultationQueueView from './ConsultationQueueView'
import { OPTION_LABELS } from './ResearcherPortal'

type StaffRole = 'admin' | 'reviewer' | 'publication_reviewer' | 'language_reviewer' | 'statistician' | 'digital_transformation_officer' | 'plagiarism_officer' | 'cashier' | 'viewer'
type StaffProfile = { staff_id: string; full_name: string; full_name_en?: string | null; role: StaffRole; is_active: boolean }
const staffName = (m: { full_name: string; full_name_en?: string | null }, lang: string) =>
  lang === 'en' ? (m.full_name_en?.trim() || m.full_name) : m.full_name
type SummaryRow = { metric: string; category: string; label: string; label_en?: string | null; request_count: number | string }
type WorkType = 'thesis' | 'paper'
type QueueRequest = {
  request_id: number
  researcher_id: string
  applicant_type: 'egyptian' | 'foreign'
  work_type: WorkType
  work_title: string
  page_count: number | null
  created_at: string
  queue_status_code: string
  item_count: number
  has_more: boolean
  research_file_path?: string | null
  research_file_versions?: FileVersion[]
}
type FileVersion = { request_id: number; version_no: number; storage_path: string; uploaded_at: string }
type Requester = { researcher_id: string; full_name: string; email: string; applicant_type: 'egyptian' | 'foreign' }
type RequestItem = { item_id: number; request_id: number; service_id: number; fee_id?: number | null; status_id: number; assigned_staff_id: string | null; payment_id?: number | null }
type RequestStatus = { status_id: number; code: string; name_ar: string; name_en?: string | null; sort_order: number }
// Next statuses operational staff may set from each status. Mirrors the transition check in
// crdc.set_request_item_status (migration 20261127020000); the database stays the authority.
const NEXT_OPERATIONAL_STATUSES: Record<string, string[]> = {
  PAID: ['IN_PROGRESS'],
  IN_PROGRESS: ['REVISIONS', 'COMPLETED'],
  REVISIONS: ['IN_PROGRESS'],
  COMPLETED: ['DELIVERED'],
}
type HistoryRow = { history_id: number; item_id: number; status_id: number; changed_at: string; note: string | null }
type PublicationRow = { submission_id: number; item_id: number; journal_id: number; issue_id: number | null; decision: 'pending' | 'revisions' | 'accepted' | 'rejected'; accepted_at: string | null }
type Journal = { journal_id: number; name_ar: string; name_en?: string | null }
type JournalIssue = { issue_id: number; journal_id: number; issue_year: number; issue_month: number }

const OPERATIONAL_ROLES: StaffRole[] = ['reviewer', 'publication_reviewer', 'language_reviewer', 'statistician', 'digital_transformation_officer', 'plagiarism_officer']
const roleMatchesService = (role: StaffRole, serviceId: number): boolean => role === 'reviewer' || (role === 'publication_reviewer' && serviceId === 1) || (role === 'language_reviewer' && serviceId === 2) || (role === 'statistician' && serviceId === 3) || (role === 'digital_transformation_officer' && serviceId === 4) || (role === 'plagiarism_officer' && serviceId === 5)
const ROLE_NAMES: Record<StaffRole, LocalizedText> = {
  admin: { ar: 'مدير النظام', en: 'System Admin' },
  reviewer: { ar: 'مراجع', en: 'Reviewer' },
  publication_reviewer: { ar: 'مسؤول التحكيم والنشر', en: 'Publication Reviewer' },
  language_reviewer: { ar: 'مدقق لغوي', en: 'Language Reviewer' },
  statistician: { ar: 'إحصائي', en: 'Statistician' },
  digital_transformation_officer: { ar: 'مسؤول التحول الرقمي', en: 'Digital Transformation Officer' },
  plagiarism_officer: { ar: 'مسؤول قياس الاقتباس', en: 'Plagiarism Officer' },
  cashier: { ar: 'أمين خزينة', en: 'Cashier' },
  viewer: { ar: 'مشاهد', en: 'Viewer' },
}
type PageCursor = { created_at: string; request_id: number }
const pageSize = 20

const formatDate = (value: string, lang: Lang = 'ar') => new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'ar-EG', { dateStyle: 'medium' }).format(new Date(value))

function StaffNavIcon({ path }: { path: string }) {
  return (
    <svg className="public-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={path} />
    </svg>
  )
}

/** Service-time badge for an open item; nothing while it is within the warning time. */
function TargetBadge({ days: target, en }: { days: ItemTarget | undefined; en: boolean }) {
  const label = targetLabel(target, en)
  if (!label || !target) return null
  const detail = en ? `${Math.round(target.days)} center days` : `${Math.round(target.days)} يومًا لدى المركز`
  return <small className={`target-badge is-${target.level}`} data-testid="target-badge" title={target.level === 'paused' ? (en ? 'Clock paused while the researcher acts' : 'العدّاد متوقف حتى يتصرف الباحث') : detail}>{label} · {detail}</small>
}

export default function StaffConsole({ staff, onSignOut }: { staff: StaffProfile; onSignOut: () => void }) {
  const { t, lang, dir, isEn } = useI18n()
  const [rows, setRows] = useState<SummaryRow[]>([])
  const [loadingOverview, setLoadingOverview] = useState(staff.role === 'admin' || staff.role === 'viewer')
  const [view, setView] = useState<'overview' | 'analytics' | 'requests' | 'assigned' | 'cashier' | 'consulting'>(staff.role === 'cashier' ? 'cashier' : staff.role === 'viewer' ? 'analytics' : 'overview')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const menuToggleRef = useRef<HTMLButtonElement>(null)
  const sidebarRef = useRef<HTMLElement>(null)
  // Which fee option (for example arbitration or publishing) each item was requested under.
  const [optionByFee, setOptionByFee] = useState<Map<number, string>>(new Map())
  useEffect(() => {
    let alive = true
    const client = supabase
    if (!client) return
    void (async () => {
      try {
        const { data, error: feeError } = await client.schema('crdc').from('fee_schedule').select('fee_id, option_code')
        if (!alive || feeError) return
        setOptionByFee(new Map((data ?? []).map((row: { fee_id: number; option_code: string }) => [row.fee_id, row.option_code])))
      } catch { /* the label is an aid; cards still show the service name */ }
    })()
    return () => { alive = false }
  }, [])
  const itemOption = (item: { fee_id?: number | null }): string => {
    const code = item.fee_id != null ? optionByFee.get(item.fee_id) : undefined
    return code ? (OPTION_LABELS[code]?.[lang] ?? '') : ''
  }

  useEffect(() => {
    if (!drawerOpen) return
    sidebarRef.current?.querySelector<HTMLElement>('nav button')?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDrawerOpen(false)
        menuToggleRef.current?.focus()
        return
      }
      if (event.key !== 'Tab') return
      const focusables = Array.from(sidebarRef.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])') ?? [])
      if (!focusables.length) return
      const first = focusables.at(0)!
      const last = focusables[focusables.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [drawerOpen])
  const [requests, setRequests] = useState<QueueRequest[]>([])
  const [requesters, setRequesters] = useState<Map<string, Requester>>(new Map())
  const [items, setItems] = useState<RequestItem[]>([])
  // Center days per open item (researcher waits excluded), for the 20/30-day badges.
  const [centerDays, setCenterDays] = useState<Map<number, ItemTarget>>(new Map())
  const [statuses, setStatuses] = useState<RequestStatus[]>([])
  const [services, setServices] = useState<{ service_id: number; name_ar: string; name_en?: string | null }[]>([])
  const [staffMembers, setStaffMembers] = useState<StaffProfile[]>([])
  const [queueLoading, setQueueLoading] = useState(false)
  const [filterStatus, setFilterStatus] = useState('all')
  const [filterWorkType, setFilterWorkType] = useState('all')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  useEffect(() => { const timer = setTimeout(() => { setSearch(searchInput.trim()); setPageIndex(0); setCursorStack([null]) }, 400); return () => clearTimeout(timer) }, [searchInput])
  const [pageIndex, setPageIndex] = useState(0)
  const [cursorStack, setCursorStack] = useState<(PageCursor | null)[]>([null])
  const [pageHasMore, setPageHasMore] = useState(false)
  const [busyRequest, setBusyRequest] = useState<number | null>(null)
  const [error, setError] = useState<LocalizedText | null>(null)
  const [notice, setNotice] = useState<LocalizedText | null>(null)
  const [history, setHistory] = useState<HistoryRow[]>([])
  const [publications, setPublications] = useState<PublicationRow[]>([])
  const [journals, setJournals] = useState<Journal[]>([])
  const [issues, setIssues] = useState<JournalIssue[]>([])
  const catalogLoadedRef = useRef(false)
  const [selectedJournalByItem, setSelectedJournalByItem] = useState<Record<number, number>>({})
  const [selectedIssueByItem, setSelectedIssueByItem] = useState<Record<number, number | ''>>({})
  const [expandedItemIds, setExpandedItemIds] = useState<Set<number>>(new Set())
  const [operationLoading, setOperationLoading] = useState(false)
  const [busyItem, setBusyItem] = useState<number | null>(null)
  // Short-lived signed URLs for research files in the private bucket, keyed by request.
  const [fileLinks, setFileLinks] = useState<Record<string, string>>({})
  // Workable items per reviewer/statistician, shown while assigning. Admin only; refreshed after each assignment.
  const [workload, setWorkload] = useState<Map<string, { open: number; revisions: number }>>(new Map())
  const [workloadVersion, setWorkloadVersion] = useState(0)
  // New consultation requests waiting for a first contact; shown on the admin's tab.
  const [newConsultations, setNewConsultations] = useState(0)
  const [consultationVersion, setConsultationVersion] = useState(0)
  const singleFlight = useSingleFlight()
  const canViewOverview = staff.role === 'admin' || staff.role === 'viewer'
  const isAdmin = staff.role === 'admin'
  const isCashier = staff.role === 'cashier'
  const canOperate = isAdmin || OPERATIONAL_ROLES.includes(staff.role)
  const pageCursor = cursorStack[pageIndex] ?? null

  useEffect(() => {
    if (!canViewOverview || !supabase) return
    let alive = true
    void (async () => {
      try {
        const { data, error: queryError } = await supabase.schema('crdc').from('staff_dashboard_overview')
          .select('metric, category, label, label_en, request_count')
        if (!alive) return
        if (queryError) setError({ ar: 'تعذّر تحميل الإحصائيات حاليًا. يُرجى المحاولة بعد قليل.', en: 'Unable to load statistics right now. Please try again shortly.' })
        else setRows((data ?? []) as SummaryRow[])
      } catch {
        if (alive) setError({ ar: 'تعذّر تحميل الإحصائيات حاليًا. يُرجى المحاولة بعد قليل.', en: 'Unable to load statistics right now. Please try again shortly.' })
      } finally {
        if (alive) setLoadingOverview(false)
      }
    })()
    return () => { alive = false }
  }, [canViewOverview])

  useEffect(() => {
    const shouldLoadPage = (view === 'requests' && isAdmin) || (view === 'assigned' && canOperate)
    if (!shouldLoadPage || !supabase) return
    let alive = true
    if (view === 'requests') setQueueLoading(true)
    else setOperationLoading(true)
    setError(null)

    void (async () => {
      try {
        const { data: pageData, error: pageError } = await supabase.schema('crdc').rpc('staff_request_page', {
          p_after_created_at: pageCursor?.created_at ?? null,
          p_after_request_id: pageCursor?.request_id ?? null,
          p_direction: 'next',
          p_work_type: filterWorkType === 'all' ? null : filterWorkType,
          p_status_code: filterStatus === 'all' ? null : filterStatus,
          p_search: search || null,
        })
        if (pageError) throw pageError
        const fetchedRows = (pageData ?? []) as QueueRequest[]
        const requestRows = fetchedRows.slice(0, pageSize)
        const requestIds = requestRows.map((request) => request.request_id)
        const itemPromise = requestIds.length
          ? supabase.schema('crdc').from('request_items').select('item_id, request_id, service_id, fee_id, status_id, assigned_staff_id, payment_id').in('request_id', requestIds).order('item_id')
          : Promise.resolve({ data: [], error: null })
        const filePromise = requestIds.length ? supabase.schema('crdc').from('service_requests').select('request_id, research_file_path').in('request_id', requestIds) : Promise.resolve({ data: [], error: null });
        // Revised versions the researcher sent during revisions; RLS returns only requests this user may read.
        const versionPromise = requestIds.length ? supabase.schema('crdc').from('research_file_versions').select('request_id, version_no, storage_path, uploaded_at').in('request_id', requestIds).order('version_no') : Promise.resolve({ data: [], error: null })
        const [itemResult, statusResult, staffResult, serviceResult, fileResult, versionResult] = await Promise.all([
          itemPromise,
          supabase.schema('crdc').from('request_statuses').select('status_id, code, name_ar, name_en, sort_order').order('sort_order'),
          isAdmin && view === 'requests'
            ? supabase.schema('crdc').from('staff_users').select('staff_id, full_name, full_name_en, role, is_active').order('full_name')
            : Promise.resolve({ data: [], error: null }),
          supabase.schema('crdc').from('services').select('service_id, name_ar, name_en').order('service_id'),
          filePromise,
          versionPromise,
        ])
        if (versionResult.error) throw versionResult.error
        if (itemResult.error || statusResult.error || staffResult.error || serviceResult.error) throw itemResult.error ?? statusResult.error ?? staffResult.error ?? serviceResult.error
        const itemRows = (itemResult.data ?? []) as RequestItem[]
        const itemIds = itemRows.map((item) => item.item_id)
        // The badges are an aid: if this call fails, the queue still loads without them.
        const centerResult = itemIds.length
          ? await supabase.schema('crdc').rpc('get_item_center_days', { p_item_ids: itemIds })
          : { data: [], error: null }
        const centerRows = centerResult.error ? [] : centerResult.data ?? []

        let researcherRows: Requester[] = []
        if (isAdmin && view === 'requests' && requestRows.length) {
          const researcherIds = [...new Set(requestRows.map((request) => request.researcher_id))]
          const { data, error: researcherError } = await supabase.schema('crdc').from('researchers')
            .select('researcher_id, full_name, email, applicant_type').in('researcher_id', researcherIds)
          if (researcherError) throw researcherError
          researcherRows = (data ?? []) as Requester[]
        }

        let historyRows: HistoryRow[] = []
        let publicationRows: PublicationRow[] = []
        let loadedCatalog: { journals: Journal[]; issues: JournalIssue[] } | null = null
        if (view === 'assigned') {
          if (!catalogLoadedRef.current) {
            const [journalResult, issueResult] = await Promise.all([
              supabase.schema('crdc').from('journals').select('journal_id, name_ar, name_en').order('journal_id'),
              supabase.schema('crdc').from('journal_issues').select('issue_id, journal_id, issue_year, issue_month').order('issue_year', { ascending: false }),
            ])
            if (journalResult.error || issueResult.error) throw journalResult.error ?? issueResult.error
            loadedCatalog = { journals: (journalResult.data ?? []) as Journal[], issues: (issueResult.data ?? []) as JournalIssue[] }
          }
          if (itemIds.length) {
            const [historyResult, publicationResult] = await Promise.all([
              supabase.schema('crdc').from('request_status_history').select('history_id, item_id, status_id, changed_at, note').in('item_id', itemIds).order('changed_at', { ascending: false }),
              supabase.schema('crdc').from('publication_submissions').select('submission_id, item_id, journal_id, issue_id, decision, accepted_at').in('item_id', itemIds),
            ])
            if (historyResult.error || publicationResult.error) throw historyResult.error ?? publicationResult.error
            historyRows = (historyResult.data ?? []) as HistoryRow[]
            publicationRows = (publicationResult.data ?? []) as PublicationRow[]
          }
        }

        if (!alive) return
        const fileMap = new Map(((fileResult.data ?? []) as { request_id: number; research_file_path: string | null }[]).map((r) => [r.request_id, r.research_file_path]));
        const versions = (versionResult.data ?? []) as FileVersion[]
        setRequests(requestRows.map((r) => ({ ...r, research_file_path: fileMap.get(r.request_id) ?? null, research_file_versions: versions.filter((v) => v.request_id === r.request_id) })))
        setPageHasMore(Boolean(fetchedRows[0]?.has_more))
        setItems(itemRows)
        setCenterDays(toItemTargets(centerRows))
        setStatuses((statusResult.data ?? []) as RequestStatus[])
        setServices((serviceResult.data ?? []) as { service_id: number; name_ar: string; name_en?: string | null }[])
        setStaffMembers((staffResult.data ?? []) as StaffProfile[])
        setRequesters(new Map(researcherRows.map((researcher) => [researcher.researcher_id, researcher])))
        setHistory(historyRows)
        setPublications(publicationRows)
        if (loadedCatalog) {
          catalogLoadedRef.current = true
          setJournals(loadedCatalog.journals)
          setIssues(loadedCatalog.issues)
        }
        setSelectedJournalByItem({})
        setSelectedIssueByItem({})
      } catch {
        if (alive) setError(view === 'requests'
          ? { ar: 'حدثت مشكلة أثناء تحميل الطلبات. تحقّق من الاتصال أو صلاحيات الحساب وحاول مرة أخرى.', en: 'Failed to load requests. Check your connection or permissions and try again.' }
          : { ar: 'تعذّر تحميل الطلبات المسندة. يُرجى المحاولة بعد قليل.', en: 'Unable to load assigned requests right now. Please try again shortly.' })
      } finally {
        if (alive) {
          setQueueLoading(false)
          setOperationLoading(false)
        }
      }
    })()
    return () => { alive = false }
  }, [isAdmin, canOperate, view, filterStatus, filterWorkType, search, pageIndex, pageCursor])

  useEffect(() => {
    if (!isAdmin || view !== 'requests' || !supabase) return
    let alive = true
    void (async () => {
      const { data, error: workloadError } = await supabase.schema('crdc').rpc('get_staff_workload')
      // Workload is a hint for the admin; if it cannot load, assignment still works without it.
      if (!alive || workloadError) return
      setWorkload(new Map(((data ?? []) as { staff_id: string; open_items: number; revisions_items: number }[])
        .map((row) => [row.staff_id, { open: Number(row.open_items), revisions: Number(row.revisions_items) }])))
    })()
    return () => { alive = false }
  }, [isAdmin, view, workloadVersion])

  useEffect(() => {
    if (!isAdmin || !supabase) return
    let alive = true
    void supabase.schema('crdc').from('consultation_requests').select('consultation_id', { count: 'exact', head: true }).eq('status', 'new')
      .then(({ count, error: countError }) => { if (alive && !countError) setNewConsultations(count ?? 0) })
    return () => { alive = false }
  }, [isAdmin, view, consultationVersion])

  const workloadText = (staffId: string) => {
    const load = workload.get(staffId)
    if (!load) return ''
    const count = new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'ar-EG').format(load.open)
    // Workable items only (paid, in progress, in revisions); items still awaiting payment are not counted.
    if (load.open === 0) return t(' · بدون بنود قيد العمل', ' · no items in hand')
    return lang === 'en' ? ` · ${load.open} item${load.open === 1 ? '' : 's'} in hand` : ` · ${load.open === 1 ? 'بند' : load.open === 2 ? 'بندان' : `${count} ${load.open <= 10 ? 'بنود' : 'بندًا'}`} قيد العمل`
  }

  const countFor = (metric: string, category: string) =>
    Number(rows.find((row) => row.metric === metric && row.category === category)?.request_count ?? 0)
  const total = countFor('total', 'all')
  const egyptian = countFor('applicant_type', 'egyptian')
  const foreign = countFor('applicant_type', 'foreign')
  const summaryStatuses = rows.filter((row) => row.metric === 'status')
  const statusById = useMemo(() => new Map(statuses.map((status) => [status.status_id, status])), [statuses])
  const statusByCode = useMemo(() => new Map(statuses.map((status) => [status.code, status])), [statuses])
  const assignableStaff = staffMembers.filter((member) => member.is_active && OPERATIONAL_ROLES.includes(member.role))
  const serviceById = useMemo(() => new Map(services.map((service) => [service.service_id, service])), [services])
  // An item in revisions whose researcher sent a file after the latest revisions request: the turn is back with staff.
  const revisedFileWaiting = useMemo(() => {
    const revisionsId = statuses.find((status) => status.code === 'REVISIONS')?.status_id
    const waiting = new Set<number>()
    for (const item of items) {
      if (revisionsId === undefined || item.status_id !== revisionsId) continue
      const latestUpload = (requests.find((row) => row.request_id === item.request_id)?.research_file_versions ?? [])
        .reduce((latest, version) => (version.uploaded_at > latest ? version.uploaded_at : latest), '')
      const requestedAt = history.filter((row) => row.item_id === item.item_id && row.status_id === revisionsId)
        .reduce((latest, row) => (row.changed_at > latest ? row.changed_at : latest), '')
      if (latestUpload && latestUpload > requestedAt) waiting.add(item.item_id)
    }
    return waiting
  }, [items, requests, history, statuses])
  // Items with a new revised file come first; otherwise the page order is kept.
  const operationalItems = useMemo(() => [...items].sort((a, b) =>
    Number(revisedFileWaiting.has(b.item_id)) - Number(revisedFileWaiting.has(a.item_id))), [items, revisedFileWaiting])

  const getRequestStatus = (request: QueueRequest) => ({
    code: request.queue_status_code,
    label: request.queue_status_code === 'MIXED' ? t('مراحل مختلفة', 'Mixed Stages')
      : request.queue_status_code === 'NO_ITEMS' ? t('بدون بنود', 'No Items')
        : (() => { const s = statusByCode.get(request.queue_status_code); return s ? pickName(s, lang) : t('غير محدد', 'Unspecified') })(),
  })

  function resetPagination() {
    setPageIndex(0)
    setCursorStack([null])
  }

  function nextPage() {
    if (!pageHasMore || !requests.length) return
    const lastRequest = requests[requests.length - 1]
    setCursorStack((current) => [
      ...current.slice(0, pageIndex + 1),
      { created_at: lastRequest.created_at, request_id: lastRequest.request_id },
    ])
    setPageIndex((current) => current + 1)
  }

  function previousPage() {
    if (pageIndex > 0) setPageIndex((current) => current - 1)
  }

  async function issuePaymentOrder(request: QueueRequest) {
    if (!supabase || !isAdmin) return
    setBusyRequest(request.request_id)
    setError(null)
    setNotice(null)
    try {
      const { data, error: rpcError } = await supabase.schema('crdc').rpc('issue_payment_order', { p_request_id: request.request_id })
      if (rpcError) throw rpcError
      const paymentIds = (data ?? []) as number[]
      const orderStatus = statuses.find((status) => status.code === 'PAYMENT_ORDER')
      if (orderStatus) {
        setItems((current) => current.map((item) =>
          item.request_id === request.request_id && item.payment_id == null
            ? { ...item, status_id: orderStatus.status_id, payment_id: paymentIds[0] ?? item.payment_id }
            : item))
      }
      setNotice({
        ar: `تم إصدار أمر الدفع للطلب رقم ${request.request_id} (${paymentIds.length} إذن).`,
        en: `Payment order issued for request #${request.request_id} (${paymentIds.length} order(s)).`,
      })
    } catch (issueError) {
      setError(friendlyErrorText(issueError, {
        '42501': { ar: 'تعذّر إصدار أمر الدفع: حسابك ليس مدير نظام، أو أنت باحث هذا الطلب.', en: 'Cannot issue payment order: you are not an admin, or you are the researcher of this request.' },
        '23514': { ar: 'لا توجد بنود مقدّمة وغير مدفوعة في هذا الطلب.', en: 'No submitted unpaid items in this request.' },
      }))
    } finally {
      setBusyRequest(null)
    }
  }

  async function assignItem(request: QueueRequest, item: RequestItem, staffId: string) {
    if (!supabase || !staffId) return
    setBusyRequest(request.request_id); setError(null); setNotice(null)
    try {
      const selectedStaff = assignableStaff.find((member) => member.staff_id === staffId)
      if (!selectedStaff) throw new UiError('اختر موظفًا نشطًا من القائمة.', 'Please select an active staff member from the list.')
      if (!roleMatchesService(selectedStaff.role, item.service_id)) throw new UiError('تخصص الموظف لا يطابق هذه الخدمة.', 'Staff specialization does not match this service.')
      const { data, error: updateError } = await supabase.schema('crdc').from('request_items').update({ assigned_staff_id: staffId }).eq('item_id', item.item_id).select('item_id')
      if (updateError) throw updateError
      if (!(data ?? []).length) throw new UiError('تعذّر تأكيد تعيين البند. حدّث القائمة وراجع الطلب.', 'Could not confirm item assignment. Refresh and review.')
      setItems((current) => current.map((row) => row.item_id === item.item_id ? { ...row, assigned_staff_id: staffId } : row))
      setWorkloadVersion((version) => version + 1)
      const service = serviceById.get(item.service_id); const serviceLabel = service ? pickName(service, lang) : t('الخدمة', 'Service')
      setNotice({ ar: `تم تعيين ${ROLE_NAMES[selectedStaff.role].ar} ${selectedStaff.full_name} على بند ${serviceLabel} في الطلب رقم ${request.request_id}.`, en: `Assigned ${ROLE_NAMES[selectedStaff.role].en} ${staffName(selectedStaff, 'en')} to ${serviceLabel} on request #${request.request_id}.` })
    } catch (assignmentError) {
      setError(friendlyErrorText(assignmentError, { '42501': { ar: 'تم رفض التعيين. تأكّد من أن تخصص الموظف يطابق الخدمة وأنه نشط.', en: 'Assignment denied. Ensure the staff member is active and matches this service.' } }))
    } finally { setBusyRequest(null) }
  }

  async function openResearchFile(path: string) {
    if (!supabase) return
    setError(null)
    const { data, error: signedError } = await supabase.storage.from('research-files').createSignedUrl(path, 300)
    if (signedError) { setError(friendlyErrorText(signedError)); return }
    setFileLinks((current) => ({ ...current, [path]: data.signedUrl }))
  }

  // One button per file: the original, then each revised version in order. Signed links last five minutes.
  function researchFileLinks(request: QueueRequest) {
    const files = [
      ...(request.research_file_path ? [{ path: request.research_file_path, label: t('عرض / تحميل البحث', 'View / Download Research'), open: t('فتح ملف البحث (صالح ٥ دقائق)', 'Open research file (valid 5 minutes)') }] : []),
      ...(request.research_file_versions ?? []).map((version) => {
        const number = new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'ar-EG').format(version.version_no)
        const date = new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'ar-EG', { dateStyle: 'medium' }).format(new Date(version.uploaded_at))
        return { path: version.storage_path, label: t(`النسخة المعدّلة ${number} · ${date}`, `Revised version ${version.version_no} · ${date}`), open: t(`فتح النسخة ${number} (صالح ٥ دقائق)`, `Open version ${version.version_no} (valid 5 minutes)`) }
      }),
    ]
    return files.map((file) => <span key={file.path}> · {fileLinks[file.path]
      ? <a className="quiet-button" href={fileLinks[file.path]} target="_blank" rel="noopener noreferrer">{file.open}</a>
      : <button type="button" className="quiet-button" onClick={() => void openResearchFile(file.path)}>{file.label}</button>}</span>)
  }

  async function updateStatus(item: RequestItem, statusCode: string, note: string) {
    if (!supabase || !statusCode) return
    setBusyItem(item.item_id); setError(null); setNotice(null)
    try {
      const { error: rpcError } = await supabase.schema('crdc').rpc('set_request_item_status', { p_item_id: item.item_id, p_status_code: statusCode, p_note: note.trim() || null })
      if (rpcError) throw rpcError
      const nextStatus = statuses.find((status) => status.code === statusCode)
      if (!nextStatus) throw new UiError('الحالة غير متاحة.', 'Selected status is unavailable.')
      const { data: savedHistory, error: historyError } = await supabase.schema('crdc').from('request_status_history')
        .select('history_id, item_id, status_id, changed_at, note').eq('item_id', item.item_id).order('changed_at', { ascending: false })
      if (historyError) throw historyError
      setItems((current) => current.map((row) => row.item_id === item.item_id ? { ...row, status_id: nextStatus.status_id } : row))
      setHistory((current) => [
        ...current.filter((row) => row.item_id !== item.item_id),
        ...((savedHistory ?? []) as HistoryRow[]),
      ])
      setNotice({ ar: 'تم تحديث حالة البند وتسجيلها في السجل.', en: 'Item status updated and logged in history.' })
    } catch (operationError) { setError(friendlyErrorText(operationError)) }
    finally { setBusyItem(null) }
  }

  async function updatePublication(itemId: number, form: HTMLFormElement) {
    if (!supabase) return
    setBusyItem(itemId); setError(null); setNotice(null)
    const data = new FormData(form)
    const journalId = Number(data.get('journal_id'))
    const issueRaw = data.get('issue_id')
    const issueId = issueRaw ? Number(issueRaw) : null
    try {
      if (!Number.isInteger(journalId) || journalId <= 0 || !journals.some((journal) => journal.journal_id === journalId)) {
        throw new UiError({ ar: 'اختر مجلة صالحة من القائمة.', en: 'Select a valid journal from the list.' })
      }
      const decision = String(data.get('decision')) as PublicationRow['decision']
      const { error: rpcError } = await supabase.schema('crdc').rpc('update_publication_submission', {
        p_item_id: itemId, p_decision: decision, p_journal_id: journalId, p_issue_id: issueId,
      })
      if (rpcError) throw rpcError
      setPublications((current) => current.map((row) => row.item_id === itemId ? { ...row, decision, journal_id: journalId, issue_id: issueId, accepted_at: decision === 'accepted' ? (row.accepted_at ?? new Date().toISOString().slice(0, 10)) : null } : row))
      setNotice({ ar: 'تم حفظ قرار النشر.', en: 'Publication decision saved.' })
    } catch (operationError) { setError(friendlyErrorText(operationError)) }
    finally { setBusyItem(null) }
  }

  function selectTab(next: typeof view) {
    setView(next)
    setDrawerOpen(false)
    setError(null)
    setNotice(null)
  }

  const analyticsButton = canViewOverview ? (
    <button type="button" className={view === 'analytics' ? 'active' : ''} aria-current={view === 'analytics' ? 'page' : undefined} onClick={() => selectTab('analytics')}>
      <StaffNavIcon path="M4 19h16M7 16V9M12 16V5M17 16v-4" />
      <span>{isEn ? 'Analytics & KPIs' : 'الإحصائيات والمؤشرات'}</span>
    </button>
  ) : null

  return (
    <div className="public-layout staff-layout" dir={dir}>
      <header className="public-mobilebar researcher-mobilebar staff-mobilebar">
        <button
          ref={menuToggleRef}
          type="button"
          className="public-menu-button"
          aria-expanded={drawerOpen}
          aria-controls="staff-sidebar"
          aria-label={t('فتح القائمة', 'Open menu')}
          onClick={() => setDrawerOpen((value) => !value)}
        >
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false">
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
        </button>
        <a
          className="public-mobilebar-brand"
          href="#staff-home"
          onClick={(e) => { e.preventDefault(); selectTab(staff.role === 'cashier' ? 'cashier' : staff.role === 'viewer' ? 'analytics' : 'overview') }}
          aria-label={t('مركز الاستشارات والبحوث والتطوير', 'Consultation, Research & Development Center')}
        >
          <img className="brand-seal" src="/brand/crdc-seal-96.webp" width={36} height={36} alt="" />
          <strong>{t('مركز الاستشارات والبحوث والتطوير', 'Consultation, Research & Development Center')}</strong>
        </a>
        <div className="staff-top-actions">
          <span className="staff-name">{staffName(staff, lang)}</span>
          <span className="role-badge">{ROLE_NAMES[staff.role][lang]}</span>
          <HeaderControls />
          <button type="button" className="quiet-button" onClick={onSignOut}>{isEn ? 'Sign Out' : 'تسجيل الخروج'}</button>
        </div>
      </header>

      <div className="public-backdrop" data-open={drawerOpen} onClick={() => setDrawerOpen(false)} aria-hidden="true" />

      <aside ref={sidebarRef} id="staff-sidebar" className="public-sidebar staff-sidebar" data-open={drawerOpen}>
        <a
          className="brand"
          href="#staff-home"
          onClick={(e) => { e.preventDefault(); selectTab(staff.role === 'cashier' ? 'cashier' : staff.role === 'viewer' ? 'analytics' : 'overview') }}
        >
          <img className="brand-seal" src="/brand/crdc-seal-96.webp" width={48} height={48} alt="" />
          <span>
            <strong>{t('مركز الاستشارات والبحوث والتطوير', 'Consultation, Research & Development Center')}</strong>
            <small>{isEn ? 'Sadat Academy · Staff Console' : 'أكاديمية السادات · لوحة الموظفين'}</small>
          </span>
        </a>

        <nav className="public-sidebar-nav staff-sidebar-nav" aria-label={t('التنقل في لوحة الموظف', 'Staff console navigation')}>
          {staff.role === 'viewer' && analyticsButton}
          {canViewOverview && (
            <button type="button" className={view === 'overview' ? 'active' : ''} aria-current={view === 'overview' ? 'page' : undefined} onClick={() => selectTab('overview')}>
              <StaffNavIcon path="M4 5a1 1 0 0 1 1-1h6v7H4V5zm9 0a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v4h-7V5zM4 13h7v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6zm9-2h7v8a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-8z" />
              <span>{isEn ? 'Overview & Statistics' : 'نظرة عامة وإحصائيات'}</span>
            </button>
          )}
          {isAdmin && analyticsButton}
          {(isAdmin || isCashier) && (
            <button type="button" className={view === 'cashier' ? 'active' : ''} aria-current={view === 'cashier' ? 'page' : undefined} onClick={() => selectTab('cashier')}>
              <StaffNavIcon path="M5 6h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM3 10h18M16 14h2" />
              <span>{isEn ? 'Review Payment Receipts' : 'مراجعة إيصالات السداد'}</span>
            </button>
          )}
          {isAdmin && (
            <button type="button" className={view === 'requests' ? 'active' : ''} aria-current={view === 'requests' ? 'page' : undefined} onClick={() => selectTab('requests')}>
              <StaffNavIcon path="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
              <span>{isEn ? 'Requests & Assignments' : 'إدارة الطلبات والتعيينات'}</span>
            </button>
          )}
          {isAdmin && (
            <button type="button" className={view === 'consulting' ? 'active' : ''} aria-current={view === 'consulting' ? 'page' : undefined} onClick={() => selectTab('consulting')}>
              <StaffNavIcon path="M4 8h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM9 8V6a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 13h18" />
              <span>{isEn ? 'Consultation Requests' : 'طلبات الاستشارات'}</span>
              {newConsultations > 0 && <span className="nav-badge" data-testid="new-consultations" aria-label={isEn ? `${newConsultations} new` : `${new Intl.NumberFormat('ar-EG').format(newConsultations)} جديد`}>{new Intl.NumberFormat(isEn ? 'en-US' : 'ar-EG').format(newConsultations)}</span>}
            </button>
          )}
          {canOperate && (
            <button type="button" className={view === 'assigned' ? 'active' : ''} aria-current={view === 'assigned' ? 'page' : undefined} onClick={() => selectTab('assigned')}>
              <StaffNavIcon path="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" />
              <span>{isAdmin ? (isEn ? 'All Requests & Items' : 'كل الطلبات والبنود') : (isEn ? 'My Assigned Requests' : 'الطلبات المسندة إليّ')}</span>
            </button>
          )}
        </nav>

        <div className="public-sidebar-actions">
          <button type="button" className="public-signin" onClick={() => { setDrawerOpen(false); onSignOut() }}>
            {isEn ? 'Sign Out' : 'تسجيل الخروج'}
          </button>
        </div>

        <img className="public-academy" src="/brand/sams-logo-192.jpg" width={44} height={44} alt={t('شعار أكاديمية السادات للعلوم الإدارية', 'Sadat Academy for Management Sciences logo')} />
      </aside>

      <main className="page-shell researcher-shell staff-shell">

      <div className={isAdmin ? "admin-workspace-layout" : undefined}>{isAdmin && <AdminSearchSidebar lang={lang} isEn={isEn} />}<section className="portal-content" id="staff-home">
        {!canViewOverview && !isAdmin && !canOperate && !isCashier ? (
          <><div className="portal-heading"><span className="eyebrow">{t('لوحة الموظفين', 'Staff Dashboard')}</span><h1>{t('أهلًا،', 'Welcome,')} {staffName(staff, lang)}</h1></div><div className="portal-card staff-placeholder"><p>{t(`تم تسجيل دخولك بصلاحية ${ROLE_NAMES[staff.role].ar}. ستُضاف الشاشات الخاصة بهذا الدور في مرحلة لاحقة.`, `Signed in as ${ROLE_NAMES[staff.role].en}. Role-specific screens will be added in a future update.`)}</p></div></>
        ) : view === 'analytics' && canViewOverview ? (
          <Suspense fallback={<div className="portal-card loading" aria-busy="true"><span className="spinner" /> {t('جارٍ تحميل لوحة التحليلات...', 'Loading analytics...')}</div>}><AnalyticsDashboard /></Suspense>
        ) : view === 'overview' ? (
          <>
            <div className="portal-heading"><span className="eyebrow">{t('لوحة الموظفين', 'Staff Dashboard')}</span><h1>{isEn ? 'Overview & Statistics' : 'نظرة عامة وإحصائيات'}</h1><p>{t('أرقام مجمّعة عن الطلبات، دون عرض بيانات الباحثين أو تفاصيل طلباتهم.', 'Aggregated request figures, without exposing researcher personal details or request details.')}</p></div>
            {!canViewOverview ? <div className="portal-card staff-placeholder"><h2>{t('أهلًا،', 'Welcome,')} {staffName(staff, lang)}</h2><p>{t('تابع إدارة الطلبات من التبويب المخصص.', 'Manage requests from the dedicated tab.')}</p></div> : loadingOverview ? <div className="portal-card loading"><span className="spinner" /> {isEn ? 'Loading figures...' : 'جارٍ تحميل الأرقام...'}</div> : error ? <p className="message error" role="alert">{error[lang]}</p> : (
              <>
                <div className="staff-stat-grid">
                  <article className="portal-card staff-stat-card"><span>{isEn ? 'Total Requests' : 'إجمالي الطلبات'}</span><strong>{total.toLocaleString(isEn ? 'en-US' : 'ar-EG')}</strong><small>{isEn ? 'All registered requests' : 'كل الطلبات المسجلة'}</small></article>
                  <article className="portal-card staff-stat-card"><span>{isEn ? 'Egyptian Requests' : 'طلبات المصريين'}</span><strong>{egyptian.toLocaleString(isEn ? 'en-US' : 'ar-EG')}</strong><small>{isEn ? 'By applicant category' : 'حسب فئة الباحث'}</small></article>
                  <article className="portal-card staff-stat-card"><span>{isEn ? 'International Requests' : 'طلبات الوافدين'}</span><strong>{foreign.toLocaleString(isEn ? 'en-US' : 'ar-EG')}</strong><small>{isEn ? 'By applicant category' : 'حسب فئة الباحث'}</small></article>
                </div>
                <section className="portal-card staff-status-card" aria-labelledby="status-heading">
                  <div className="staff-section-heading"><div><span className="eyebrow">{isEn ? 'Request Distribution' : 'توزيع الطلبات'}</span><h2 id="status-heading">{isEn ? 'By Status' : 'حسب الحالة'}</h2></div><span className="role-badge">{isEn ? 'Aggregated View' : 'عرض مجمّع'}</span></div>
                  {summaryStatuses.length ? <ul className="staff-status-list">{summaryStatuses.map((row) => <li key={row.category}><span>{pickName({ name_ar: row.label, name_en: row.label_en }, lang)}</span><strong>{Number(row.request_count).toLocaleString(isEn ? 'en-US' : 'ar-EG')}</strong></li>)}</ul> : <p className="empty-state">{t('لا توجد حالات طلبات للعرض حاليًا.', 'No request statuses to display right now.')}</p>}
                </section>
              </>
            )}
          </>
        ) : view === 'consulting' && isAdmin ? (
          <ConsultationQueueView onChanged={() => setConsultationVersion((version) => version + 1)} />
        ) : view === 'cashier' ? (
          <CashierQueueView isAdmin={isAdmin} isCashier={isCashier} statusById={statusById} onStatusesLoaded={setStatuses} onServicesLoaded={setServices} />
        ) : view === 'requests' ? (
          <>
            <div className="portal-heading"><span className="eyebrow">{isEn ? 'Center Administration' : 'إدارة المركز'}</span><h1>{isEn ? 'Requests & Assignments' : 'إدارة الطلبات والتعيينات'}</h1><p>{isEn ? 'Review requests and items, and assign an active reviewer or statistician to each request.' : 'راجع الطلبات وبنودها، وعيّن مراجعًا أو إحصائيًا نشطًا لكل طلب.'}</p></div>
            {notice && <p className="message success" role="status">{notice[lang]}</p>}
            {error && <p className="message error" role="alert">{error[lang]}</p>}
            <div className="queue-filters portal-card">
              <label>{isEn ? 'Search' : 'بحث'}<input type="search" name="queue_search" aria-label={t('بحث في الطلبات', 'Search requests')} value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder={isAdmin ? t('عنوان الرسالة أو اسم الباحث أو رقم الطلب', 'Title, researcher name or request no.') : t('عنوان الرسالة أو رقم الطلب', 'Title or request no.')} maxLength={100} /></label>
              <label>{isEn ? 'Status' : 'الحالة'}<select aria-label={t('التصفية حسب الحالة', 'Filter by status')} value={filterStatus} onChange={(event) => { setFilterStatus(event.target.value); resetPagination() }}><option value="all">{isEn ? 'All Statuses' : 'كل الحالات'}</option>{statuses.map((status) => <option key={status.code} value={status.code}>{pickName(status, lang)}</option>)}<option value="MIXED">{isEn ? 'Mixed Stages' : 'مراحل مختلفة'}</option><option value="NO_ITEMS">{isEn ? 'No Items' : 'بدون بنود'}</option></select></label>
              <label>{isEn ? 'Work Type' : 'نوع العمل'}<select aria-label={t('التصفية حسب نوع العمل', 'Filter by work type')} value={filterWorkType} onChange={(event) => { setFilterWorkType(event.target.value); resetPagination() }}><option value="all">{isEn ? 'All Work Types' : 'كل أنواع العمل'}</option><option value="thesis">{isEn ? 'Academic Thesis' : 'رسالة علمية'}</option><option value="paper">{isEn ? 'Research Paper' : 'بحث للنشر'}</option></select></label>
              <span className="queue-result-count">{isEn ? 'Page requests: ' : 'طلبات الصفحة: '}{requests.length.toLocaleString(isEn ? 'en-US' : 'ar-EG')}</span>
            </div>
            {queueLoading ? <div className="portal-card loading"><span className="spinner" /> {t('جارٍ تحميل الطلبات...', 'Loading requests...')}</div> : error && !requests.length ? null : requests.length ? (
              <div className="request-list admin-request-list">
                {requests.map((request) => {
                  const requestItems = items.filter((item) => item.request_id === request.request_id)
                  const assignedIds = [...new Set(requestItems.map((item) => item.assigned_staff_id).filter(Boolean))] as string[]
                  const assignedNames = assignedIds.map((id) => { const m = staffMembers.find((member) => member.staff_id === id); return m ? staffName(m, lang) : t('موظف غير متاح', 'Unavailable staff') })
                  const requester = requesters.get(request.researcher_id)
                  const overall = getRequestStatus(request)
                  const canIssueOrder = requestItems.some((item) => item.payment_id == null && statuses.find((s) => s.status_id === item.status_id)?.code === 'SUBMITTED')
                  return (
                    <article className="portal-card admin-request-card" data-testid="admin-request-row" data-request-id={request.request_id} key={request.request_id}>
                      <div className="admin-request-heading"><div><span className="request-type">{request.work_type === 'thesis' ? t('رسالة علمية', 'Academic Thesis') : t('بحث للنشر', 'Research Paper')}</span><h2>{request.work_title}</h2></div><span className="request-card-status">{overall.label}</span></div>
                      <dl className="admin-request-facts">
                        <dt>{t('رقم الطلب', 'Request ID')}</dt><dd><span dir="ltr">#{request.request_id}</span></dd>
                        <dt>{t('الباحث', 'Researcher')}</dt><dd>{requester?.full_name ?? t('بيانات الباحث غير متاحة', 'Researcher details unavailable')} <small dir="ltr">{requester?.email ?? ''}</small></dd>
                        <dt>{t('فئة الباحث', 'Applicant Category')}</dt><dd>{request.applicant_type === 'egyptian' ? t('مصري', 'Egyptian') : t('وافد', 'International')}</dd>
                        <dt>{t('تاريخ التقديم', 'Submitted On')}</dt><dd>{formatDate(request.created_at, lang)}</dd>
                        <dt>{t('عدد البنود', 'Service Items')}</dt><dd>{request.item_count.toLocaleString(isEn ? 'en-US' : 'ar-EG')}</dd>
                        <dt>{t('المعيّنون حاليًا', 'Currently Assigned')}</dt><dd className="assigned-staff-names">{assignedNames.length ? assignedNames.join('، ') : t('لم يُعيَّن أحد بعد', 'Not assigned yet')}</dd>
                      </dl>
                      <div className="admin-request-assignment">
                        {canIssueOrder && <div className="admin-request-payment-order">
                          <button className="primary-button" disabled={busyRequest !== null} onClick={() => void singleFlight(() => issuePaymentOrder(request))}>
                            {t('إصدار أمر الدفع', 'Issue Payment Order')}
                          </button>
                        </div>}
                        <div className="admin-item-assignments">{requestItems.map((item) => { const service = serviceById.get(item.service_id); const serviceLabel = service ? pickName(service, lang) : t('خدمة', 'Service'); const itemStatus = statusById.get(item.status_id); const eligibleStaff = assignableStaff.filter((member) => roleMatchesService(member.role, item.service_id)); return (<div className="admin-item-assignment-row" key={item.item_id}><div className="admin-item-assignment-meta"><strong>{serviceLabel}{itemOption(item) ? ` · ${itemOption(item)}` : ''}</strong>{itemStatus && <small className="item-status-badge">{pickName(itemStatus, lang)}</small>}<TargetBadge days={centerDays.get(item.item_id)} en={lang === 'en'} /></div><label className="admin-item-assignment-field">{t('تعيين المراجع أو الإحصائي', 'Assign Reviewer or Statistician')}<select aria-label={t('تعيين المراجع أو الإحصائي', 'Assign Reviewer or Statistician')} value={item.assigned_staff_id ?? ''} disabled={busyRequest !== null} onChange={(event) => { const staffId = event.target.value; void singleFlight(() => assignItem(request, item, staffId)) }}><option value="">{t('اختر موظفًا نشطًا', 'Select an active staff member')}</option>{eligibleStaff.map((member) => <option value={member.staff_id} key={member.staff_id}>{staffName(member, lang)} · {ROLE_NAMES[member.role][lang]}{workloadText(member.staff_id)}</option>)}</select></label></div>) })}</div>
                        {busyRequest === request.request_id && <span className="assignment-saving">{t('جارٍ حفظ التعيين...', 'Saving assignment...')}</span>}
                      </div>
                    </article>
                  )
                })}
              </div>
            ) : <div className="portal-card empty-requests"><h2>{t('لا توجد طلبات مطابقة', 'No Matching Requests')}</h2><p>{t('غيّر عوامل التصفية لعرض طلبات أخرى.', 'Adjust filters to view other requests.')}</p></div>}
            {!queueLoading && !error && requests.length > 0 && <nav className="queue-pagination" aria-label={t('التنقل بين صفحات الطلبات', 'Requests pagination')}>
              <button className="quiet-button" disabled={pageIndex === 0} onClick={previousPage}>{t('السابق', 'Previous')}</button>
              <span>{t('صفحة ', 'Page ')}{(pageIndex + 1).toLocaleString(isEn ? 'en-US' : 'ar-EG')}</span>
              <button className="quiet-button" disabled={!pageHasMore} onClick={nextPage}>{t('التالي', 'Next')}</button>
            </nav>}
          </>
        ) : (
          <>
            <div className="portal-heading"><span className="eyebrow">{isEn ? 'Workspace' : 'مساحة العمل'}</span><h1>{isAdmin ? (isEn ? 'All Requests & Items' : 'كل الطلبات والبنود') : (isEn ? 'My Assigned Requests' : 'الطلبات المسندة إليّ')}</h1><p>{isAdmin ? t('بصفتك مدير النظام، تظهر هنا بنود جميع الطلبات ويمكنك متابعة حالاتها وقرارات النشر.', 'As System Admin, all request items appear here so you can track statuses and publication decisions.') : t('حدّث البنود المسندة إليك، وسجّل ملاحظتك في مسار الطلب.', 'Update items assigned to you and log notes in the request timeline.')}</p></div>
            {notice && <p className="message success" role="status">{notice[lang]}</p>}
            {error && <p className="message error" role="alert">{error[lang]}</p>}
            {operationLoading ? <div className="portal-card loading"><span className="spinner" /> {t('جارٍ تحميل الطلبات...', 'Loading requests...')}</div> : items.length ? <div className="request-list operational-list">
              {operationalItems.map((item) => {
                const request = requests.find((row) => row.request_id === item.request_id)
                const current = statusById.get(item.status_id)
                const nextStatuses = statuses.filter((status) => (NEXT_OPERATIONAL_STATUSES[current?.code ?? ''] ?? []).includes(status.code))
                const noNextStatus = nextStatuses.length === 0
                const service = serviceById.get(item.service_id)
                const serviceLabel = service ? pickName(service, lang) : ''
                const publication = publications.find((row) => row.item_id === item.item_id)
                const itemHistory = history.filter((row) => row.item_id === item.item_id)
                if (!request) return null
                return <article className="portal-card operational-item" data-testid="assigned-case" data-item-id={item.item_id} key={item.item_id}>
                  <div className="admin-request-heading"><div><span className="request-type">{serviceLabel ? `${serviceLabel}${itemOption(item) ? ` — ${itemOption(item)}` : ''} · ` : ''}{request.work_type === 'thesis' ? t('رسالة علمية', 'Academic Thesis') : t('بحث للنشر', 'Research Paper')}</span><h2>{request.work_title} <span className="request-number" dir="ltr">#{request.request_id}</span></h2><TargetBadge days={centerDays.get(item.item_id)} en={lang === 'en'} />{revisedFileWaiting.has(item.item_id) && <span className="revised-badge" data-testid="revised-badge">{t('وصلت نسخة معدّلة جديدة من الباحث', 'New revised version from the researcher')}</span>}</div><span className="request-card-status">{current ? pickName(current, lang) : t('غير محدد', 'Unspecified')}</span><button type="button" className="quiet-button item-toggle" aria-expanded={expandedItemIds.has(item.item_id)} aria-controls={'item-body-' + item.item_id} onClick={() => setExpandedItemIds((prev) => { const next = new Set(prev); if (next.has(item.item_id)) next.delete(item.item_id); else next.add(item.item_id); return next })} aria-label={expandedItemIds.has(item.item_id) ? t('\u0625\u062e\u0641\u0627\u0621 \u0627\u0644\u062a\u0641\u0627\u0635\u064a\u0644', 'Hide details') : t('\u0639\u0631\u0636 \u0627\u0644\u062a\u0641\u0627\u0635\u064a\u0644', 'Show details')}></button></div>
                  <div id={'item-body-' + item.item_id} className="item-collapse" data-open={expandedItemIds.has(item.item_id) ? 'true' : 'false'} inert={!expandedItemIds.has(item.item_id)}>
                  <div className="item-collapse-inner">
                  <p className="operational-meta">{t('رقم الطلب', 'Request')} <span dir="ltr">#{request.request_id}</span> · {t('البند', 'Item')} <span dir="ltr">#{item.item_id}</span>{researchFileLinks(request)}</p>
                  <form className="operation-form" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); void singleFlight(() => updateStatus(item, String(form.get('status')), String(form.get('note') ?? ''))) }}>
                    <label>{t('الحالة التشغيلية', 'Operational Status')}<select name="status" aria-label={t('الحالة التشغيلية', 'Operational Status')} defaultValue="" key={item.status_id} disabled={noNextStatus} aria-describedby={noNextStatus ? `no-next-${item.item_id}` : undefined}><option value="" disabled>{t('اختر الحالة', 'Select status')}</option>{nextStatuses.map((status) => <option value={status.code} key={status.code}>{pickName(status, lang)}</option>)}</select>{noNextStatus && <small id={`no-next-${item.item_id}`}>{current?.code === 'DELIVERED' ? t('تم تسليم هذا البند، ولا توجد حالة تالية.', 'This item has been delivered; there is no next status.') : t('لا يمكن تحديث الحالة قبل اعتماد السداد.', 'The status can be updated only after payment is approved.')}</small>}</label>
                    <label>{t('ملاحظة للسجل', 'History Note')}<input name="note" placeholder={t('اكتب ملاحظة مختصرة (اختياري)', 'Write a brief note (optional)')} /><small>{t('ستظهر الملاحظة للباحث', 'This note will be visible to the researcher')}</small></label>
                    <button className="primary-button" disabled={busyItem !== null || noNextStatus} aria-busy={busyItem === item.item_id}>{busyItem === item.item_id ? t('جارٍ الحفظ...', 'Saving...') : t('حفظ الحالة', 'Save Status')}</button>
                  </form>
                  <section className="timeline"><h4>{t('سجل الحالة', 'Status History')}</h4>{itemHistory.length ? itemHistory.map((entry) => <div className="timeline-row" key={entry.history_id}><span className="timeline-dot" /><div><strong>{(() => { const s = statusById.get(entry.status_id); return s ? pickName(s, lang) : t('تحديث', 'Update') })()}</strong>{entry.note && <p>{entry.note}</p>}<time dateTime={entry.changed_at}>{formatDate(entry.changed_at, lang)}</time></div></div>) : <p className="empty-state">{t('لا توجد تحديثات بعد.', 'No visible updates yet.')}</p>}</section>
                  {publication && <form className="publication-editor" onSubmit={(event) => { event.preventDefault(); const formElement = event.currentTarget; void singleFlight(() => updatePublication(item.item_id, formElement)) }}>
                    <h4>{t('قرار النشر', 'Publication Decision')}</h4><label>{t('القرار', 'Decision')}<select name="decision" defaultValue={publication.decision}><option value="pending">{t('قيد المراجعة', 'Under Review')}</option><option value="revisions">{t('تعديلات', 'Revisions')}</option><option value="accepted">{t('مقبول', 'Accepted')}</option><option value="rejected">{t('مرفوض', 'Rejected')}</option></select></label>
                    <label>{t('المجلة', 'Journal')}<select name="journal_id" value={selectedJournalByItem[item.item_id] ?? publication.journal_id} onChange={(event) => {
                      const journalId = Number(event.target.value)
                      setSelectedJournalByItem((current) => ({ ...current, [item.item_id]: journalId }))
                      setSelectedIssueByItem((current) => ({ ...current, [item.item_id]: '' }))
                    }}>{journals.map((journal) => <option value={journal.journal_id} key={journal.journal_id}>{pickName(journal, lang)}</option>)}</select></label>
                    <label>{t('العدد', 'Issue')}<select name="issue_id" value={selectedIssueByItem[item.item_id] ?? publication.issue_id ?? ''} onChange={(event) => setSelectedIssueByItem((current) => ({ ...current, [item.item_id]: event.target.value ? Number(event.target.value) : '' }))}><option value="">{t('دون عدد', 'No issue assigned')}</option>{issues.filter((issue) => issue.journal_id === (selectedJournalByItem[item.item_id] ?? publication.journal_id)).map((issue) => <option value={issue.issue_id} key={issue.issue_id}>{issue.issue_month}/{issue.issue_year}</option>)}</select></label>
                    <button className="primary-button" disabled={busyItem !== null} aria-busy={busyItem === item.item_id}>{busyItem === item.item_id ? t('جارٍ الحفظ...', 'Saving...') : t('حفظ قرار النشر', 'Save Publication Decision')}</button>
                  </form>}
                  </div>
                  </div>
                </article>
              })}
            </div> : <div className="portal-card empty-requests"><h2>{isAdmin ? t('لا توجد بنود للعرض', 'No Items to Display') : t('لا توجد طلبات مسندة إليك', 'No Assigned Requests')}</h2><p>{isAdmin ? t('لا توجد بنود ضمن الصفحة الحالية.', 'There are no items on the current page.') : t('ستظهر هنا البنود التي عيّنها مدير النظام لحسابك.', 'Items assigned to your account by the admin will appear here.')}</p></div>}
            {!operationLoading && !error && requests.length > 0 && <nav className="queue-pagination" aria-label={t('التنقل بين صفحات الطلبات المسندة', 'Assigned requests pagination')}>
              <button className="quiet-button" disabled={pageIndex === 0} onClick={previousPage}>{t('السابق', 'Previous')}</button>
              <span>{t('صفحة ', 'Page ')}{(pageIndex + 1).toLocaleString(isEn ? 'en-US' : 'ar-EG')}</span>
              <button className="quiet-button" disabled={!pageHasMore} onClick={nextPage}>{t('التالي', 'Next')}</button>
            </nav>}
          </>
        )}
      </section></div>
      <footer className="page-footer"><span>CRDC</span><span>{isEn ? 'Consultation, Research & Development Center' : 'مركز الاستشارات والبحوث والتطوير'}</span><span>{isEn ? 'Staff Console' : 'لوحة الموظفين'}</span></footer>
    </main>
    </div>
  )
}









