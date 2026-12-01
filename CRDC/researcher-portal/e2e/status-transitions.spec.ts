import { createClient } from '@supabase/supabase-js'
import { expect, test } from '@playwright/test'
import type { Locator } from '@playwright/test'

const supabaseUrl = process.env.SUPABASE_URL!
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!
const password = 'Transitions-E2E-Test-2026!'
const admin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const statusLabel = 'الحالة التشغيلية'
const saveButton = 'حفظ الحالة'

const offered = (card: Locator) =>
  card.getByLabel(statusLabel).locator('option:not([disabled])').evaluateAll((options) => options.map((o) => (o as HTMLOptionElement).value).sort())

test('the status menu offers only the transitions the database allows from the current status', async ({ page }) => {
  const runId = process.env.GITHUB_RUN_ID ?? Date.now().toString()
  const email = `e2e-transitions-reviewer-${runId}@example.test`
  const { data: user, error: userError } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (userError) throw userError
  const { data: staff, error: staffError } = await admin.schema('crdc').from('staff_users')
    .insert({ auth_user_id: user.user.id, full_name: 'Transitions Test Reviewer', role: 'reviewer', is_active: true })
    .select('staff_id').single()
  if (staffError) throw staffError

  // Items not used by the other staff specs (they take the first two and the last two).
  const { data: fixtureItems, error: itemError } = await admin.schema('crdc').from('request_items')
    .select('item_id').order('item_id', { ascending: false }).range(4, 5)
  if (itemError || !fixtureItems || fixtureItems.length < 2) throw itemError ?? new Error('Seed has too few items')
  const { data: statusRows, error: statusError } = await admin.schema('crdc').from('request_statuses').select('status_id, code')
  if (statusError || !statusRows) throw statusError
  const statusId = (code: string) => statusRows.find((row) => row.code === code)!.status_id
  const [revisionsItem, deliveredItem] = fixtureItems
  for (const [fixture, code] of [[revisionsItem, 'REVISIONS'], [deliveredItem, 'DELIVERED']] as const) {
    const { error } = await admin.schema('crdc').from('request_items')
      .update({ assigned_staff_id: staff.staff_id, status_id: statusId(code) }).eq('item_id', fixture.item_id)
    if (error) throw error
  }

  await page.goto('/#login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(password)
  await page.locator('.form-card form button.primary-button').click()
  const nav = page.getByRole('navigation', { name: 'التنقل في لوحة الموظف' })
  await expect(page.locator('.public-menu-button')).toBeVisible()
  await page.locator('#researcher-sidebar, #staff-sidebar').first().waitFor({ state: 'attached' })
  await page.locator('.public-menu-button').click()
  await nav.getByRole('button', { name: 'الطلبات المسندة إليّ' }).click()

  const revisions = page.locator(`[data-testid="assigned-case"][data-item-id="${revisionsItem.item_id}"]`)
  const delivered = page.locator(`[data-testid="assigned-case"][data-item-id="${deliveredItem.item_id}"]`)
  await revisions.locator('.item-toggle').click()
  await delivered.locator('.item-toggle').click()

  // Revisions requested: the only next step is back to in progress.
  await expect.poll(() => offered(revisions)).toEqual(['IN_PROGRESS'])
  // Delivered: nothing further, so the menu and the save button are disabled with a reason.
  await expect(delivered.getByLabel(statusLabel)).toBeDisabled()
  await expect(delivered.getByRole('button', { name: saveButton })).toBeDisabled()
  await expect(delivered.getByText('تم تسليم هذا البند، ولا توجد حالة تالية.')).toBeVisible()

  // After moving back to in progress, the menu offers revisions or completed.
  await revisions.getByLabel(statusLabel).selectOption('IN_PROGRESS')
  await revisions.getByRole('button', { name: saveButton }).click()
  await expect(page.getByRole('status')).toContainText('تم تحديث حالة البند')
  await expect.poll(() => offered(revisions)).toEqual(['COMPLETED', 'REVISIONS'])
})


