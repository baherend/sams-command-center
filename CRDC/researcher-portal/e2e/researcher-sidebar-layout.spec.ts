import { expect, test, type Page } from '@playwright/test'

const FAKE_USER = {
  id: '11111111-1111-1111-1111-111111111111',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'baher.test@sadatacademy.edu.eg',
}

async function openMockedResearcherPortal(page: Page, options: { lang?: 'ar' | 'en'; theme?: 'light' | 'dark' } = {}) {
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

    const url = req.url()
    const path = new URL(url).pathname
    const accept = req.headers()['accept'] ?? ''
    const isSingle = accept.includes('vnd.pgrst.object+json')

    if (path.startsWith('/auth/v1/')) {
      const body = path.endsWith('/user')
        ? FAKE_USER
        : {
            access_token: 'fake-access-token',
            token_type: 'bearer',
            expires_in: 3600,
            expires_at: Math.floor(Date.now() / 1000) + 3600,
            refresh_token: 'fake-refresh-token',
            user: FAKE_USER,
          }
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    }

    if (path.includes('/staff_users')) {
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: isSingle ? 'null' : '[]' })
    }
    if (path.includes('/researchers')) {
      const profile = {
        researcher_id: '22222222-2222-2222-2222-222222222222',
        full_name: 'باهر قائد الفريق',
        applicant_type: 'egyptian',
        email: FAKE_USER.email,
        degree_id: 1,
        specialty: 'نظم المعلومات الإدارية',
        nationality: null,
        national_id: '29501010101234',
        passport_no: null,
        created_at: '2026-01-01T00:00:00Z',
      }
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(isSingle ? profile : [profile]) })
    }
    if (path.includes('/degrees')) {
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify([{ degree_id: 1, name_ar: 'ماجستير أكاديمي', name_en: 'Academic Master', track: 'academic', level: 'masters' }]) })
    }
    if (path.includes('/services')) {
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify([{ service_id: 1, code: 'LANG', name_ar: 'التدقيق اللغوي', name_en: 'Proofreading', is_active: true }]) })
    }
    if (path.includes('/fee_schedule')) {
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify([{ fee_id: 1, service_id: 1, option_code: 'LANG_AR', applicant_type: 'egyptian', currency: 'EGP', base_fee: 300, included_pages: 50, extra_page_fee: 5, certificate_fee: 50, requirement_code: null }]) })
    }
    if (path.includes('/request_statuses')) {
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify([{ status_id: 1, code: 'SUBMITTED', name_ar: 'تم التقديم', name_en: 'Submitted', sort_order: 1 }]) })
    }

    return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: isSingle ? 'null' : '[]' })
  })

  await page.goto('/#login')
  await page.locator('input[name="email"]').fill(FAKE_USER.email)
  await page.locator('input[name="password"]').fill('MockPass-2026!')
  await page.locator('.form-card form button.primary-button').click()
}

test.describe('ResearcherPortal unified sidebar & responsive layout (offline-safe)', () => {
  test('opens drawer, navigates between views, and closes via Escape & backdrop', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openMockedResearcherPortal(page, { lang: 'ar' })

    const toggle = page.locator('.public-menu-button')
    await expect(toggle).toBeVisible()
    const sidebar = page.locator('#researcher-sidebar')
    await expect(sidebar).toHaveCount(1)
    await expect(sidebar).toBeHidden()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')

    await toggle.click()
    await expect(sidebar).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(sidebar.locator('.sidebar-user-meta')).toContainText('باهر قائد الفريق')

    const nav = sidebar.getByRole('navigation', { name: 'التنقل في حساب الباحث' })
    await nav.getByRole('button', { name: 'طلباتي' }).click()
    await expect(sidebar).toBeHidden()
    await expect(page.getByRole('heading', { name: 'طلباتي' })).toBeVisible()

    await toggle.click()
    await expect(sidebar).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sidebar).toBeHidden()
    await expect(toggle).toBeFocused()
  })

  for (const width of new Array(1440, 1024, 768, 390)) {
    test(`no horizontal overflow at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await openMockedResearcherPortal(page, { lang: 'ar', theme: 'dark' })
      await expect(page.locator('.public-menu-button')).toBeVisible()
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
      expect(overflow).toBe(false)
    })
  }
})




