import { createClient } from '@supabase/supabase-js'
import { expect, test } from '@playwright/test'

const supabaseUrl = process.env.SUPABASE_URL!
const anonKey = process.env.SUPABASE_ANON_KEY!
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!
const password = 'ResearchFile-E2E-Test-2026!'
const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } })

// A minimal valid PDF, so the browser reports application/pdf.
const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n')

test('a research file is stored privately and only the assigned reviewer can open it', async ({ page }) => {
  const runId = process.env.GITHUB_RUN_ID ?? Date.now().toString()
  const researcherEmail = `e2e-file-researcher-${runId}@example.test`
  const reviewerEmail = `e2e-file-reviewer-${runId}@example.test`
  const { error: researcherCreateError } = await admin.auth.admin.createUser({ email: researcherEmail, password, email_confirm: true })
  if (researcherCreateError) throw researcherCreateError
  const { data: reviewerAuth, error: reviewerCreateError } = await admin.auth.admin.createUser({ email: reviewerEmail, password, email_confirm: true })
  if (reviewerCreateError) throw reviewerCreateError
  const { data: reviewer, error: staffError } = await admin.schema('crdc').from('staff_users')
    .insert({ auth_user_id: reviewerAuth.user.id, full_name: 'مراجع ملف اختبار', role: 'reviewer', is_active: true })
    .select('staff_id').single()
  if (staffError) throw staffError

  // Researcher: onboarding, then a request with a research file.
  await page.goto('/#login')
  await page.locator('input[name="email"]').fill(researcherEmail)
  await page.locator('input[name="password"]').fill(password)
  await page.locator('.form-card form button.primary-button').click()
  await expect(page.getByRole('heading', { name: 'بيانات الباحث' })).toBeVisible()
  await page.getByLabel('الاسم بالكامل').fill('باحث ملف اختبار')
  await page.locator('select[name="applicant_type"]').selectOption('egyptian')
  await page.locator('input[name="national_id"]').fill(`2900101011${runId.slice(-4).padStart(4, '0')}`)
  await page.locator('select[name="degree_id"]').selectOption('1')
  await page.getByLabel('التخصص').fill('اختبار ملفات')
  await page.locator('.form-card form button.primary-button').click()
  await expect(page.locator('.public-menu-button')).toBeVisible()

  const requestTitle = `Research file flow ${runId}`
  await page.locator('.fee-option').filter({ hasText: 'تدقيق لغوي عربي' }).locator('input[type="checkbox"]').check()
  const pageCount = page.locator('input[name="page_count"]')
  if (await pageCount.isVisible()) await pageCount.fill('20')
  await page.locator('input[name="work_title"]').fill(requestTitle)
  await page.locator('input[name="research_file"]').setInputFiles({ name: 'thesis.pdf', mimeType: 'application/pdf', buffer: pdf })
  await page.getByRole('button', { name: 'تقديم الطلب' }).click()
  await expect(page.getByRole('heading', { name: 'تفاصيل الطلب' })).toBeVisible()
  await expect(page.getByText('تعذّر رفع ملف البحث')).toHaveCount(0)

  // The path is scoped to the user and request, and the bucket gives nothing without a signed URL.
  const { data: request, error: requestError } = await admin.schema('crdc').from('service_requests')
    .select('request_id, research_file_path').eq('work_title', requestTitle).single()
  if (requestError) throw requestError
  expect(request.research_file_path).toMatch(new RegExp(`^[0-9a-f-]{36}/${request.request_id}/[0-9a-f-]{36}\\.pdf$`))
  const publicUrl = `${supabaseUrl}/storage/v1/object/public/research-files/${request.research_file_path}`
  expect((await fetch(publicUrl)).ok).toBe(false)
  const visitor = createClient(supabaseUrl, anonKey, { auth: { autoRefreshToken: false, persistSession: false } })
  const { error: visitorError } = await visitor.storage.from('research-files').createSignedUrl(request.research_file_path!, 60)
  expect(visitorError).not.toBeNull()

  // Reviewer: assigned to the item, opens the file through a signed URL.
  const { error: assignError } = await admin.schema('crdc').from('request_items')
    .update({ assigned_staff_id: reviewer.staff_id }).eq('request_id', request.request_id)
  if (assignError) throw assignError
  await page.getByRole('button', { name: 'تسجيل الخروج' }).click()
  await page.goto('/#login')
  await page.locator('input[name="email"]').fill(reviewerEmail)
  await page.locator('input[name="password"]').fill(password)
  await page.locator('.form-card form button.primary-button').click()
  const nav = page.getByRole('navigation', { name: 'التنقل في لوحة الموظف' })
  await expect(page.locator('.public-menu-button')).toBeVisible()
  await page.locator('#researcher-sidebar, #staff-sidebar').first().waitFor({ state: 'attached' })
  await page.locator('.public-menu-button').click()
  await nav.getByRole('button', { name: 'الطلبات المسندة إليّ' }).click()
  const card = page.locator('[data-testid="assigned-case"]').filter({ hasText: requestTitle }).first()
  await card.locator('.item-toggle').click()
  await card.getByRole('button', { name: 'عرض / تحميل البحث' }).click()
  const link = card.getByRole('link', { name: 'فتح ملف البحث (صالح ٥ دقائق)' })
  await expect(link).toBeVisible()
  const href = await link.getAttribute('href')
  expect(href).toContain('/storage/v1/object/sign/research-files/')
  const download = await fetch(href!)
  expect(download.ok).toBe(true)
})



