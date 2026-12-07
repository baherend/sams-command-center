// Status-change emails for researchers. Pure TypeScript (no Deno or Node APIs) so the same file is
// used by the Edge Function and by tests. Bilingual: Arabic first, then English.
// Privacy: no national ID, passport, amounts, work title or staff notes. The email says what changed
// and links to the portal; the details are read there after signing in.

export type StatusEvent = 'PAYMENT_ORDER' | 'REVISIONS' | 'COMPLETED' | 'DELIVERED' | 'PUB_ACCEPTED' | 'PUB_REJECTED' | 'RECEIPT_REJECTED'

export type EmailInput = {
  event: StatusEvent
  requestId: number
  serviceAr: string
  serviceEn: string | null
  portalUrl: string
  centerEmail: string
  sample?: boolean // adds a visible "sample, not a real notice" banner
  // PNG logo URLs (hosted with the portal under /brand/email/). Omitted => text-only header.
  // Many clients block images until the reader allows them, so the header must read well without them.
  logos?: { center: string; academy: string }
}

type Copy = { subject: string; heading: string; body: string; action: string }

const COPY: Record<StatusEvent, { ar: Copy; en: Copy }> = {
  PAYMENT_ORDER: {
    ar: { subject: 'صدر أمر دفع لطلبك', heading: 'صدر أمر دفع لطلبك',
      body: 'أصدر المركز أمر دفع لهذه الخدمة. يُرجى سداد الرسوم عبر قناة السداد المحددة في البوابة، ثم رفع صورة الإيصال من صفحة الطلب. يبدأ تنفيذ الخدمة بعد التحقق من الإيصال، لذا يُفضَّل رفعه في أقرب وقت.',
      action: 'عرض أمر الدفع' },
    en: { subject: 'A payment order was issued for your request', heading: 'A payment order was issued',
      body: 'The center issued a payment order for this service. Please pay through the channel shown in the portal, then upload the receipt from the request page. Work on the service starts once the receipt is verified, so please upload it soon.',
      action: 'View payment order' },
  },
  REVISIONS: {
    ar: { subject: 'طلبك يحتاج إلى تعديلات', heading: 'طلبك يحتاج إلى تعديلات',
      body: 'طلب المراجع تعديلات على عملك. يُرجى قراءة الملاحظات في صفحة الطلب وإرسال النسخة المعدّلة حتى يستكمل المراجع عمله.',
      action: 'قراءة الملاحظات' },
    en: { subject: 'Your request needs revisions', heading: 'Your request needs revisions',
      body: 'The reviewer asked for revisions to your work. Please read the notes on the request page and send the revised version so the review can continue.',
      action: 'Read the notes' },
  },
  COMPLETED: {
    ar: { subject: 'اكتمل تنفيذ الخدمة', heading: 'اكتمل تنفيذ الخدمة',
      body: 'اكتمل العمل على هذه الخدمة، وسيُبلغك المركز عند تسليم مخرجاتها.',
      action: 'متابعة الطلب' },
    en: { subject: 'The service is complete', heading: 'The service is complete',
      body: 'Work on this service is complete. The center will let you know when its outputs are delivered.',
      action: 'Track the request' },
  },
  PUB_ACCEPTED: {
    ar: { subject: 'قُبل بحثك للنشر', heading: 'تهانينا، قُبل بحثك للنشر',
      body: 'أصدرت هيئة التحرير قرارها بقبول بحثك للنشر. يمكنك الاطلاع على بيانات المجلة والعدد وتاريخ القبول في صفحة الطلب.',
      action: 'عرض تفاصيل القرار' },
    en: { subject: 'Your paper was accepted for publication', heading: 'Congratulations, your paper was accepted',
      body: 'The editorial board has accepted your paper for publication. The journal, issue and acceptance date are on the request page.',
      action: 'View the decision' },
  },
  PUB_REJECTED: {
    ar: { subject: 'صدر قرار هيئة التحرير بشأن بحثك', heading: 'صدر قرار هيئة التحرير بشأن بحثك',
      body: 'قررت هيئة التحرير عدم قبول البحث للنشر في المجلة. يمكنك الاطلاع على تفاصيل القرار في صفحة الطلب، وللاستفسار تواصل مع المركز.',
      action: 'عرض تفاصيل القرار' },
    en: { subject: 'The editorial decision on your paper', heading: 'The editorial decision on your paper',
      body: 'The editorial board decided not to accept the paper for publication in the journal. The details are on the request page; contact the center with any questions.',
      action: 'View the decision' },
  },
  RECEIPT_REJECTED: {
    ar: { subject: 'لم يُقبل إيصال السداد', heading: 'لم يُقبل إيصال السداد',
      body: 'راجعت الخزينة إيصال السداد ولم تقبله. يُرجى قراءة سبب الرفض في صفحة الطلب ثم رفع إيصال صحيح، إذ لا يبدأ تنفيذ الخدمة قبل التحقق من الإيصال.',
      action: 'رفع إيصال جديد' },
    en: { subject: 'Your payment receipt was not accepted', heading: 'Your payment receipt was not accepted',
      body: 'The treasury reviewed your payment receipt and did not accept it. Please read the reason on the request page and upload a valid receipt; work on the service starts only after the receipt is verified.',
      action: 'Upload a new receipt' },
  },
  DELIVERED: {
    ar: { subject: 'تم تسليم الخدمة', heading: 'تم تسليم الخدمة',
      body: 'سلّم المركز مخرجات هذه الخدمة. يمكنك مراجعة تفاصيل الطلب وسجل الحالة في البوابة.',
      action: 'عرض الطلب' },
    en: { subject: 'The service was delivered', heading: 'The service was delivered',
      body: 'The center delivered the outputs of this service. You can review the request and its status history in the portal.',
      action: 'View the request' },
  },
}

