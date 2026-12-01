import type { Page } from '@playwright/test'

// SYNTHETIC catalog for layout tests only. Names/fees are made up and are NOT the real fee schedule.
export const CATALOG = {
  services: [
    { service_id: 1, code: 'PUB', name_ar: 'تحكيم ونشر الأبحاث', name_en: 'Peer review and publishing' },
    { service_id: 2, code: 'LANG', name_ar: 'التدقيق اللغوي', name_en: 'Proofreading' },
    { service_id: 3, code: 'STAT', name_ar: 'التحليل الإحصائي', name_en: 'Statistical analysis' },
    { service_id: 4, code: 'PLAG', name_ar: 'قياس نسبة الاقتباس', name_en: 'Plagiarism check' },
  ],
  fees: [
    { service_id: 1, option_code: 'PUB_ARBITRATION', applicant_type: 'egyptian', currency: 'EGP', base_fee: 1000, included_pages: 30, extra_page_fee: 10, certificate_fee: 0, requirement_code: null },
    { service_id: 1, option_code: 'PUB_PUBLISH', applicant_type: 'egyptian', currency: 'EGP', base_fee: 2000, included_pages: null, extra_page_fee: null, certificate_fee: 0, requirement_code: null },
    { service_id: 2, option_code: 'LANG_STD', applicant_type: 'egyptian', currency: 'EGP', base_fee: 500, included_pages: 30, extra_page_fee: 5, certificate_fee: 0, requirement_code: null },
    { service_id: 3, option_code: 'STAT_STD', applicant_type: 'egyptian', currency: 'EGP', base_fee: 800, included_pages: null, extra_page_fee: null, certificate_fee: 0, requirement_code: null },
    { service_id: 4, option_code: 'PLAG_STD', applicant_type: 'egyptian', currency: 'EGP', base_fee: 300, included_pages: null, extra_page_fee: null, certificate_fee: 0, requirement_code: null },
  ],
  requirement_types: [
    { requirement_code: 'PUBLISHED_PAPER', service_id: 1, name_ar: 'بحث منشور', name_en: 'Published paper', sort_order: 1 },
    { requirement_code: 'DTF_CERT', service_id: 4, name_ar: 'شهادة أساسيات التحول الرقمي', name_en: 'Digital Transformation Fundamentals certificate', sort_order: 2 },
  ],
  degrees: [
    { degree_id: 1, code: 'PHD_ACADEMIC', name_ar: 'دكتوراه أكاديمي', name_en: 'Academic PhD', track: 'academic', level: 'phd' },
    { degree_id: 2, code: 'MA_ACADEMIC', name_ar: 'ماجستير أكاديمي', name_en: 'Academic Master’s', track: 'academic', level: 'master' },
  ],
  degree_requirements: [
    { degree_id: 1, requirement_code: 'PUBLISHED_PAPER', min_count: 2 },
    { degree_id: 1, requirement_code: 'DTF_CERT', min_count: 1 },
    { degree_id: 2, requirement_code: 'PUBLISHED_PAPER', min_count: 1 },
  ],
  journals: [
    { journal_id: 1, code: 'JSO', name_ar: 'مجلة الدراسات والبحوث الإدارية', name_en: 'Journal of Administrative Studies', issues_per_year: 4 },
    { journal_id: 2, code: 'SJSAF', name_ar: 'مجلة العلوم الإدارية والمالية', name_en: 'Journal of Administrative and Financial Sciences', issues_per_year: 2 },
  ],
}

export async function openPublic(page: Page, opts: { lang?: 'ar' | 'en'; theme?: 'dark' | 'light'; hash?: string; menu?: boolean } = {}) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.context().addInitScript(([lang, theme]) => {
    localStorage.setItem('crdc-lang', lang as string)
    localStorage.setItem('crdc-theme', theme as string)
  }, [opts.lang ?? 'ar', opts.theme ?? 'light'] as const)
  await page.route(/fonts\.(googleapis|gstatic)\.com|huggingface\.co|hf\.co/, (r) => r.abort())
  await page.route('http://127.0.0.1:54321/**', async (route) => {
    const req = route.request()
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    const path = new URL(req.url()).pathname
    const body = path.includes('/rpc/get_catalog') ? CATALOG : path.startsWith('/auth/') ? {} : []
    return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  })
  await page.goto('/' + (opts.hash ?? ''))
  await page.getByRole('heading', { level: 1 }).first().waitFor()
  if (opts.menu) await page.locator('.public-menu-button').click()
  return { errors }
}

export const lum = (rgb: string) => {
  const m = rgb.match(/[\d.]+/g)?.slice(0, 3).map(Number) ?? [0, 0, 0]
  const f = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }
  return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2])
}
