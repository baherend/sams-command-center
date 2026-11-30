import { useEffect, useRef, useState, type FormEvent } from 'react'
import { supabase } from './supabase'
import { friendlyErrorText, useSingleFlight, type LocalizedText } from './errors'
import { useI18n } from './i18n'

// Consulting for organizations (government, companies, non-profits, universities).
// The areas follow the center's consulting plan; the wording is a draft for the center to approve.
// Submissions go to crdc_public.submit_consultation_request(); only admins can read them.

export const CONSULTING_AREAS = [
  { code: 'organizational', ar: 'التنظيم والإجراءات', en: 'Organization & processes',
    bodyAr: 'هياكل تنظيمية وأدوار واضحة، وسياسات وإجراءات عمل موثّقة، وتحسين سير العمل.',
    bodyEn: 'Clear structures and roles, documented policies and procedures, and smoother workflows.' },
  { code: 'hr', ar: 'الموارد البشرية', en: 'Human resources',
    bodyAr: 'أنظمة التوظيف والتقييم والحوافز، وتطوير القيادات وإدارة المواهب.',
    bodyEn: 'Recruitment, appraisal and incentive systems, leadership development and talent management.' },
  { code: 'finance', ar: 'الإدارة المالية', en: 'Financial management',
    bodyAr: 'أنظمة المحاسبة والموازنات والرقابة المالية، وإدارة المخاطر والرقابة الداخلية.',
    bodyEn: 'Accounting, budgeting and financial control systems, risk management and internal control.' },
  { code: 'digital', ar: 'التحول الرقمي', en: 'Digital transformation',
    bodyAr: 'تقييم الاحتياج التقني، وخطة للتحول الرقمي، واختيار الأنظمة المناسبة وإدارة التغيير.',
    bodyEn: 'Technology needs assessment, a digital transformation plan, system selection and change management.' },
  { code: 'quality', ar: 'الجودة والتميز المؤسسي', en: 'Quality & institutional excellence',
    bodyAr: 'تطبيق أنظمة الجودة مثل ISO 9001، والتحضير للاعتمادات، وقياس الأداء والتحسين المستمر.',
    bodyEn: 'Quality systems such as ISO 9001, accreditation readiness, performance measurement and continuous improvement.' },
] as const

// Offered when an organization cannot name the area yet; stored as 'unsure' and never combined with others.
export const UNSURE_AREA = { code: 'unsure', ar: 'غير متأكدين بعد', en: 'Not sure yet' } as const

export const SECTORS = [
  { code: 'government', ar: 'جهة حكومية', en: 'Government body' },
  { code: 'private', ar: 'شركة أو مؤسسة خاصة', en: 'Private company' },
  { code: 'nonprofit', ar: 'جمعية أو مؤسسة غير ربحية', en: 'Non-profit' },
  { code: 'education', ar: 'جامعة أو مؤسسة تعليمية', en: 'University or education' },
  { code: 'other', ar: 'أخرى', en: 'Other' },
] as const

export const EMPLOYEE_BANDS = [
  { code: 'lt50', ar: 'أقل من ٥٠', en: 'Under 50' },
  { code: '50_249', ar: 'من ٥٠ إلى ٢٤٩', en: '50–249' },
  { code: '250_999', ar: 'من ٢٥٠ إلى ٩٩٩', en: '250–999' },
  { code: '1000_plus', ar: '١٠٠٠ فأكثر', en: '1,000 or more' },
] as const

const STEPS = [
  ['نتعرّف على احتياجكم', 'We learn what you need', 'يتواصل معكم فريق المركز لفهم التحدي وأهدافكم.', 'The center’s team contacts you to understand the challenge and your goals.'],
  ['نحلّل الوضع الحالي', 'We assess where you are', 'نراجع الهياكل والأنظمة والبيانات ذات الصلة.', 'We review the relevant structures, systems and data.'],
  ['نقدّم عرضًا مخصصًا', 'We send a tailored proposal', 'نطاق العمل والمدة والتكلفة، مكتوبة بوضوح.', 'Scope, timeline and cost, set out clearly.'],
  ['ننفّذ ونتابع', 'We deliver and follow up', 'تقارير وتوصيات قابلة للتطبيق، ومتابعة تنفيذها.', 'Actionable reports and recommendations, and follow-up on implementation.'],
] as const