export const isStatusEvent = (value: unknown): value is StatusEvent =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(COPY, value)

const esc = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

const NAVY = '#063454'
const TEAL = '#00A3A9'

function block(lang: 'ar' | 'en', copy: Copy, service: string, requestId: number, url: string): string {
  const rtl = lang === 'ar'
  const dir = rtl ? 'rtl' : 'ltr'
  const align = rtl ? 'right' : 'left'
  const font = rtl ? "'Noto Naskh Arabic',Tahoma,Arial,sans-serif" : "Georgia,'Times New Roman',serif"
  const label = rtl ? ['الخدمة', 'رقم الطلب'] : ['Service', 'Request']
  return `
  <tr><td dir="${dir}" style="padding:28px 32px 8px;text-align:${align};font-family:${font};color:#1d2b36">
    <h1 style="margin:0 0 12px;font-size:22px;line-height:1.5;color:${NAVY};font-weight:700">${esc(copy.heading)}</h1>
    <p style="margin:0 0 18px;font-size:15px;line-height:1.9">${esc(copy.body)}</p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 22px;font-size:14px;line-height:1.8" dir="${dir}">
      <tr><td style="color:#5b6770;padding-${rtl ? 'left' : 'right'}:16px">${label[0]}</td><td style="font-weight:700">${esc(service)}</td></tr>
      <tr><td style="color:#5b6770;padding-${rtl ? 'left' : 'right'}:16px">${label[1]}</td><td style="font-weight:700" dir="ltr">#${requestId}</td></tr>
    </table>
    <table role="presentation" cellpadding="0" cellspacing="0" dir="${dir}"><tr>
      <td bgcolor="${TEAL}" style="background-color:${TEAL};border-radius:10px">
        <a href="${esc(url)}" style="display:block;padding:12px 24px;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;border:1px solid ${TEAL};border-radius:10px">${esc(copy.action)}</a>
      </td></tr></table>
  </td></tr>`
}

export function renderStatusEmail(input: EmailInput): { subject: string; html: string; text: string } {
  const copy = COPY[input.event]
  const serviceEn = input.serviceEn ?? input.serviceAr
  const subject = `${copy.ar.subject} | ${copy.en.subject} (#${input.requestId})`
  const banner = input.sample
    ? `<tr><td bgcolor="#fff4d6" style="background-color:#fff4d6;color:#6b4e00;padding:10px 32px;font-family:Tahoma,Arial,sans-serif;font-size:13px;text-align:center">
        <div dir="rtl">نسخة تجريبية للعرض، وليست إشعارًا حقيقيًا</div><div dir="ltr">Sample for review, not a real notice</div></td></tr>`
    : ''
  // The white tile is part of the PNG, so dark modes that recolour backgrounds leave it alone.
  const img = (src: string, alt: string) =>
    `<img src="${esc(src)}" width="48" height="48" alt="${esc(alt)}" style="display:block;width:48px;height:48px;border:0">`
  const logos = input.logos
    ? `<table role="presentation" cellpadding="0" cellspacing="0" dir="rtl" style="margin:0 0 12px"><tr>
        <td style="padding-left:10px">${img(input.logos.center, 'شعار المركز')}</td>
        <td>${img(input.logos.academy, 'شعار أكاديمية السادات')}</td>
      </tr></table>`
    : ''
  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background-color:#eef2f5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f5;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #dde4ea">
  ${banner}
  <tr><td dir="rtl" bgcolor="${NAVY}" style="background-color:${NAVY};padding:18px 32px;font-family:'Noto Naskh Arabic',Tahoma,Arial,sans-serif;color:#ffffff;text-align:right">
    ${logos}
    <div style="font-size:16px;font-weight:700;color:#ffffff">مركز الاستشارات والبحوث والتطوير</div>
    <div style="font-size:12px;color:#d7e3ec" dir="ltr">Consultation, Research &amp; Development Center · Sadat Academy</div>
  </td></tr>
  ${block('ar', copy.ar, input.serviceAr, input.requestId, input.portalUrl)}
  <tr><td style="padding:16px 32px 0"><hr style="border:0;border-top:1px solid #e3e8ec;margin:0"></td></tr>
  ${block('en', copy.en, serviceEn, input.requestId, input.portalUrl)}
  <tr><td style="padding:26px 32px 28px;font-family:Tahoma,Arial,sans-serif;font-size:12px;line-height:1.8;color:#6b757c;text-align:center">
    <div dir="rtl">رسالة آلية، يُرجى عدم الرد عليها. للاستفسار: <a href="mailto:${esc(input.centerEmail)}" style="color:${NAVY};white-space:nowrap">${esc(input.centerEmail)}</a></div>
    <div>Automated message, please do not reply. Questions: <a href="mailto:${esc(input.centerEmail)}" style="color:${NAVY};white-space:nowrap">${esc(input.centerEmail)}</a></div>
  </td></tr>
</table></td></tr></table></body></html>`
  const text = [
    input.sample ? 'نسخة تجريبية للعرض، وليست إشعارًا حقيقيًا / Sample for review, not a real notice\n' : '',
    copy.ar.heading, copy.ar.body, `الخدمة: ${input.serviceAr}`, `رقم الطلب: #${input.requestId}`, `${copy.ar.action}: ${input.portalUrl}`, '',
    copy.en.heading, copy.en.body, `Service: ${serviceEn}`, `Request: #${input.requestId}`, `${copy.en.action}: ${input.portalUrl}`, '',
    `رسالة آلية / Automated message · ${input.centerEmail}`,
  ].join('\n')
  return { subject, html, text }
}
