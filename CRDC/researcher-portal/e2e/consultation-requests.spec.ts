import { createClient } from '@supabase/supabase-js'
import { expect, test } from '@playwright/test'

const supabaseUrl = process.env.SUPABASE_URL!
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!
const password = 'Consulting-E2E-Test-2026!'
const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } })

test('an organization requests a consultation without an account and an admin follows it up', async ({ page }) => {
  const runId = process.env.GITHUB_RUN_ID ?? Date.now().toString()
  const orgName = `جهة اختبار ${runId}`
  const contactEmail = `e2e-consult-${runId}@example.test`

  // Visitor, signed out, on the public home.
  await page.goto('/')
  await page.locator('#researcher-sidebar, #staff-sidebar, #public-sidebar').first().waitFor({ state: 'attached' })
  await page.locator('.public-menu-button').click()
  await page.getByRole('navigation', { name: 'أقسام الصفحة' }).getByRole('link', { name: 'الاستشارات' }).click()
  const section = page.locator('#consulting')
  await expect(section.getByRole('heading', { name: 'استشارات للمؤسسات' })).toBeVisible()
  const form = section.locator('form')
  await form.getByLabel('اسم الجهة').fill(orgName)
  await form.locator('select[name="sector"]').selectOption('government')
  await form.locator('select[name="employee_band"]').selectOption('250_999')
  await form.getByLabel('التحول الرقمي').check()
  await form.getByLabel('الموارد البشرية').check()
  await form.getByLabel('صف احتياجكم باختصار').fill('نحتاج خطة تحول رقمي لخدمات المواطنين في الإدارة.')
  await form.getByLabel('اسم مسؤول التواصل').fill('منى اختبار')
  await form.getByLabel('البريد الإلكتروني').fill(contactEmail)
  await form.getByLabel('الهاتف (اختياري)').fill('01000000000')
  await form.locator('input[name="consent"]').check()
  await form.getByRole('button', { name: 'إرسال الطلب' }).click()
  await expect(section.getByTestId('consulting-sent')).toBeVisible()

  const { data: stored, error: storedError } = await admin.schema('crdc').from('consultation_requests')
    .select('org_name, sector, employee_band, areas, contact_email, status').eq('contact_email', contactEmail)
  if (storedError) throw storedError
  expect(stored).toEqual([{ org_name: orgName, sector: 'government', employee_band: '250_999', areas: ['digital', 'hr'], contact_email: contactEmail, status: 'new' }])

  // Admin follow-up.
  const adminEmail = `e2e-consult-admin-${runId}@example.test`
  const { data: adminUser, error: createError } = await admin.auth.admin.createUser({ email: adminEmail, password, email_confirm: true })
  if (createError) throw createError
  const { error: staffError } = await admin.schema('crdc').from('staff_users').insert({ auth_user_id: adminUser.user.id, full_name: 'مدير اختبار الاستشارات', role: 'admin', is_active: true })
  if (staffError) throw staffError
  await page.goto('/#login')
  await page.locator('input[name="email"]').fill(adminEmail)
  await page.locator('input[name="password"]').fill(password)
  await page.locator('.form-card form button.primary-button').click()
  const staffNav = page.getByRole('navigation', { name: 'التنقل في لوحة الموظف' })
  await page.locator('#researcher-sidebar, #staff-sidebar').first().waitFor({ state: 'attached' })
  await page.locator('.public-menu-button').click()
  await staffNav.getByRole('button', { name: 'طلبات الاستشارات' }).click()
  const card = page.getByTestId('consultation-card').filter({ hasText: orgName })
  await expect(card).toContainText(contactEmail)
  await expect(card.locator('.status-pill')).toHaveText('جديد')
  await card.locator('select[name="status"]').selectOption('contacted')
  await card.locator('textarea[name="staff_notes"]').fill('تم الاتصال وتحديد موعد.')
  await card.getByRole('button', { name: 'حفظ' }).click()
  await expect(page.getByText(`تم حفظ طلب «${orgName}».`)).toBeVisible()
  await expect(card.locator('.status-pill')).toHaveText('تم التواصل')

  const { data: updated, error: updatedError } = await admin.schema('crdc').from('consultation_requests')
    .select('status, staff_notes').eq('contact_email', contactEmail).single()
  if (updatedError) throw updatedError
  expect(updated).toEqual({ status: 'contacted', staff_notes: 'تم الاتصال وتحديد موعد.' })
})


