import { expect, test, type Page } from '@playwright/test'

const FAKE_ADMIN = {
  id: '33333333-3333-3333-3333-333333333333',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'admin.test@sadatacademy.edu.eg',
}

async function openMockedStaffConsole(page: Page, options: { lang?: 'ar' | 'en'; theme?: 'light' | 'dark' } = {}) {
  const { lang = 'ar', theme = 'light' } = options

  await page.context().addInitScript(([l, th]) => {
    localStorage.setItem('crdc-lang', l as string)
    localStorage.setItem('crdc-theme', th as string)
  }, [lang, theme] as const)

  await page.route(/fonts\.(googleapis|gstatic)\.com|huggingface\.co|hf\.co/, (r) => r.abort())

  await page.route(/https?:\/\/(127\.0\.0\.1:54321|[^/]+\.supabase\.co)\//, async (route) => {
    const req = route.request()
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': '*',
    }
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })

    const path = new URL(req.url()).pathname
    const accept = req.headers()['accept'] ?? ''
    const isSingle = accept.includes('vnd.pgrst.object+json')

    if (path.startsWith('/auth/v1/')) {
      const body = path.endsWith('/user')
        ? FAKE_ADMIN
        : {
            access_token: 'fake-staff-token',
            token_type: 'bearer',
            expires_in: 3600,
            expires_at: Math.floor(Date.now() / 1000) + 3600,
            refresh_token: 'fake-staff-refresh',
            user: FAKE_ADMIN,
          }
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    }

    if (path.includes('/staff_users')) {
      const staffRow = {
        staff_id: '44444444-4444-4444-4444-444444444444',
        full_name: 'باهر مدير النظام',
        full_name_en: 'Baher System Admin',
        role: 'admin',
        is_active: true,
      }
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(isSingle ? staffRow : [staffRow]) })
    }

    if (path.includes('/staff_dashboard_overview')) {
      return route.fulfill({
        status: 200,
        headers: { ...cors, 'content-type': 'application/json' },
        body: JSON.stringify([
          { metric: 'total', category: 'all', label: 'الإجمالي', request_count: 12 },
          { metric: 'applicant_type', category: 'egyptian', label: 'مصري', request_count: 9 },
          { metric: 'applicant_type', category: 'foreign', label: 'وافد', request_count: 3 },
        ]),
      })
    }

    return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: isSingle ? 'null' : '[]' })
  })

  await page.goto('/#login')
  await page.locator('input[name="email"]').fill(FAKE_ADMIN.email)
  await page.locator('input[name="password"]').fill('MockAdmin-2026!')
  await page.locator('.form-card form button.primary-button').click()
}

test.describe('StaffConsole unified sidebar & responsive layout (offline-safe)', () => {
  test('opens staff drawer, switches between admin views, and closes via Escape', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openMockedStaffConsole(page, { lang: 'ar' })

    const toggle = page.locator('.public-menu-button')
    await expect(toggle).toBeVisible()
    const sidebar = page.locator('#staff-sidebar')
    await expect(sidebar).toHaveCount(1)
    await expect(sidebar).toBeHidden()

    await toggle.click()
    await expect(sidebar).toBeVisible()
    await expect(sidebar.locator('.sidebar-user-meta')).toContainText('باهر مدير النظام')

    const nav = sidebar.getByRole('navigation', { name: 'التنقل في لوحة الموظف' })
    await nav.getByRole('button', { name: 'مراجعة إيصالات السداد' }).click()
    await expect(sidebar).toBeHidden()
    await expect(page.getByRole('heading', { name: 'مراجعة إيصالات السداد' })).toBeVisible()

    await toggle.click()
    await expect(sidebar).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sidebar).toBeHidden()
    await expect(toggle).toBeFocused()
  })

  for (const width of new Array(1440, 1024, 768, 390)) {
    test(`no horizontal overflow at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await openMockedStaffConsole(page, { lang: 'ar', theme: 'dark' })
      await expect(page.locator('.public-menu-button')).toBeVisible()
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
      expect(overflow).toBe(false)
    })
  }
})
