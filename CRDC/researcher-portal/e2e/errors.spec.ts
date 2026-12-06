import { expect, test } from '@playwright/test'
import { friendlyError } from '../src/errors'
import { identityConstraintMessage } from '../src/identityErrors'

const invalidData = 'هذه البيانات غير مقبولة. راجعها وحاول مرة أخرى.'

test('friendlyError maps specific authorization messages before broad matches', () => {
  expect(friendlyError({ code: '42501', message: 'Staff cannot be assigned to their own researcher request' }))
    .toBe('لا يجوز تعيين موظف على طلب قدّمه بصفته باحثًا.')
  expect(friendlyError({ code: '42501', message: 'Staff cannot change the status of their own researcher request' }))
    .toBe('لا يجوز للموظف تغيير حالة طلب قدّمه بصفته باحثًا.')
})

test('friendlyError shows the identity message only for identity constraints', () => {
  const identityMessage = 'تعذّر حفظ هذه البيانات. راجع البيانات المدخلة، وإذا كنت متأكدًا من صحتها فتواصل مع إدارة المركز.'
  const seen = new Set<string>()
  for (const constraint of ['researchers_national_id_key', 'researchers_passport_nationality_key', 'researchers_national_id_format']) {
    const result = friendlyError({ code: '23514', message: 'database rejected input', details: `constraint ${constraint}` })
    expect(result).toBe(identityConstraintMessage(constraint)!.ar)
    expect(result).not.toBe(identityMessage)
    seen.add(result)
  }
  expect(seen.size).toBe(3)
  expect(friendlyError({ code: '23505', message: 'duplicate key', constraint: 'some_other_unique_key' })).toBe(invalidData)
  expect(friendlyError({ code: '23514', message: 'some other check constraint failed' })).toBe(invalidData)
})

test('friendlyError maps payment integrity errors to safe Arabic messages', () => {
  const scenarios: [string, string][] = [
    ['Payment amount must equal the selected service items total', 'يجب أن يساوي إجمالي المبلغ مجموع الخدمات المختارة. راجع المبلغ وحاول مرة أخرى.'],
    ['Payment and service items must have the same request and currency', 'يجب أن يكون إذن الدفع والخدمات للطلب نفسه وبالعملة نفسها.'],
    ['A service item is already linked to another payment', 'توجد خدمة مرتبطة بإذن دفع آخر بالفعل. راجع الطلب قبل المحاولة.'],
    ['Payment is linked to service items; its recorded values are locked', 'سُجّلت بيانات إذن الدفع على خدمات، ولم يعد تغييرها ممكنًا.'],
  ]
  for (const [message, expected] of scenarios) expect(friendlyError({ code: '23514', message })).toBe(expected)
  expect(friendlyError({ code: '23505', message: 'duplicate', details: 'payments_receipt_no_key' }))
    .toBe('رقم الإيصال مستخدم من قبل. راجعه وجرّب رقمًا آخر.')
  expect(friendlyError({ code: '23505', message: 'duplicate', constraint: 'payments_payment_order_no_key' }))
    .toBe('رقم إذن الدفع مستخدم من قبل. راجعه وجرّب رقمًا آخر.')
  expect(friendlyError({ code: '23505', message: 'Receipt reference is already in use' }))
    .toBe('رقم الإيصال مستخدم من قبل. راجعه وجرّب رقمًا آخر.')
  expect(friendlyError({ code: '23514', message: 'This receipt is not awaiting verification' }))
    .toBe('تمت مراجعة الإيصال بالفعل أو أنه غير موجود في قائمة المراجعة. حدّث الصفحة.')
})

test('friendlyError maps request bounds and never exposes raw database text', () => {
  expect(friendlyError({ code: '23514', message: 'Page count must be between 1 and 2000' })).toBe('يجب أن يكون عدد الصفحات من ١ إلى ٢٠٠٠.')
  expect(friendlyError({ code: '23514', constraint: 'service_requests_page_count_range' })).toBe('يجب أن يكون عدد الصفحات من ١ إلى ٢٠٠٠.')
  expect(friendlyError({ code: '23514', message: 'Work title must be between 3 and 300 characters' })).toBe('يجب أن يكون عنوان العمل من ٣ إلى ٣٠٠ حرف.')
  expect(friendlyError({ code: '23514', constraint: 'request_status_history_note_length' })).toBe('يجب ألا تزيد الملاحظة على ٥٠٠ حرف.')

  const rawDatabaseText = 'secret SQL detail: insert into crdc.researchers violates private_rule'
  expect(friendlyError({ code: '23514', message: rawDatabaseText })).toBe(invalidData)
  expect(friendlyError({ code: '23505', message: rawDatabaseText })).toBe(invalidData)
})

test('friendlyError maps revised research file errors', () => {
  expect(friendlyError({ code: '55000', message: 'Revised files can be sent only while revisions are requested' }))
    .toBe('يمكن إرسال نسخة معدّلة فقط عندما يطلب المراجع تعديلات. حدّث الصفحة وراجع حالة الطلب.')
  expect(friendlyError({ code: '23505', message: 'This file is already recorded for the request' })).toBe('هذا الملف مسجّل لهذا الطلب من قبل.')
  expect(friendlyError({ code: '54000', message: 'Too many revised versions for this request' })).toBe('وصل الطلب إلى الحد الأقصى من النسخ المعدّلة. تواصل مع المركز.')
})

test('friendlyError maps consultation request errors', () => {
  expect(friendlyError({ code: '22023', message: 'Invalid contact email' })).toBe('اكتب بريدًا إلكترونيًا صحيحًا.')
  expect(friendlyError({ code: '54000', message: 'Too many consultation requests from this email' }))
    .toBe('وصلنا أكثر من طلب من هذا البريد اليوم. سيتواصل معك المركز، أو راسله مباشرة.')
  expect(friendlyError({ code: '22023', message: 'Consent is required to contact you' })).toBe('وافق على التواصل معك بخصوص الطلب حتى نتمكن من الرد.')
})

test('friendlyError explains the publishing-after-arbitration and payment-date rules', () => {
  const publishing = { code: '23514', message: 'Publishing cannot proceed until arbitration is completed' }
  const paymentDate = { code: '23514', message: 'Payment date cannot be earlier than the date the payment order was issued' }
  expect(friendlyError(publishing)).toBe('لا يمكن بدء النشر قبل انتهاء التحكيم. أنهِ بند التحكيم أولًا (تم الانتهاء) ثم أعد المحاولة.')
  expect(friendlyError(publishing, {}, 'en')).toBe('Publishing cannot start until arbitration is completed. Complete the arbitration item first, then try again.')
  expect(friendlyError(paymentDate)).toBe('تاريخ السداد لا يمكن أن يسبق تاريخ إصدار إذن الدفع. اختر تاريخ إصدار الإذن أو ما بعده.')
  expect(friendlyError(paymentDate, {}, 'en')).toBe('The payment date cannot be earlier than the date the payment order was issued. Choose that date or later.')
})
