import { useState, type FormEvent } from 'react'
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
  const [areas, setAreas] = useState<string[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<LocalizedText | null>(null)
  const singleFlight = useSingleFlight()

  const toggleArea = (code: string) => setAreas((current) => current.includes(code) ? current.filter((value) => value !== code) : [...current, code])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    if (areas.length === 0) { setError({ ar: 'اختر مجالًا واحدًا على الأقل.', en: 'Choose at least one area.' }); return }
    if (!supabase) { setError({ ar: 'الخدمة غير متاحة الآن. تواصل مع المركز مباشرة.', en: 'The service is unavailable right now. Please contact the center directly.' }); return }
    const form = new FormData(event.currentTarget)
    const text = (name: string) => String(form.get(name) ?? '').trim()
    setSubmitting(true)
    try {
      await singleFlight(async () => {
        const { error: rpcError } = await supabase!.schema('crdc_public').rpc('submit_consultation_request', {
          p_org_name: text('org_name'),
          p_sector: text('sector'),
          p_employee_band: text('employee_band'),
          p_areas: areas,
          p_need_description: text('need_description'),
          p_contact_name: text('contact_name'),
          p_contact_role: text('contact_role') || null,
          p_contact_email: text('contact_email'),
          p_contact_phone: text('contact_phone') || null,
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

  return (
    <section className="public-section consulting" id="consulting" aria-labelledby="consulting-title">
      <div className="public-section-head">
        <h2 id="consulting-title">{t('استشارات للمؤسسات', 'Consulting for organizations')}</h2>
        <p>{t('نساعد الجهات الحكومية والشركات والمؤسسات غير الربحية والتعليمية على تطوير طريقة عملها، بخبرة أكاديمية من أكاديمية السادات للعلوم الإدارية وحلول مبنية على أسس علمية.',
          'We help government bodies, companies, non-profits and educational institutions improve how they work, with academic expertise from Sadat Academy for Management Sciences and evidence-based solutions.')}</p>
      </div>

      <ul className="consulting-areas">
        {CONSULTING_AREAS.map((area) => <li key={area.code}><strong>{isEn ? area.en : area.ar}</strong><p>{isEn ? area.bodyEn : area.bodyAr}</p></li>)}
      </ul>

      <h3 className="consulting-subhead">{t('كيف نعمل معكم', 'How we work with you')}</h3>
      <ol className="request-steps consulting-steps">
        {STEPS.map(([titleAr, titleEn, bodyAr, bodyEn]) => <li key={titleEn}><strong>{t(titleAr, titleEn)}</strong><p>{t(bodyAr, bodyEn)}</p></li>)}
      </ol>

      <div className="form-card consulting-form-card">
        <h3 className="consulting-subhead" id="consulting-form-title">{t('اطلب استشارة لمؤسستك', 'Request a consultation for your organization')}</h3>
        {sent ? (
          <p className="message success" role="status" data-testid="consulting-sent">{t('وصل طلبك. سيتواصل معك فريق المركز على البريد الإلكتروني الذي أدخلته.', 'Your request arrived. The center’s team will contact you at the email you entered.')}</p>
        ) : (
          <form className="form-stack consulting-form" onSubmit={handleSubmit} aria-labelledby="consulting-form-title">
            <label>{t('اسم الجهة', 'Organization name')}<input name="org_name" required minLength={2} maxLength={200} autoComplete="organization" /></label>
            <div className="two-fields">
              <label>{t('نوع الجهة', 'Type of organization')}<select name="sector" required defaultValue=""><option value="" disabled>{t('اختر', 'Choose')}</option>{SECTORS.map((sector) => <option key={sector.code} value={sector.code}>{isEn ? sector.en : sector.ar}</option>)}</select></label>
              <label>{t('عدد العاملين', 'Number of employees')}<select name="employee_band" required defaultValue=""><option value="" disabled>{t('اختر', 'Choose')}</option>{EMPLOYEE_BANDS.map((band) => <option key={band.code} value={band.code}>{isEn ? band.en : band.ar}</option>)}</select></label>
            </div>
            <fieldset className="consulting-area-choices">
              <legend>{t('المجالات المطلوبة', 'Areas you need')}</legend>
              {CONSULTING_AREAS.map((area) => <label key={area.code} className="fee-option"><input type="checkbox" checked={areas.includes(area.code)} onChange={() => toggleArea(area.code)} /><span className="fee-option-copy"><strong>{isEn ? area.en : area.ar}</strong></span></label>)}
            </fieldset>
            <label>{t('صف احتياجكم باختصار', 'Briefly describe what you need')}<textarea name="need_description" required minLength={20} maxLength={2000} rows={4} /></label>
            <div className="two-fields">
              <label>{t('اسم مسؤول التواصل', 'Contact person')}<input name="contact_name" required minLength={2} maxLength={120} autoComplete="name" /></label>
              <label>{t('المسمى الوظيفي (اختياري)', 'Job title (optional)')}<input name="contact_role" maxLength={120} autoComplete="organization-title" /></label>
            </div>
            <div className="two-fields">
              <label>{t('البريد الإلكتروني', 'Email')}<input name="contact_email" type="email" required maxLength={254} autoComplete="email" dir="ltr" /></label>
              <label>{t('الهاتف (اختياري)', 'Phone (optional)')}<input name="contact_phone" type="tel" maxLength={20} pattern="[+0-9\s\-()]{7,20}" autoComplete="tel" dir="ltr" /></label>
            </div>
            {/* Hidden from people; automated form-fillers complete it and their submission is discarded. */}
            <label className="visually-hidden" aria-hidden="true">Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
            <label className="fee-option consulting-consent"><input type="checkbox" name="consent" required /><span className="fee-option-copy"><small>{t('أوافق على أن يتواصل معي المركز بخصوص هذا الطلب، وتُستخدم بياناتي لهذا الغرض فقط.', 'I agree that the center may contact me about this request and use my details for this purpose only.')}</small></span></label>
            {error && <p className="message error" role="alert">{error[lang]}</p>}
            <button className="primary-button" type="submit" disabled={submitting}>{submitting ? t('جارٍ الإرسال...', 'Sending...') : t('إرسال الطلب', 'Send request')}<span aria-hidden="true">{isEn ? '→' : '←'}</span></button>
          </form>
        )}
      </div>
    </section>
  )
}
