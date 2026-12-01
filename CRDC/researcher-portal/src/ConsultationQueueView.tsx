import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from './supabase'
import { friendlyErrorText, useSingleFlight, type LocalizedText } from './errors'
import { useI18n } from './i18n'
import { CONSULTING_AREAS, EMPLOYEE_BANDS, SECTORS, UNSURE_AREA } from './ConsultingSection'

// Admin-only follow-up of consultation requests from organizations. RLS returns rows to active
// admins only; changes go through crdc.update_consultation_request().

type Status = 'new' | 'contacted' | 'proposal_sent' | 'won' | 'lost' | 'closed'
type Consultation = {
  consultation_id: number
  org_name: string
  sector: string | null
  employee_band: string | null
  areas: string[]
  need_description: string
  contact_name: string
  contact_role: string | null
  contact_email: string
  contact_phone: string | null
  status: Status
  staff_notes: string | null
  status_changed_at: string
  created_at: string
}

export const CONSULTATION_STATUSES: { code: Status; ar: string; en: string }[] = [
  { code: 'new', ar: 'جديد', en: 'New' },
  { code: 'contacted', ar: 'تم التواصل', en: 'Contacted' },
  { code: 'proposal_sent', ar: 'أُرسل العرض', en: 'Proposal sent' },
  { code: 'won', ar: 'تم الاتفاق', en: 'Agreed' },
  { code: 'lost', ar: 'لم يتم الاتفاق', en: 'Not agreed' },
  { code: 'closed', ar: 'مغلق', en: 'Closed' },
]
const OPEN_STATUSES: Status[] = ['new', 'contacted', 'proposal_sent']
const PAGE_SIZE = 50
const label = (list: readonly { code: string; ar: string; en: string }[], code: string, isEn: boolean) => {
  const found = list.find((entry) => entry.code === code)
  return found ? (isEn ? found.en : found.ar) : code
}

// WhatsApp links need the international number without '+'; Egyptian mobiles are written 01xxxxxxxxx.
const whatsappNumber = (phone: string) => {
  const digits = phone.replace(/\D/g, '')
  if (phone.trim().startsWith('+')) return digits
  if (/^01\d{9}$/.test(digits)) return `2${digits}`
  return digits
}

// How long a request has been in its current status, in whole days.
const daysSince = (iso: string) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000))

