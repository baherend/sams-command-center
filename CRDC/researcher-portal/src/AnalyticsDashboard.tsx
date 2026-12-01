import { useEffect, useId, useState } from 'react'
import type { ReactNode } from 'react'
import { supabase } from './supabase'
import { UiError, friendlyErrorText, type LocalizedText } from './errors'
import { useI18n, pickName } from './i18n'

type Days = number | null
type Kpis = {
  total_requests: number; total_items: number; active_items: number; completed_items: number
  avg_turnaround_days: number | null; verified_revenue_egp: number; verified_revenue_usd: number
}
type ServiceRow = { service_code: string; service_name_ar: string; service_name_en?: string | null; item_count: number; revenue_egp: number; revenue_usd: number }
type StatusRow = { status_code: string; status_name_ar: string; status_name_en?: string | null; item_count: number }
type TrendRow = { month: string; request_count: number; revenue_egp: number; revenue_usd: number }
type StageRow = {
  status_code: string; status_name_ar: string; status_name_en?: string | null
  finished_count: number; median_days: number | null; avg_days: number | null
  waiting_count: number; waiting_median_days: number | null
  // Payment order only: the stint split at the receipt submission.
  split_count?: number | null; researcher_median_days?: number | null; treasury_median_days?: number | null
}
// Below this many finished items a median says little, so it is flagged rather than highlighted.
const MIN_STAGE_SAMPLE = 5
const normalizeStages = (raw: unknown): StageRow[] => list<StageRow>(raw).map((r) => ({
  ...r,
  finished_count: n(r.finished_count), waiting_count: n(r.waiting_count),
  median_days: r.median_days == null ? null : n(r.median_days),
  avg_days: r.avg_days == null ? null : n(r.avg_days),
  waiting_median_days: r.waiting_median_days == null ? null : n(r.waiting_median_days),
  split_count: r.split_count == null ? null : n(r.split_count),
  researcher_median_days: r.researcher_median_days == null ? null : n(r.researcher_median_days),
  treasury_median_days: r.treasury_median_days == null ? null : n(r.treasury_median_days),
}))

// Stages where the researcher, not the center, has to act.
const RESEARCHER_STAGES = new Set(['REVISIONS'])

type Segment = { key: string; label: string; days: number; who: 'researcher' | 'center' }

// One bar of typical time per stage: amber while the researcher must act, teal while the center works.
// Each stage uses its own median over the items that passed through it, so the total is indicative
// rather than the median of whole requests; stages with a small sample are left out of the bar.
function StageBar({ rows }: { rows: StageRow[] }) {
  const { lang, isEn } = useI18n()
  const name = (row: StageRow) => pickName({ name_ar: row.status_name_ar, name_en: row.status_name_en }, lang)
  const segments: Segment[] = []
  for (const row of rows) {
    if (row.median_days == null || row.finished_count < MIN_STAGE_SAMPLE || row.median_days <= 0) continue
    if (row.status_code === 'PAYMENT_ORDER' && row.researcher_median_days != null && row.treasury_median_days != null) {
      segments.push({ key: 'PO-researcher', label: isEn ? `${name(row)}: researcher paying` : `${name(row)}: حتى يدفع الباحث`, days: row.researcher_median_days, who: 'researcher' })
      segments.push({ key: 'PO-treasury', label: isEn ? `${name(row)}: treasury review` : `${name(row)}: مراجعة الخزينة`, days: row.treasury_median_days, who: 'center' })
      continue
    }
    segments.push({ key: row.status_code, label: name(row), days: row.median_days, who: RESEARCHER_STAGES.has(row.status_code) ? 'researcher' : 'center' })
  }
  const total = segments.reduce((sum, segment) => sum + segment.days, 0)
  if (segments.length === 0 || total <= 0) return null
  const researcherShare = Math.round(100 * segments.filter((s) => s.who === 'researcher').reduce((sum, s) => sum + s.days, 0) / total)
  const days = (value: number) => `${num.format(value)} ${isEn ? 'd' : 'يوم'}`
  const summary = isEn
    ? `About ${num.format(Math.round(total))} days in total; ${researcherShare}% of it waiting on the researcher.`
    : `حوالي ${num.format(Math.round(total))} يوم إجمالًا، منها ${num.format(researcherShare)}٪ في انتظار الباحث.`
  return <div className="stage-bar-block" data-testid="stage-bar">
    <p className="stage-bar-summary">{summary}</p>
    <div className="stage-bar" role="img" aria-label={summary}>
      {segments.map((segment, index) => <span key={segment.key}
        className={`stage-bar-segment is-${segment.who}${segment.who === 'center' && index % 2 ? ' is-alt' : ''}`}
        style={{ flexGrow: segment.days }} title={`${segment.label}: ${days(segment.days)}`} />)}
    </div>
    <ul className="stage-bar-legend">{segments.map((segment, index) => <li key={segment.key}>
      <span aria-hidden="true" className={`stage-bar-swatch is-${segment.who}${segment.who === 'center' && index % 2 ? ' is-alt' : ''}`} />
      <span>{segment.label}</span><span className="stage-bar-days">{days(segment.days)}</span>
    </li>)}</ul>
    <p className="stage-bar-note">{isEn
      ? 'Amber: waiting on the researcher. Teal: with the center. Each stage shows its own median, so the total is approximate.'
      : 'الأصفر: في انتظار الباحث. الأخضر: لدى المركز. كل مرحلة بوسيطها هي، فالإجمالي تقريبي.'}</p>
  </div>
}