export default function ConsultingSection() {
  const { t, lang, isEn } = useI18n()
  const [step, setStep] = useState<1 | 2>(1)
  const [areas, setAreas] = useState<string[]>([])
  const [need, setNeed] = useState('')
  const [showOptional, setShowOptional] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<LocalizedText | null>(null)
  const singleFlight = useSingleFlight()
  const stepHeading = useRef<HTMLHeadingElement>(null)
  const formCard = useRef<HTMLDivElement>(null)
  const shownStage = useRef(`${step}-${sent}`)

  // Move focus to the new step's heading so keyboard and screen-reader users know the step changed.
  // Compares with the stage already shown, so the first render (and React's development double
  // effect run) never moves focus or scrolls the page.
  useEffect(() => {
    const stage = `${step}-${sent}`
    if (shownStage.current === stage) return
    shownStage.current = stage
    stepHeading.current?.focus()
  }, [step, sent])

  const number = (value: number) => new Intl.NumberFormat(isEn ? 'en-US' : 'ar-EG').format(value)
  const toggleArea = (code: string) => {
    setError(null)
    setAreas((current) => {
      if (code === UNSURE_AREA.code) return current.includes(code) ? [] : [code]
      const withoutUnsure = current.filter((value) => value !== UNSURE_AREA.code)
      return withoutUnsure.includes(code) ? withoutUnsure.filter((value) => value !== code) : [...withoutUnsure, code]
    })
  }

  function next() {
    if (areas.length === 0) { setError({ ar: 'اختر مجالًا واحدًا على الأقل، أو «غير متأكدين بعد».', en: 'Choose at least one area, or “Not sure yet”.' }); return }
    if (need.trim().length < 20) { setError({ ar: 'صِف التحدي في ٢٠ حرفًا على الأقل.', en: 'Describe the challenge in at least 20 characters.' }); return }
    setError(null)
    setStep(2)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    if (!supabase) { setError({ ar: 'الخدمة غير متاحة الآن. تواصل مع المركز مباشرة.', en: 'The service is unavailable right now. Please contact the center directly.' }); return }
    const form = new FormData(event.currentTarget)
    const text = (name: string) => String(form.get(name) ?? '').trim()
    setSubmitting(true)
    try {
      await singleFlight(async () => {
        const { error: rpcError } = await supabase!.schema('crdc_public').rpc('submit_consultation_request', {
          p_org_name: text('org_name'),
          p_sector: text('sector') || null,
          p_employee_band: text('employee_band') || null,
          p_areas: areas,
          p_need_description: need.trim(),
          p_contact_name: text('contact_name'),
          p_contact_role: null,
          p_contact_email: text('contact_email'),
          p_contact_phone: text('contact_phone'),
          p_consent: form.get('consent') === 'on',
          p_website: text('website') || null,
        })
        if (rpcError) throw rpcError
      })
      setSent(true)
    } catch (submitError) {
      setError(friendlyErrorText(submitError))
    } finally {
      setSubmitting(false)
    }
  }

  const progress = (current: 1 | 2) => <>
    <span className="consult-step-count">{isEn ? `${current} of 2` : `${number(current)} من ${number(2)}`}</span>
    <span className="consult-step-bar" aria-hidden="true"><span className="is-done" />{current === 2 ? <span className="is-done" /> : <span />}</span>
  </>

  return (
    <section className="public-section consulting" id="consulting" aria-labelledby="consulting-title">
      <div className="public-section-head">
        <h2 id="consulting-title">{t('استشارات للمؤسسات', 'Consulting for organizations')}</h2>
        <p>{t('نساعد الجهات الحكومية والشركات والمؤسسات غير الربحية والتعليمية على تطوير طريقة عملها، بخبرة أكاديمية من أكاديمية السادات للعلوم الإدارية وحلول مبنية على أسس علمية.',
          'We help government bodies, companies, non-profits and educational institutions improve how they work, with academic expertise from Sadat Academy for Management Sciences and evidence-based solutions.')}</p>
        <button type="button" className="primary-button consult-jump" onClick={() => { formCard.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); window.setTimeout(() => stepHeading.current?.focus({ preventScroll: true }), 400) }}>{t('اطلب استشارة', 'Request a consultation')}</button>
      </div>

      <ul className="consulting-areas">
        {CONSULTING_AREAS.map((area) => <li key={area.code}><strong>{isEn ? area.en : area.ar}</strong><p>{isEn ? area.bodyEn : area.bodyAr}</p></li>)}
      </ul>

      <h3 className="consulting-subhead">{t('كيف نعمل معكم', 'How we work with you')}</h3>
      <ol className="request-steps consulting-steps">
        {STEPS.map(([titleAr, titleEn, bodyAr, bodyEn]) => <li key={titleEn}><strong>{t(titleAr, titleEn)}</strong><p>{t(bodyAr, bodyEn)}</p></li>)}
      </ol>

      <div className="form-card consulting-form-card" ref={formCard}>
        {sent ? (
          <div className="consult-done">
            <h3 className="consulting-subhead" tabIndex={-1} ref={stepHeading}>{t('وصل طلبكم', 'Your request arrived')}</h3>
            <p className="message success" role="status" data-testid="consulting-sent">{t('سيتواصل معكم فريق المركز قريبًا عبر الهاتف أو البريد الإلكتروني الذي أدخلتموه.', 'The center’s team will contact you soon by the phone or email you entered.')}</p>
          </div>
        ) : step === 1 ? (
          <div className="consult-step" data-testid="consult-step-1">
            <div className="consult-step-head"><h3 className="consulting-subhead" tabIndex={-1} ref={stepHeading}>{t('ما الذي تحتاجونه؟', 'What do you need?')}</h3>{progress(1)}</div>
            <div className="consult-tiles" role="group" aria-label={t('المجالات المطلوبة', 'Areas you need')}>
              {[...CONSULTING_AREAS, UNSURE_AREA].map((area) => <button key={area.code} type="button" aria-pressed={areas.includes(area.code)}
                className={`consult-tile${area.code === UNSURE_AREA.code ? ' is-unsure' : ''}`} onClick={() => toggleArea(area.code)}>
                {areas.includes(area.code) && <span aria-hidden="true">✓ </span>}{isEn ? area.en : area.ar}</button>)}
            </div>
            <label className="consult-need-field">{t('صِف التحدي باختصار', 'Briefly describe the challenge')}
              <textarea value={need} onChange={(event) => { setNeed(event.target.value); setError(null) }} rows={3} maxLength={2000}
                placeholder={t('مثال: نحتاج إلى ميكنة إجراءات شؤون العاملين وربطها بالأرشيف.', 'Example: we need to digitize HR procedures and link them to our archive.')} /></label>
            {error && <p className="message error" role="alert">{error[lang]}</p>}
            <button className="primary-button" type="button" onClick={next}>{t('التالي', 'Next')}</button>
          </div>
        ) : (
          <form className="form-stack consulting-form consult-step" onSubmit={handleSubmit} data-testid="consult-step-2">
            <div className="consult-step-head"><h3 className="consulting-subhead" tabIndex={-1} ref={stepHeading}>{t('كيف نتواصل معكم؟', 'How can we reach you?')}</h3>{progress(2)}</div>
            <label>{t('اسم الجهة', 'Organization name')}<input name="org_name" required minLength={2} maxLength={200} autoComplete="organization" /></label>
            <label>{t('اسم مسؤول التواصل', 'Contact person')}<input name="contact_name" required minLength={2} maxLength={120} autoComplete="name" /></label>
            <div className="two-fields">
              <label>{t('رقم الهاتف المحمول', 'Mobile number')}<input name="contact_phone" type="tel" required maxLength={20} pattern="[+0-9\s\-()]{7,20}" autoComplete="tel" dir="ltr" /></label>
              <label>{t('البريد الإلكتروني', 'Email')}<input name="contact_email" type="email" required maxLength={254} autoComplete="email" dir="ltr" /></label>
            </div>
            {showOptional ? (
              <div className="two-fields">
                <label>{t('نوع الجهة (اختياري)', 'Type (optional)')}<select name="sector" defaultValue=""><option value="">{t('— اختر —', '— Choose —')}</option>{SECTORS.map((sector) => <option key={sector.code} value={sector.code}>{isEn ? sector.en : sector.ar}</option>)}</select></label>
                <label>{t('عدد العاملين (اختياري)', 'Employees (optional)')}<select name="employee_band" defaultValue=""><option value="">{t('— اختر —', '— Choose —')}</option>{EMPLOYEE_BANDS.map((band) => <option key={band.code} value={band.code}>{isEn ? band.en : band.ar}</option>)}</select></label>
              </div>
            ) : (
              <button type="button" className="consult-add-optional" onClick={() => setShowOptional(true)}>+ {t('أضف نوع الجهة وعدد العاملين (اختياري)', 'Add organization type and size (optional)')}</button>
            )}
            {/* Hidden from people; automated form-fillers complete it and their submission is discarded. */}
            <label className="visually-hidden" aria-hidden="true">Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
            <label className="fee-option consulting-consent"><input type="checkbox" name="consent" required /><span className="fee-option-copy"><small>{t('أوافق على أن يتواصل معي المركز بخصوص هذا الطلب، وتُستخدم بياناتي لهذا الغرض فقط.', 'I agree that the center may contact me about this request and use my details for this purpose only.')}</small></span></label>
            {error && <p className="message error" role="alert">{error[lang]}</p>}
            <div className="consult-actions">
              <button className="quiet-button" type="button" onClick={() => { setError(null); setStep(1) }}>{t('رجوع', 'Back')}</button>
              <button className="primary-button" type="submit" disabled={submitting}>{submitting ? t('جارٍ الإرسال...', 'Sending...') : t('إرسال الطلب', 'Send request')}</button>
            </div>
          </form>
        )}
      </div>
    </section>
  )
}