export default function ConsultationQueueView({ onChanged }: { onChanged?: () => void }) {
  const { lang, isEn, t } = useI18n()
  const [filter, setFilter] = useState<'open' | Status | 'all'>('open')
  const [rows, setRows] = useState<Consultation[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<LocalizedText | null>(null)
  const [notice, setNotice] = useState<LocalizedText | null>(null)
  const [savingId, setSavingId] = useState<number | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const singleFlight = useSingleFlight()
  const date = (value: string) => new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'ar-EG', { dateStyle: 'medium' }).format(new Date(value))

  // Newest first, one page at a time; the next page continues after the last row shown (keyset).
  function pageQuery(after: Consultation | null) {
    let query = supabase!.schema('crdc').from('consultation_requests')
      .select('consultation_id, org_name, sector, employee_band, areas, need_description, contact_name, contact_role, contact_email, contact_phone, status, staff_notes, status_changed_at, created_at')
      .order('created_at', { ascending: false }).order('consultation_id', { ascending: false }).limit(PAGE_SIZE + 1)
    if (filter === 'open') query = query.in('status', OPEN_STATUSES)
    else if (filter !== 'all') query = query.eq('status', filter)
    if (after) query = query.or(`created_at.lt."${after.created_at}",and(created_at.eq."${after.created_at}",consultation_id.lt.${after.consultation_id})`)
    return query
  }

  useEffect(() => {
    if (!supabase) return
    let alive = true
    setLoading(true)
    setError(null)
    void pageQuery(null).then(({ data, error: loadError }) => {
      if (!alive) return
      if (loadError) setError(friendlyErrorText(loadError))
      else {
        const page = (data ?? []) as Consultation[]
        setHasMore(page.length > PAGE_SIZE)
        setRows(page.slice(0, PAGE_SIZE))
      }
      setLoading(false)
    })
    return () => { alive = false }
  }, [filter])

  async function loadMore() {
    if (!supabase || rows.length === 0) return
    setLoadingMore(true)
    const { data, error: loadError } = await pageQuery(rows[rows.length - 1])
    if (loadError) setError(friendlyErrorText(loadError))
    else {
      const page = (data ?? []) as Consultation[]
      setHasMore(page.length > PAGE_SIZE)
      setRows((current) => [...current, ...page.slice(0, PAGE_SIZE)])
    }
    setLoadingMore(false)
  }

  async function save(event: FormEvent<HTMLFormElement>, row: Consultation) {
    event.preventDefault()
    if (!supabase) return
    const form = new FormData(event.currentTarget)
    const status = String(form.get('status')) as Status
    const notes = String(form.get('staff_notes') ?? '').trim()
    setSavingId(row.consultation_id)
    setError(null)
    setNotice(null)
    try {
      await singleFlight(async () => {
        const { error: rpcError } = await supabase!.schema('crdc').rpc('update_consultation_request', { p_consultation_id: row.consultation_id, p_status: status, p_staff_notes: notes || null })
        if (rpcError) throw rpcError
      })
      setRows((current) => current.map((entry) => entry.consultation_id === row.consultation_id
        ? { ...entry, status, staff_notes: notes || null, status_changed_at: status !== entry.status ? new Date().toISOString() : entry.status_changed_at }
        : entry))
      setNotice({ ar: `تم حفظ طلب «${row.org_name}».`, en: `Saved the request from “${row.org_name}”.` })
      onChanged?.()
    } catch (saveError) {
      setError(friendlyErrorText(saveError))
    } finally {
      setSavingId(null)
    }
  }

  return <>
    <div className="portal-heading"><span className="eyebrow">{t('إدارة المركز', 'Center Administration')}</span><h1>{t('طلبات الاستشارات', 'Consultation Requests')}</h1>
      <p>{t('طلبات المؤسسات من صفحة الاستشارات. بيانات التواصل تظهر للأدمن فقط، وتُستخدم للرد على الطلب.', 'Requests from organizations via the consulting page. Contact details are visible to admins only and are used to reply.')}</p></div>
    <div className="consult-filters" role="group" aria-label={t('تصفية حسب الحالة', 'Filter by status')}>
      {([['open', t('المفتوحة', 'Open')], ...CONSULTATION_STATUSES.map((s) => [s.code, isEn ? s.en : s.ar]), ['all', t('الكل', 'All')]] as [typeof filter, string][]).map(([code, text]) =>
        <button key={code} type="button" aria-pressed={filter === code} onClick={() => setFilter(code)}>{text}</button>)}
    </div>
    {error && <p className="message error portal-message" role="alert">{error[lang]}</p>}
    {notice && <p className="message success portal-message" role="status">{notice[lang]}</p>}
    {loading ? <div className="loading portal-loading"><span className="spinner" /> {t('جارٍ تحميل الطلبات...', 'Loading requests...')}</div>
      : rows.length === 0 ? <p className="empty-state">{t('لا توجد طلبات بهذه الحالة.', 'No requests with this status.')}</p>
      : <div className="consult-queue">{rows.map((row) => {
        const days = daysSince(row.status_changed_at)
        const age = isEn ? (days === 0 ? 'today' : `${days} d`) : days === 0 ? 'اليوم' : days === 1 ? 'يوم' : days === 2 ? 'يومان' : `${new Intl.NumberFormat('ar-EG').format(days)} ${days <= 10 ? 'أيام' : 'يومًا'}`
        const meta = [date(row.created_at), row.sector && label(SECTORS, row.sector, isEn), row.employee_band && label(EMPLOYEE_BANDS, row.employee_band, isEn), row.contact_name].filter(Boolean).join(isEn ? ', ' : '، ')
        return <article key={row.consultation_id} className={`portal-card consult-card status-${row.status}`} data-testid="consultation-card">
        <header>
          <div><h2>{row.org_name}</h2><p className="consult-meta">{meta}</p></div>
          <span className="consult-status"><span className="status-pill">{label(CONSULTATION_STATUSES, row.status, isEn)}</span><span className="consult-age" data-testid="consultation-age">{age}</span></span>
        </header>
        <ul className="consult-chips">{row.areas.map((code) => <li key={code}>{label([...CONSULTING_AREAS, UNSURE_AREA].map((a) => ({ code: a.code, ar: a.ar, en: a.en })), code, isEn)}</li>)}</ul>
        <p className="consult-need">{row.need_description}</p>
        <div className="consult-contact">
          <a className="consult-action" href={`tel:${row.contact_phone ?? ''}`} aria-disabled={!row.contact_phone}>{t('اتصال', 'Call')}</a>
          {row.contact_phone && <a className="consult-action" href={`https://wa.me/${whatsappNumber(row.contact_phone)}`} target="_blank" rel="noopener noreferrer">{t('واتساب', 'WhatsApp')}</a>}
          <a className="consult-action" href={`mailto:${row.contact_email}`}>{t('بريد', 'Email')}</a>
        </div>
        <p className="consult-contact-text" dir="ltr">{[row.contact_phone, row.contact_email].filter(Boolean).join(' · ')}</p>
        <details className="consult-update">
          <summary>{t('تحديث الحالة والملاحظات', 'Update status and notes')}</summary>
          <form className="operation-form" onSubmit={(event) => void save(event, row)}>
            <label>{t('الحالة', 'Status')}<select name="status" defaultValue={row.status}>{CONSULTATION_STATUSES.map((s) => <option key={s.code} value={s.code}>{isEn ? s.en : s.ar}</option>)}</select></label>
            <label>{t('ملاحظات داخلية (لا تظهر للجهة)', 'Internal notes (not shown to the organization)')}<textarea name="staff_notes" rows={3} maxLength={2000} defaultValue={row.staff_notes ?? ''} /></label>
            <button className="primary-button" type="submit" disabled={savingId === row.consultation_id}>{savingId === row.consultation_id ? t('جارٍ الحفظ...', 'Saving...') : t('حفظ', 'Save')}</button>
          </form>
        </details>
      </article>})}
      {hasMore && <button type="button" className="quiet-button" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? t('جارٍ التحميل...', 'Loading...') : t('عرض المزيد', 'Show more')}</button>}
      </div>}
  </>
}