function StageDurations({ rows }: { rows: StageRow[] }) {
  const { lang, isEn } = useI18n()
  const name = (row: StageRow) => pickName({ name_ar: row.status_name_ar, name_en: row.status_name_en }, lang)
  const days = (value: number | null) => value == null ? '—' : `${num.format(value)} ${isEn ? 'd' : 'يوم'}`
  const reliable = rows.filter((row) => row.median_days != null && row.finished_count >= MIN_STAGE_SAMPLE)
  const slowest = reliable.reduce<StageRow | null>((top, row) => (top === null || (row.median_days ?? 0) > (top.median_days ?? 0) ? row : top), null)
  // Payment order mixes the researcher paying and the treasury reviewing; say which part is long.
  const split = (row: StageRow) => row.researcher_median_days == null || row.treasury_median_days == null ? null
    : isEn ? `researcher ${days(row.researcher_median_days)} · treasury ${days(row.treasury_median_days)}`
      : `الباحث ${days(row.researcher_median_days)} · الخزينة ${days(row.treasury_median_days)}`
  const mostWaiting = rows.reduce<StageRow | null>((top, row) => (row.waiting_count > 0 && (top === null || row.waiting_count > top.waiting_count) ? row : top), null)
  return <>
    <p className="card-description">{isEn
      ? 'Median: half of the items left the stage faster than this. Items still in a stage are shown separately with how long they have waited so far, and always include older requests, whatever period is selected.'
      : 'الوسيط: نصف البنود خرجت من المرحلة في مدة أقل من هذا الرقم. البنود التي ما زالت في المرحلة تظهر منفصلة مع مدة انتظارها حتى الآن، وتشمل الطلبات القديمة دائمًا مهما كانت الفترة المختارة.'}</p>
    <StageBar rows={rows} />
    {(slowest || mostWaiting) && <ul className="stage-highlights">
      {slowest && <li>{isEn ? 'Slowest stage: ' : 'أطول مرحلة: '}<strong>{name(slowest)}</strong>{isEn ? ', median ' : '، بوسيط '}<strong>{days(slowest.median_days)}</strong>{split(slowest) && <> ({split(slowest)})</>}</li>}
      {mostWaiting && <li>{isEn ? 'Most items waiting now: ' : 'أكثر مرحلة فيها بنود منتظرة الآن: '}<strong>{name(mostWaiting)}</strong>{isEn ? ` (${num.format(mostWaiting.waiting_count)} items)` : ` (${num.format(mostWaiting.waiting_count)} بند)`}</li>}
    </ul>}
    <div className="analytics-table-wrap">
      <table className="analytics-table stage-table">
        <thead><tr>
          <th scope="col">{isEn ? 'Stage' : 'المرحلة'}</th>
          <th scope="col">{isEn ? 'Items that left it' : 'بنود خرجت منها'}</th>
          <th scope="col">{isEn ? 'Median time' : 'الوسيط'}</th>
          <th scope="col">{isEn ? 'Waiting now' : 'منتظرة الآن'}</th>
          <th scope="col">{isEn ? 'Waited so far (median)' : 'انتظرت حتى الآن (الوسيط)'}</th>
        </tr></thead>
        <tbody>{rows.map((row) => <tr key={row.status_code} className={row === slowest ? 'is-slowest' : undefined}>
          <th scope="row">{name(row)}</th>
          <td dir="ltr">{num.format(row.finished_count)}</td>
          <td>{days(row.median_days)}{row.median_days != null && row.finished_count < MIN_STAGE_SAMPLE && <small className="stage-small-sample">{isEn ? ' (small sample)' : ' (عينة صغيرة)'}</small>}{split(row) && <small className="stage-split">{split(row)}</small>}</td>
          <td dir="ltr">{num.format(row.waiting_count)}</td>
          <td>{days(row.waiting_median_days)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </>
}

type TargetService = { service_id: number; name_ar: string; name_en?: string | null; completed_count: number; on_time_rate: number | null; open_overdue_count: number }
type WorkloadBalance = { role: string; staff_count: number; assigned_count: number; top_share: number | null; counts: number[] }
type TargetSummary = {
  target_days: number; warning_days: number; completed_count: number; on_time_count: number; on_time_rate: number | null
  open_count: number; open_warning_count: number; open_overdue_count: number; open_paused_count: number
  by_service: TargetService[]; workload_balance: WorkloadBalance[]
}
const normalizeTarget = (raw: unknown): TargetSummary | null => {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  return {
    target_days: n(r.target_days), warning_days: n(r.warning_days),
    completed_count: n(r.completed_count), on_time_count: n(r.on_time_count),
    on_time_rate: r.on_time_rate == null ? null : n(r.on_time_rate),
    open_count: n(r.open_count), open_warning_count: n(r.open_warning_count), open_overdue_count: n(r.open_overdue_count),
    open_paused_count: n(r.open_paused_count),
    workload_balance: list<WorkloadBalance>(r.workload_balance).map((w) => ({ ...w, staff_count: n(w.staff_count), assigned_count: n(w.assigned_count), top_share: w.top_share == null ? null : n(w.top_share), counts: Array.isArray(w.counts) ? w.counts.map(n) : [] })),
    by_service: list<TargetService>(r.by_service).map((s) => ({ ...s, completed_count: n(s.completed_count), open_overdue_count: n(s.open_overdue_count), on_time_rate: s.on_time_rate == null ? null : n(s.on_time_rate) })),
  }
}

const ROLE_LABEL: Record<string, { ar: string; en: string }> = {
  reviewer: { ar: 'المراجعون', en: 'Reviewers' },
  statistician: { ar: 'الإحصائيون', en: 'Statisticians' },
  publication_reviewer: { ar: 'مراجعو النشر', en: 'Publication reviewers' },
  language_reviewer: { ar: 'المدققون اللغويون', en: 'Language reviewers' },
  plagiarism_officer: { ar: 'مسؤولو فحص الاقتباس', en: 'Plagiarism officers' },
  digital_transformation_officer: { ar: 'مسؤولو التحول الرقمي', en: 'Digital transformation officers' },
}

// A role is flagged when its busiest member has at least twice the items of its least busy one.
const isUnbalanced = (w: WorkloadBalance) => w.assigned_count >= 10 && w.counts.length >= 2 && w.counts[0] >= 2 * w.counts[w.counts.length - 1]

// Below this many completed items a service's on-time rate is shown but not called out.
const MIN_TARGET_SAMPLE = 10

function TargetPanel({ t }: { t: TargetSummary }) {
  const { lang, isEn } = useI18n()
  const pct = (v: number | null) => v == null ? '—' : `${num.format(Math.round(v))}%`
  const services = t.by_service.filter((s) => s.completed_count > 0 || s.open_overdue_count > 0)
  const ranked = services.filter((s) => s.on_time_rate != null && s.completed_count >= MIN_TARGET_SAMPLE)
  const worst = ranked.reduce<TargetService | null>((low, s) => (low === null || (s.on_time_rate ?? 100) < (low.on_time_rate ?? 100) ? s : low), null)
  return <>
    <p className="card-description">{isEn
      ? `Target ${t.target_days} days, from the center's guide (services take 10 to 30 days). Time waiting on the researcher (payment and revisions) is not counted. Completed items follow the selected period; open items always count.`
      : `الهدف ${num.format(t.target_days)} يومًا، من دليل المركز (مدة الخدمة من ${num.format(10)} إلى ${num.format(30)} يومًا). لا يُحتسب وقت انتظار الباحث (السداد والتعديلات). البنود المكتملة حسب الفترة المختارة، والبنود المفتوحة تُحسب دائمًا.`}</p>
    <div className="target-figures">
      <div className="target-figure is-main"><strong dir="ltr">{pct(t.on_time_rate)}</strong><span>{isEn ? `completed within ${t.target_days} days` : `اكتملت خلال ${num.format(t.target_days)} يومًا`}</span><small>{isEn ? `${num.format(t.on_time_count)} of ${num.format(t.completed_count)} items` : `${num.format(t.on_time_count)} من ${num.format(t.completed_count)} بندًا`}</small></div>
      <div className="target-figure is-warning"><strong dir="ltr">{num.format(t.open_warning_count)}</strong><span>{isEn ? `open items past ${t.warning_days} days` : `بنود مفتوحة تجاوزت ${num.format(t.warning_days)} يومًا`}</span><small>{isEn ? 'Early warning' : 'إنذار مبكر'}</small></div>
      <div className="target-figure is-overdue"><strong dir="ltr">{num.format(t.open_overdue_count)}</strong><span>{isEn ? `open items past ${t.target_days} days` : `بنود مفتوحة تجاوزت ${num.format(t.target_days)} يومًا`}</span><small>{isEn ? 'Late' : 'متأخرة'}</small></div>
    </div>
    {t.open_paused_count > 0 && <p className="card-description">{isEn
      ? `${num.format(t.open_paused_count)} more open item(s) passed ${t.warning_days} days but are waiting on the researcher, so their clock is paused.`
      : `و${num.format(t.open_paused_count)} بند مفتوح آخر تجاوز ${num.format(t.warning_days)} يومًا لكنه بانتظار الباحث، فالعدّاد متوقف.`}</p>}
    {worst && (worst.on_time_rate ?? 100) < 100 && <ul className="stage-highlights">
      <li>{isEn ? 'Least on time: ' : 'أقل خدمة التزامًا بالموعد: '}<strong>{pickName(worst, lang)}</strong>{isEn ? `, ${pct(worst.on_time_rate)} on time` : `، ${pct(worst.on_time_rate)} في الموعد`}</li>
    </ul>}
    <div className="analytics-table-wrap">
      <table className="analytics-table target-table">
        <thead><tr>
          <th scope="col">{isEn ? 'Service' : 'الخدمة'}</th>
          <th scope="col">{isEn ? 'Completed' : 'مكتملة'}</th>
          <th scope="col">{isEn ? 'On time' : 'في الموعد'}</th>
          <th scope="col">{isEn ? 'Late now' : 'متأخرة الآن'}</th>
        </tr></thead>
        <tbody>{services.map((s) => <tr key={s.service_id} className={s === worst ? 'is-slowest' : undefined}>
          <th scope="row">{pickName(s, lang)}</th>
          <td dir="ltr">{num.format(s.completed_count)}</td>
          <td>{pct(s.on_time_rate)}{s.completed_count > 0 && s.completed_count < MIN_TARGET_SAMPLE && <small className="stage-small-sample">{isEn ? ' (small sample)' : ' (عينة صغيرة)'}</small>}</td>
          <td dir="ltr">{num.format(s.open_overdue_count)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {t.workload_balance.length > 0 && <div className="workload-balance">
      <h3>{isEn ? 'How work is shared' : 'توزيع العمل'}</h3>
      <ul className="stage-highlights">{t.workload_balance.map((w) => {
        const role = ROLE_LABEL[w.role]?.[isEn ? 'en' : 'ar'] ?? w.role
        const share = w.top_share == null ? '—' : `${num.format(Math.round(w.top_share))}%`
        return <li key={w.role} className={isUnbalanced(w) ? 'is-unbalanced' : undefined}>
          {isEn
            ? <>{role} ({num.format(w.staff_count)}): the busiest member holds <strong>{share}</strong> of {num.format(w.assigned_count)} assigned items{isUnbalanced(w) ? `, ${(Math.round(w.counts[0] / Math.max(1, w.counts[w.counts.length - 1]) * 10) / 10)}× the least busy` : ''}.</>
            : <>{role} ({num.format(w.staff_count)}): أكثر موظف لديه <strong>{share}</strong> من {num.format(w.assigned_count)} بندًا مُسندًا{isUnbalanced(w) ? `، أي ${num.format(Math.round(w.counts[0] / Math.max(1, w.counts[w.counts.length - 1]) * 10) / 10)} أضعاف أقل موظف` : ''}.</>}
        </li>
      })}</ul>
      <p className="card-description">{isEn ? 'Counts only, without names; items assigned in the selected period.' : 'أعداد فقط بلا أسماء، للبنود المُسندة في الفترة المختارة.'}</p>
    </div>}
  </>
}

type Dashboard = {
  kpis: Kpis; by_service: ServiceRow[]; by_status: StatusRow[]; monthly_trend: TrendRow[]
  applicant_mix: { egyptian_requests: number; foreign_requests: number }
}

const getRanges = (isEn: boolean): { label: string; value: Days }[] => [
  { label: isEn ? 'All' : 'الكل', value: null },
  { label: isEn ? 'Last 30 Days' : 'آخر 30 يوم', value: 30 },
  { label: isEn ? 'Last 90 Days' : 'آخر 90 يوم', value: 90 },
  { label: isEn ? 'Last Year' : 'آخر سنة', value: 365 },
]

let currentLocale = 'ar-EG'
const getLocale = () => currentLocale
const num = { format: (v: number) => new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 2 }).format(v) }
const compact = { format: (v: number) => new Intl.NumberFormat(getLocale(), { notation: 'compact', maximumFractionDigits: 1 }).format(v) }
const n = (value: unknown) => { const x = Number(value); return Number.isFinite(x) ? x : 0 }
const list = <T,>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : [])

function normalize(raw: unknown): Dashboard {
  if (!raw || typeof raw !== 'object') throw new UiError('تعذّرت قراءة بيانات المؤشرات. يُرجى المحاولة بعد قليل.', 'Unable to parse analytics data. Please try again shortly.')
  const d = raw as Record<string, unknown>
  const k = (d.kpis ?? {}) as Record<string, unknown>
  const mix = (d.applicant_mix ?? {}) as Record<string, unknown>
  return {
    kpis: {
      total_requests: n(k.total_requests), total_items: n(k.total_items), active_items: n(k.active_items),
      completed_items: n(k.completed_items), avg_turnaround_days: k.avg_turnaround_days == null ? null : n(k.avg_turnaround_days),
      verified_revenue_egp: n(k.verified_revenue_egp), verified_revenue_usd: n(k.verified_revenue_usd),
    },
    by_service: list<ServiceRow>(d.by_service).map((r) => ({ ...r, item_count: n(r.item_count), revenue_egp: n(r.revenue_egp), revenue_usd: n(r.revenue_usd) })),
    by_status: list<StatusRow>(d.by_status).map((r) => ({ ...r, item_count: n(r.item_count) })),
    monthly_trend: list<TrendRow>(d.monthly_trend).map((r) => ({ ...r, request_count: n(r.request_count), revenue_egp: n(r.revenue_egp), revenue_usd: n(r.revenue_usd) })),
    applicant_mix: { egyptian_requests: n(mix.egyptian_requests), foreign_requests: n(mix.foreign_requests) },
  }
}

const Money = ({ value, currency }: { value: number; currency: 'EGP' | 'USD' }) => <span dir="ltr">{num.format(value)} {currency}</span>

function monthParts(month: string) {
  const [year, mon] = month.split('-').map(Number)
  const date = new Date(Date.UTC(year, (mon || 1) - 1, 1))
  return {
    short: new Intl.DateTimeFormat(getLocale(), { month: 'short', timeZone: 'UTC' }).format(date),
    year: new Intl.DateTimeFormat(getLocale(), { year: 'numeric', timeZone: 'UTC' }).format(date),
    isJanuary: (mon || 1) === 1,
    full: new Intl.DateTimeFormat(getLocale(), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date),
  }
}

type BarItem = { key: string; name: string; value: number; extra?: ReactNode }

function BarList({ rows, label, tone = 'main' }: { rows: BarItem[]; label: string; tone?: 'main' | 'alt' }) {
  const max = Math.max(1, ...rows.map((row) => row.value))
  return (
    <ul className="analytics-bars" aria-label={label}>
      {rows.map((row) => {
        const width = row.value > 0 ? Math.max(1.5, (row.value / max) * 100) : 0
        const text = `${row.name}: ${num.format(row.value)}`
        return (
          <li className="analytics-bar-row" key={row.key}>
            <span className="analytics-bar-name">{row.name}</span>
            <svg className="analytics-bar-svg" viewBox="0 0 100 12" preserveAspectRatio="none" role="img" aria-label={text}>
              <title>{text}</title>
              <rect className="track" x="0" y="0" width="100" height="12" rx="2" />
              <rect className={`fill ${tone === 'alt' ? 'alt' : ''}`} x={100 - width} y="0" width={width} height="12" rx="2" />
            </svg>
            <strong dir="ltr">{num.format(row.value)}</strong>
            {row.extra}
          </li>
        )
      })}
    </ul>
  )
}

function MixChart({ egyptian, foreign }: { egyptian: number; foreign: number }) {
  const total = egyptian + foreign
  const isEn = getLocale() === 'en-US'
  if (!total) return <p className="card-description">{isEn ? 'No requests in the selected period.' : 'لا توجد طلبات في الفترة المختارة.'}</p>
  const ePct = (egyptian / total) * 100
  const label = isEn ? `Egyptian: ${num.format(egyptian)} requests, International: ${num.format(foreign)} requests` : `مصريون ${num.format(egyptian)} طلب، ووافدون ${num.format(foreign)} طلب`
  return (
    <div className="analytics-mix">
      <svg className="analytics-mix-svg" viewBox="0 0 100 14" preserveAspectRatio="none" role="img" aria-label={label}>
        <title>{label}</title>
        <rect className="fill" x={100 - ePct} y="0" width={ePct} height="14" />
        <rect className="fill alt" x="0" y="0" width={100 - ePct} height="14" />
      </svg>
      <ul className="analytics-mix-legend">
        <li><span className="analytics-swatch" />{isEn ? 'Egyptian ' : 'مصريون '} <strong dir="ltr">{num.format(egyptian)} ({num.format(Math.round(ePct))}%)</strong></li>
        <li><span className="analytics-swatch alt" />{isEn ? 'International ' : 'وافدون '} <strong dir="ltr">{num.format(foreign)} ({num.format(Math.round(100 - ePct))}%)</strong></li>
      </ul>
    </div>
  )
}

function TrendChart({ title, rows, pick, kind, format, color }: {
  title: string; rows: TrendRow[]; pick: (row: TrendRow) => number; kind: 'count' | 'money'; format: (v: number) => string; color: string
}) {
  const id = useId()
  const W = 640, H = 214, padL = 62, padR = 10, padT = 14, padB = 42
  const plotW = W - padL - padR, plotH = H - padT - padB
  const step = plotW / Math.max(rows.length, 1)
  const values = rows.map(pick)
  const max = Math.max(0, ...values)
  const top = max > 0 ? (kind === 'count' ? Math.max(2, Math.ceil(max / 2) * 2) : max) : 1
  const x = (i: number) => padL + (i + 0.5) * step
  const y = (v: number) => padT + plotH - (v / top) * plotH
  const bw = step * 0.58
  const parts = rows.map((row) => monthParts(row.month))
  const summary = rows.map((_, i) => `${parts[i].full}: ${format(values[i])}`).join('، ')
  const ticks = [0, top / 2, top]
  return (
    <figure className="analytics-trend">
      <figcaption className="analytics-trend-title">{title}</figcaption>
      <div className="analytics-chart-scroll" dir="ltr">
      <svg className="analytics-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby={`${id}-t ${id}-d`}>
        <title id={`${id}-t`}>{title}</title>
        <desc id={`${id}-d`}>{summary}</desc>
        {ticks.map((tick) => (
          <g key={tick}>
            <line className="grid" x1={padL} x2={W - padR} y1={y(tick)} y2={y(tick)} />
            <text x={padL - 8} y={y(tick) + 4} textAnchor="end" direction="ltr">{kind === 'count' ? num.format(tick) : compact.format(tick)}</text>
          </g>
        ))}
        {kind === 'count'
          ? rows.map((row, i) => (
            <rect key={row.month} className="bar" style={{ fill: color }} x={x(i) - bw / 2} y={y(values[i])} width={bw} height={padT + plotH - y(values[i])} rx="2">
              <title>{`${parts[i].full}: ${format(values[i])}`}</title>
            </rect>
          ))
          : (
            <>
              <polyline className="line" style={{ stroke: color }} points={rows.map((_, i) => `${x(i)},${y(values[i])}`).join(' ')} />
              {rows.map((row, i) => (
                <circle key={row.month} className="dot" style={{ fill: color }} cx={x(i)} cy={y(values[i])} r="3.5">
                  <title>{`${parts[i].full}: ${format(values[i])}`}</title>
                </circle>
              ))}
            </>
          )}
        {rows.map((row, i) => (
          <text key={row.month} x={x(i)} y={H - 22} textAnchor="middle">
            {parts[i].short}
            {(i === 0 || parts[i].isJanuary) && <tspan x={x(i)} dy="14">{parts[i].year}</tspan>}
          </text>
        ))}
      </svg>
      </div>
    </figure>
  )
}

export default function AnalyticsDashboard() {
  const { lang, isEn } = useI18n()
  currentLocale = isEn ? 'en-US' : 'ar-EG'
  const [days, setDays] = useState<Days>(null)
  const [data, setData] = useState<Dashboard | null>(null)
  const [stages, setStages] = useState<StageRow[] | null>(null)
  const [target, setTarget] = useState<TargetSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<LocalizedText | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError(null)
    void (async () => {
      try {
        if (!supabase) throw new UiError('الخدمة غير متاحة حاليًا. يُرجى المحاولة بعد قليل.', 'Service is currently unavailable. Please try again shortly.')
        const [dashboard, stageResult, targetResult] = await Promise.all([
          supabase.schema('crdc').rpc('get_analytics_dashboard', { p_days: days }),
          supabase.schema('crdc').rpc('get_stage_durations', { p_days: days }),
          supabase.schema('crdc').rpc('get_service_target_summary', { p_days: days }),
        ])
        if (dashboard.error) throw dashboard.error
        const parsed = normalize(dashboard.data)
        if (alive) {
          setData(parsed)
          // Stage times are an extra panel: if they fail, the rest of the dashboard still shows.
          setStages(stageResult.error ? null : normalizeStages(stageResult.data))
          setTarget(targetResult.error ? null : normalizeTarget(targetResult.data))
        }
      } catch (loadError) {
        if (alive) { setData(null); setError(friendlyErrorText(loadError)) }
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => { alive = false }
  }, [days, reload])

  const k = data?.kpis
  const cards: { label: string; value: ReactNode; note: string }[] = k ? [
    { label: isEn ? 'Total Requests' : 'إجمالي الطلبات', value: <span dir="ltr">{num.format(k.total_requests)}</span>, note: isEn ? 'Within selected period' : 'ضمن الفترة المختارة' },
    { label: isEn ? 'Total Service Items' : 'إجمالي البنود', value: <span dir="ltr">{num.format(k.total_items)}</span>, note: isEn ? 'Services inside requests' : 'خدمات داخل الطلبات' },
    { label: isEn ? 'Active Items' : 'البنود النشطة', value: <span dir="ltr">{num.format(k.active_items)}</span>, note: isEn ? 'Not completed yet' : 'لم تكتمل بعد' },
    { label: isEn ? 'Completed Items' : 'البنود المكتملة', value: <span dir="ltr">{num.format(k.completed_items)}</span>, note: isEn ? 'Completed or delivered' : 'مكتملة أو تم تسليمها' },
    { label: isEn ? 'Avg. Turnaround' : 'متوسط مدة الإنجاز', value: k.avg_turnaround_days == null ? <span>—</span> : <><span dir="ltr">{num.format(k.avg_turnaround_days)}</span><span className="analytics-kpi-unit">{isEn ? 'days' : 'يوم'}</span></>, note: isEn ? 'From submission to completion' : 'من التقديم حتى الاكتمال' },
    { label: isEn ? 'Verified Revenue (EGP)' : 'الإيراد الموثّق (جنيه)', value: <Money value={k.verified_revenue_egp} currency="EGP" />, note: isEn ? 'Receipts verified by treasury' : 'إيصالات اعتمدتها الخزينة' },
    { label: isEn ? 'Verified Revenue (USD)' : 'الإيراد الموثّق (دولار)', value: <Money value={k.verified_revenue_usd} currency="USD" />, note: isEn ? 'Receipts verified by treasury' : 'إيصالات اعتمدتها الخزينة' },
  ] : []

  return (
    <>
      <div className="portal-heading"><span className="eyebrow">{isEn ? 'Staff Dashboard' : 'لوحة الموظفين'}</span><h1>{isEn ? 'Analytics & KPIs' : 'الإحصائيات والمؤشرات'}</h1><p>{isEn ? 'Aggregated figures for requests and revenue, without exposing researcher personal details.' : 'أرقام مجمّعة عن الطلبات والإيرادات، دون عرض بيانات الباحثين أو تفاصيل طلباتهم.'}</p></div>
      <div className="analytics-toolbar">
        <div className="analytics-range" role="group" aria-label={isEn ? 'Time Period' : 'الفترة الزمنية'}>
          {getRanges(isEn).map((range) => (
            <button key={range.label} type="button" aria-pressed={days === range.value} onClick={() => setDays(range.value)}>{range.label}</button>
          ))}
        </div>
        {loading && data && <span className="analytics-updating" role="status"><span className="spinner" /> {isEn ? 'Updating figures...' : 'جارٍ تحديث الأرقام...'}</span>}
      </div>

      {error ? (
        <div className="portal-card analytics-error"><p className="message error" role="alert">{error[lang]}</p><button type="button" className="quiet-button" onClick={() => setReload((v) => v + 1)}>{isEn ? 'Retry' : 'إعادة المحاولة'}</button></div>
      ) : !data ? (
        <div className="portal-card loading"><span className="spinner" /> {isEn ? 'Loading KPIs...' : 'جارٍ تحميل المؤشرات...'}</div>
      ) : (
        <div className={loading ? 'analytics-body is-loading' : 'analytics-body'} aria-busy={loading}>
          <div className="analytics-kpis">
            {cards.map((card) => (
              <article className="portal-card staff-stat-card" key={card.label}><span>{card.label}</span><strong>{card.value}</strong><small>{card.note}</small></article>
            ))}
          </div>

          <div className="analytics-grid">
            {target && <section className="portal-card wide" aria-labelledby="an-target" data-testid="service-target">
              <div className="staff-section-heading"><div><span className="eyebrow">{isEn ? 'Service time' : 'مدة الخدمة'}</span><h2 id="an-target">{isEn ? 'Meeting the 30-Day Target' : 'الالتزام بهدف الـ 30 يومًا'}</h2></div></div>
              <TargetPanel t={target} />
            </section>}

            <section className="portal-card wide" aria-labelledby="an-service">
              <div className="staff-section-heading"><div><span className="eyebrow">{isEn ? 'By Service' : 'حسب الخدمة'}</span><h2 id="an-service">{isEn ? 'Items & Verified Revenue per Service' : 'البنود والإيراد الموثّق لكل خدمة'}</h2></div></div>
              <BarList
                label={isEn ? 'Items count per service' : 'عدد البنود لكل خدمة'}
                rows={data.by_service.map((s) => ({
                  key: s.service_code, name: pickName({ name_ar: s.service_name_ar, name_en: s.service_name_en }, lang), value: s.item_count,
                  extra: <small className="analytics-bar-extra">{isEn ? 'Verified revenue: ' : 'إيراد موثّق: '}<Money value={s.revenue_egp} currency="EGP" /> · <Money value={s.revenue_usd} currency="USD" /></small>,
                }))}
              />
            </section>

            <section className="portal-card" aria-labelledby="an-status">
              <div className="staff-section-heading"><div><span className="eyebrow">{isEn ? 'Workflow Stages' : 'مراحل العمل'}</span><h2 id="an-status">{isEn ? 'Items by Status' : 'البنود حسب الحالة'}</h2></div></div>
              <BarList label={isEn ? 'Items count per status' : 'عدد البنود لكل حالة'} rows={data.by_status.map((s) => ({ key: s.status_code, name: pickName({ name_ar: s.status_name_ar, name_en: s.status_name_en }, lang), value: s.item_count }))} />
            </section>

            {stages && <section className="portal-card wide" aria-labelledby="an-stages" data-testid="stage-durations">
              <div className="staff-section-heading"><div><span className="eyebrow">{isEn ? 'Where requests wait' : 'أين تنتظر الطلبات'}</span><h2 id="an-stages">{isEn ? 'Time Spent in Each Stage' : 'المدة في كل مرحلة'}</h2></div></div>
              <StageDurations rows={stages} />
            </section>}

            <section className="portal-card" aria-labelledby="an-mix">
              <div className="staff-section-heading"><div><span className="eyebrow">{isEn ? 'Applicant Category' : 'فئة الباحث'}</span><h2 id="an-mix">{isEn ? 'Egyptian vs. International' : 'مصريون ووافدون'}</h2></div></div>
              <MixChart egyptian={data.applicant_mix.egyptian_requests} foreign={data.applicant_mix.foreign_requests} />
            </section>

            <section className="portal-card wide" aria-labelledby="an-trend">
              <div className="staff-section-heading"><div><span className="eyebrow">{isEn ? 'Last 12 Months' : 'آخر 12 شهرًا'}</span><h2 id="an-trend">{isEn ? 'Monthly Trend' : 'الاتجاه الشهري'}</h2></div></div>
              <p className="card-description">{isEn ? 'Range is fixed to the last 12 months regardless of the selected filter. Months are ordered chronologically from oldest (left) to newest (right).' : 'المدى ثابت على آخر 12 شهرًا بغض النظر عن الفترة المختارة. الأشهر مرتبة زمنيًا من الأقدم (يسار) إلى الأحدث (يمين).'}</p>
              <div className="analytics-trend-stack">
                <TrendChart title={isEn ? 'Monthly Requests' : 'عدد الطلبات شهريًا'} rows={data.monthly_trend} pick={(r) => r.request_count} kind="count" format={(v) => num.format(v)} color="var(--green, #063454)" />
                <TrendChart title={isEn ? 'Monthly Verified Revenue (EGP)' : 'الإيراد الموثّق شهريًا (جنيه)'} rows={data.monthly_trend} pick={(r) => r.revenue_egp} kind="money" format={(v) => `${num.format(v)} EGP`} color="#00a3a9" />
                <TrendChart title={isEn ? 'Monthly Verified Revenue (USD)' : 'الإيراد الموثّق شهريًا (دولار)'} rows={data.monthly_trend} pick={(r) => r.revenue_usd} kind="money" format={(v) => `${num.format(v)} USD`} color="#4f7f9a" />
              </div>
              <details className="analytics-details">
                <summary>{isEn ? 'View figures in table' : 'عرض الأرقام في جدول'}</summary>
                <div className="analytics-table-wrap">
                  <table className="analytics-table">
                    <thead><tr><th scope="col">{isEn ? 'Month' : 'الشهر'}</th><th scope="col">{isEn ? 'Requests' : 'الطلبات'}</th><th scope="col">{isEn ? 'Revenue (EGP)' : 'إيراد (جنيه)'}</th><th scope="col">{isEn ? 'Revenue (USD)' : 'إيراد (دولار)'}</th></tr></thead>
                    <tbody>
                      {data.monthly_trend.map((r) => (
                        <tr key={r.month}><th scope="row">{monthParts(r.month).full}</th><td dir="ltr">{num.format(r.request_count)}</td><td><Money value={r.revenue_egp} currency="EGP" /></td><td><Money value={r.revenue_usd} currency="USD" /></td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </section>
          </div>
        </div>
      )}
    </>
  )
}

