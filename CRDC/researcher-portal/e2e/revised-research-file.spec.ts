import { createClient } from '@supabase/supabase-js'
import { expect, test } from '@playwright/test'

const supabaseUrl = process.env.SUPABASE_URL!
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!
const password = 'RevisedFile-E2E-Test-2026!'
const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } })

const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n')

test('during revisions the researcher sends a revised file and the assigned reviewer opens it', async ({ page }) => {
  const runId = process.env.GITHUB_RUN_ID ?? Date.now().toString()
  const researcherEmail = `e2e-revised-researcher-${runId}@example.test`
  const reviewerEmail = `e2e-revised-reviewer-${runId}@example.test`
  const { error: researcherCreateError } = await admin.auth.admin.createUser({ email: researcherEmail, password, email_confirm: true })
  if (researcherCreateError) throw researcherCreateError
  const { data: reviewerAuth, error: reviewerCreateError } = await admin.auth.admin.createUser({ email: reviewerEmail, password, email_confirm: true })
  if (reviewerCreateError) throw reviewerCreateError
  const { data: reviewer, error: staffError } = await admin.schema('crdc').from('staff_users')
    .insert({ auth_user_id: reviewerAuth.user.id, full_name: 'مراجع نسخة معدلة', role: 'reviewer', is_active: true })
    .select('staff_id').single()
  if (staffError) throw staffError

  // Researcher: onboarding, then a request with the original file.
  await page.goto('/#login')
  await page.locator('input[name="email"]').fill(researcherEmail)
  await page.locator('input[name="password"]').fill(password)
  await page.locator('.form-card form button.primary-button').click()
  await expect(page.getByRole('heading', { name: 'بيانات الباحث' })).toBeVisible()
  await page.getByLabel('الاسم بالكامل').fill('باحث نسخة معدلة')
  await page.locator('select[name="applicant_type"]').selectOption('egyptian')
  await page.locator('input[name="national_id"]').fill(`2900101012${runId.slice(-4).padStart(4, '0')}`)
  await page.locator('select[name="degree_id"]').selectOption('1')
  await page.getByLabel('التخصص').fill('اختبار النسخ المعدلة')
  await page.locator('.form-card form button.primary-button').click()
  const researcherNav = page.getByRole('navigation', { name: 'التنقل في حساب الباحث' })
  await expect(page.locator('.public-menu-button')).toBeVisible()

  const requestTitle = `Revised file flow ${runId}`
  await page.locator('.fee-option').filter({ hasText: 'تدقيق لغوي عربي' }).locator('input[type="checkbox"]').check()
  const pageCount = page.locator('input[name="page_count"]')
  if (await pageCount.isVisible()) await pageCount.fill('20')
  await page.locator('input[name="work_title"]').fill(requestTitle)
  await page.locator('input[name="research_file"]').setInputFiles({ name: 'thesis.pdf', mimeType: 'application/pdf', buffer: pdf })
  await page.getByRole('button', { name: 'تقديم الطلب' }).click()
  await expect(page.getByRole('heading', { name: 'تفاصيل الطلب' })).toBeVisible()
  // Not in revisions yet: nothing to send.
  await expect(page.getByTestId('revised-file-section')).toHaveCount(0)

  // The center asks for revisions (set directly; the status workflow has its own tests).
  const { data: request, error: requestError } = await admin.schema('crdc').from('service_requests')
    .select('request_id').eq('work_title', requestTitle).single()
  if (requestError) throw requestError
  const { data: revisionsStatus, error: statusError } = await admin.schema('crdc').from('request_statuses').select('status_id').eq('code', 'REVISIONS').single()
  if (statusError) throw statusError
  const { error: updateError } = await admin.schema('crdc').from('request_items')
    .update({ assigned_staff_id: reviewer.staff_id, status_id: revisionsStatus.status_id }).eq('request_id', request.request_id)
  if (updateError) throw updateError

  // The card asks the researcher to act, and My Requests carries a count.
  await page.locator('#researcher-sidebar, #staff-sidebar, #public-sidebar').first().waitFor({ state: 'attached' })
  await page.locator('.public-menu-button').click()
  await researcherNav.getByRole('button', { name: 'طلباتي' }).click()
  const card = page.locator('.request-card').filter({ hasText: requestTitle })
  await expect(card.locator('.request-action')).toContainText('مطلوب منك')
  await expect(researcherNav.locator('.nav-badge')).toBeVisible()

  // Send the revised version from the request page.
  await card.click()
  const section = page.getByTestId('revised-file-section')
  await expect(section).toBeVisible()
  await section.locator('input[name="revised_file"]').setInputFiles({ name: 'thesis-v2.pdf', mimeType: 'application/pdf', buffer: pdf })
  await section.getByRole('button', { name: 'إرسال النسخة المعدّلة' }).click()
  await expect(page.getByText('وصلت النسخة المعدّلة إلى المركز')).toBeVisible()
  await expect(page.getByTestId('revised-file-section').locator('.revised-file-list li')).toHaveCount(1)
  await expect(page.locator('.request-detail-card > .request-action')).toContainText('مراجعة النسخة المعدّلة')

  const { data: versions, error: versionError } = await admin.schema('crdc').from('research_file_versions')
    .select('version_no, storage_path').eq('request_id', request.request_id)
  if (versionError) throw versionError
  expect(versions).toHaveLength(1)
  expect(versions![0].version_no).toBe(2)
  expect(versions![0].storage_path).toMatch(new RegExp(`^[0-9a-f-]{36}/${request.request_id}/[0-9a-f-]{36}\\.pdf$`))

  // The assigned reviewer sees the original and the revised version, and opens the revision.
  await page.getByRole('button', { name: 'تسجيل الخروج' }).click()
  await page.goto('/#login')
  await page.locator('input[name="email"]').fill(reviewerEmail)
  await page.locator('input[name="password"]').fill(password)
  await page.locator('.form-card form button.primary-button').click()
  const staffNav = page.getByRole('navigation', { name: 'التنقل في لوحة الموظف' })
  await page.locator('#staff-sidebar').waitFor({ state: 'attached' })
  await page.locator('#researcher-sidebar, #staff-sidebar').first().waitFor({ state: 'attached' })
  await page.locator('.public-menu-button').click()
  await staffNav.getByRole('button', { name: 'الطلبات المسندة إليّ' }).click()
  const staffCard = page.locator('[data-testid="assigned-case"]').filter({ hasText: requestTitle }).first()
  // The reviewer is told a new version arrived, without opening the card.
  await expect(staffCard.getByTestId('revised-badge')).toBeVisible()
  await staffCard.locator('.item-toggle').click()
  await expect(staffCard.getByRole('button', { name: 'عرض / تحميل البحث' })).toBeVisible()
  await staffCard.getByRole('button', { name: /^النسخة المعدّلة ٢/ }).click()
  const link = staffCard.getByRole('link', { name: 'فتح النسخة ٢ (صالح ٥ دقائق)' })
  await expect(link).toBeVisible()
  const download = await fetch((await link.getAttribute('href'))!)
  expect(download.ok).toBe(true)
})


