import { createClient } from '@supabase/supabase-js'
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

const supabaseUrl = process.env.SUPABASE_URL!
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!
const password = 'MurshidLive-E2E-Test-2026!'
const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } })

const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n')

async function signIn(page: Page, email: string) {
  await page.goto('/#login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(password)
  await page.locator('.form-card form button.primary-button').click()
}

// Live answers never need the embedding model, so the download is refused to keep the test fast.
async function openMurshid(page: Page) {
  await page.route(/https:\/\/([^/]+\.)?(huggingface\.co|hf\.co)\//, (route) => route.abort())
  await page.getByRole('button', { name: 'فتح مرشد' }).click()
  const panel = page.locator('.kb-assistant-panel')
  await expect(panel).toBeVisible()
  return panel
}

// Answers only; the "searching…" indicator shares the assistant class but not the enter animation.
const answers = (panel: Locator) => panel.locator('.kb-msg-enter.kb-msg-assistant')

test('a researcher asks Murshid where their request is and sees only their own request', async ({ page }) => {
  const runId = process.env.GITHUB_RUN_ID ?? Date.now().toString()
  const email = `e2e-murshid-researcher-${runId}@example.test`
  const { error: createError } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (createError) throw createError

  await signIn(page, email)
  await expect(page.getByRole('heading', { name: 'بيانات الباحث' })).toBeVisible()
  await page.getByLabel('الاسم بالكامل').fill('باحث مرشد')
  await page.locator('select[name="applicant_type"]').selectOption('egyptian')
  await page.locator('input[name="national_id"]').fill(`2900202013${runId.slice(-4).padStart(4, '0')}`)
  await page.locator('select[name="degree_id"]').selectOption('1')
  await page.getByLabel('التخصص').fill('اختبار مرشد')
  await page.locator('.form-card form button.primary-button').click()
  await expect(page.locator('.public-menu-button')).toBeVisible()

  const requestTitle = `Murshid status ${runId}`
  await page.locator('.fee-option').filter({ hasText: 'تدقيق لغوي عربي' }).locator('input[type="checkbox"]').check()
  const pageCount = page.locator('input[name="page_count"]')
  if (await pageCount.isVisible()) await pageCount.fill('20')
  await page.locator('input[name="work_title"]').fill(requestTitle)
  await page.locator('input[name="research_file"]').setInputFiles({ name: 'paper.pdf', mimeType: 'application/pdf', buffer: pdf })
  await page.getByRole('button', { name: 'تقديم الطلب' }).click()
  await expect(page.getByRole('heading', { name: 'تفاصيل الطلب' })).toBeVisible()

  const panel = await openMurshid(page)
  await expect(panel).toContainText('يمكنك أن تسألني عن حالة طلباتك')
  // The suggestion is how most researchers will discover the feature.
  await panel.getByRole('button', { name: 'طلبي وصل لفين؟' }).click()

  await expect(answers(panel)).toHaveCount(2)
  const answer = answers(panel).last()
  await expect(answer).toContainText('آخر حالة لطلباتك')
  await expect(answer).toContainText(requestTitle)
  await expect(answer).toContainText('تم استلام الطلب')
  await expect(answer.locator('.kb-chain')).toHaveAttribute('aria-label', 'المصدر: حسابك، طلباتك')
  // One request on this account, so exactly one line: nothing from the 400 seeded researchers.
  await expect(answer.locator('.kb-answer-text')).not.toContainText('2.')

  // A procedure question that mentions the researcher's own work still goes to the guide.
  await panel.getByLabel('سؤالك لمرشد').fill('أقدم بحثي فين؟')
  await panel.getByLabel('سؤالك لمرشد').press('Enter')
  // A guide question first asks before the one-time model download; declining still answers.
  await expect(panel.getByTestId('murshid-download-ask')).toBeVisible()
  await panel.getByRole('button', { name: 'ليس الآن' }).click()
  await expect(answers(panel)).toHaveCount(3)
  await expect(answers(panel).last()).not.toContainText('آخر حالة لطلباتك')
  await expect(panel.locator('.kb-chain[aria-label*="حسابك"]')).toHaveCount(1)
})

test('a reviewer asks Murshid what is waiting for them and sees only open items assigned to them', async ({ page }) => {
  const runId = process.env.GITHUB_RUN_ID ?? Date.now().toString()
  const email = `e2e-murshid-reviewer-${runId}@example.test`
  const { data: user, error: userError } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (userError) throw userError
  const { data: staff, error: staffError } = await admin.schema('crdc').from('staff_users')
    .insert({ auth_user_id: user.user.id, full_name: 'مراجع مرشد', role: 'reviewer', is_active: true })
    .select('staff_id').single()
  if (staffError) throw staffError

  // Two old seeded items in the middle of the table: other specs take the oldest two or the newest
  // ones, and requests created during the run only add items at the end.
  const { data: fixtureItems, error: itemError } = await admin.schema('crdc').from('request_items')
    .select('item_id, request_id').order('item_id').range(200, 201)
  if (itemError || !fixtureItems || fixtureItems.length < 2) throw itemError ?? new Error('Seed has too few items')
  const { data: statusRows, error: statusError } = await admin.schema('crdc').from('request_statuses').select('status_id, code')
  if (statusError || !statusRows) throw statusError
  const statusId = (code: string) => statusRows.find((row) => row.code === code)!.status_id
  const [openItem, doneItem] = fixtureItems
  for (const [fixture, code] of [[openItem, 'IN_PROGRESS'], [doneItem, 'DELIVERED']] as const) {
    const { error } = await admin.schema('crdc').from('request_items')
      .update({ assigned_staff_id: staff.staff_id, status_id: statusId(code) }).eq('item_id', fixture.item_id)
    if (error) throw error
  }
  const { data: openRequest, error: requestError } = await admin.schema('crdc').from('service_requests')
    .select('work_title').eq('request_id', openItem.request_id).single()
  if (requestError) throw requestError

  await signIn(page, email)
  await expect(page.locator('.public-menu-button')).toBeVisible()
  const panel = await openMurshid(page)
  await panel.getByRole('button', { name: 'إيه الشغل المسند ليا؟' }).click()

  await expect(answers(panel)).toHaveCount(2)
  const answer = answers(panel).last()
  // The delivered item is assigned too, but it is finished, so only one item is waiting.
  await expect(answer).toContainText('بنود مفتوحة مُسندة إليك (1)')
  await expect(answer).toContainText(openRequest.work_title)
  await expect(answer).toContainText('العمل جارٍ')
  await expect(answer).not.toContainText('IN_PROGRESS')
  await expect(answer.locator('.kb-chain')).toHaveAttribute('aria-label', 'المصدر: حسابك، قائمة عملك')
})



