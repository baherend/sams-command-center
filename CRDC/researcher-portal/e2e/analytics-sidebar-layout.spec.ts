import { expect, test, type Page } from '@playwright/test'

const FAKE_VIEWER = {
  id: '55555555-5555-5555-5555-555555555555',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'viewer.test@sadatacademy.edu.eg',
}

const MOCK_ANALYTICS = {
  kpis: {
    total_requests: 42,
    total_items: 68,
    active_items: 18,
    completed_items: 50,
    avg_turnaround_days: 6.5,
    verified_revenue_egp: 45000,
    verified_revenue_usd: 1200,
  },
  by_service: [
    { service_code: 'PUB', service_name_ar: 'تحكيم ونشر الأبحاث', service_name_en: 'Peer Review & Publishing', item_count: 30, revenue_egp: 30000, revenue_usd: 900 },
    { service_code: 'LANG', service_name_ar: 'التدقيق اللغوي', service_name_en: 'Proofreading', item_count: 38, revenue_egp: 15000, revenue_usd: 300 },
  ],
  by_status: [
    { status_code: 'IN_PROGRESS', status_name_ar: 'قيد التنفيذ', status_name_en: 'In Progress', item_count: 18 },
    { status_code: 'DELIVERED', status_name_ar: 'تم التسليم', status_name_en: 'Delivered', item_count: 50 },
  ],
  monthly_trend: [
    { month: '2026-10', request_count: 12, revenue_egp: 12000, revenue_usd: 300 },
    { month: '2026-11', request_count: 15, revenue_egp: 16000, revenue_usd: 400 },
    { month: '2026-12', request_count: 15, revenue_egp: 17000, revenue_usd: 500 },
  ],
  applicant_mix: { egyptian_requests: 34, foreign_requests: 8 },
}

async function openMockedAnalytics(page: Page, options: { lang?: 'ar' | 'en'; theme?: 'light' | 'dark' } = {}) {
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
        ? FAKE_VIEWER
        : {
            access_token: 'fake-viewer-token',
            token_type: 'bearer',
            expires_in: 3600,
            expires_at: Math.floor(Date.now() / 1000) + 3600,
            refresh_token: 'fake-viewer-refresh',
            user: FAKE_VIEWER,
          }
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    }

    if (path.includes('/staff_users')) {
      const viewerRow = {
        staff_id: '66666666-6666-6666-6666-666666666666',
        full_name: 'مشاهد المؤشرات',
        full_name_en: 'KPI Viewer',
        role: 'viewer',
        is_active: true,
      }
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(isSingle ? viewerRow : [viewerRow]) })
    }

    if (path.includes('/rpc/get_analytics_dashboard')) {
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(MOCK_ANALYTICS) })
    }

    if (path.includes('/rpc/get_stage_durations')) {
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify([]) })
    }

    if (path.includes('/staff_dashboard_overview')) {
      return route.fulfill({
        status: 200,
        headers: { ...cors, 'content-type': 'application/json' },
        body: JSON.stringify([
          { metric: 'total', category: 'all', label: 'الإجمالي', request_count: 42 },
          { metric: 'applicant_type', category: 'egyptian', label: 'مصري', request_count: 34 },
          { metric: 'applicant_type', category: 'foreign', label: 'وافد', request_count: 8 },
        ]),
      })
    }

    return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: isSingle ? 'null' : '[]' })
  })

  await page.goto('/#login')
  await page.locator('input[name="email"]').fill(FAKE_VIEWER.email)
  await page.locator('input[name="password"]').fill('MockViewer-2026!')
  await page.locator('.form-card form button.primary-button').click()
}

test.describe('AnalyticsDashboard inside Unified App Shell (offline-safe)', () => {
  test('viewer lands on analytics inside unified shell and navigates via drawer', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openMockedAnalytics(page, { lang: 'ar' })

    const toggle = page.locator('.public-menu-button')
    await expect(toggle).toBeVisible()
    await expect(page.getByRole('heading', { name: 'الإحصائيات والمؤشرات', exact: true })).toBeVisible()

    await toggle.click()
    const sidebar = page.locator('#staff-sidebar')
    await expect(sidebar).toBeVisible()
    await sidebar.getByRole('button', { name: 'نظرة عامة وإحصائيات' }).click()
    await expect(sidebar).toBeHidden()
    await expect(page.getByRole('heading', { name: 'نظرة عامة وإحصائيات' })).toBeVisible()
  })

  for (const width of new Array(1440, 1024, 768, 390)) {
    test(`no horizontal overflow at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await openMockedAnalytics(page, { lang: 'ar', theme: 'dark' })
      await expect(page.getByRole('heading', { name: 'الإحصائيات والمؤشرات', exact: true })).toBeVisible()
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
      expect(overflow).toBe(false)
    })
  }
})

