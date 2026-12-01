import { useEffect, useRef, useState } from 'react'
import { useI18n } from './i18n'

// Sidebar for the signed-out public home. It sits on the inline-start edge, so it is on the
// right in Arabic and on the left in English with no extra code (the layout is a CSS grid).
// Below 1024px the same element becomes an off-canvas drawer: it is rendered once, never twice.

const SECTIONS = ['about', 'requirements', 'fees', 'steps', 'murshid', 'journals', 'consulting', 'contact'] as const
type SectionId = (typeof SECTIONS)[number]

const ICONS: Record<SectionId, string> = {
  about: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 8h.01M11 12h1v5h1',
  requirements: 'M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2',
  fees: 'M5 6h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM3 10h18M16 14h2',
  steps: 'M8 18h6a3 3 0 0 0 0-6h-4a3 3 0 0 1 0-6h6M6 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM18 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  murshid: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.4A8 8 0 1 1 21 12z',
  journals: 'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5zM8 7h7',
  consulting: 'M4 8h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM9 8V6a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 13h18',
  contact: 'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 7l9 6 9-6',
}

function Icon({ path }: { path: string }) {
  return <svg className="public-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={path} /></svg>
}

export default function PublicSidebar() {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState<SectionId | null>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const asideRef = useRef<HTMLElement>(null)

  const labels: Record<SectionId, string> = {
    about: t('عن المركز', 'About'),
    requirements: t('المتطلبات', 'Requirements'),
    fees: t('الرسوم', 'Fees'),
    steps: t('الخطوات', 'Steps'),
    murshid: t('مُرشِد', 'Murshid'),
    journals: t('المجلات', 'Journals'),
    consulting: t('الاستشارات', 'Consulting'),
    contact: t('تواصل', 'Contact'),
  }

  // Highlight the section whose top has passed 40% of the viewport (the last one wins).
  useEffect(() => {
    let frame = 0
    const update = () => {
      frame = 0
      const line = window.innerHeight * 0.4
      const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2
      let next: SectionId | null = null
      for (const id of SECTIONS) {
        const el = document.getElementById(id)
        if (el && el.getBoundingClientRect().top <= line) next = id
      }
      setCurrent(!document.getElementById('about') ? null : atBottom ? 'contact' : next)
    }
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update) }
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [])

  // Coming from another page (sign in / sign up) with a section hash: the sections are not in the page yet
  // when the hash changes, so wait for them and then scroll to the one that was chosen.
  useEffect(() => {
    let timer = 0
    const goTo = () => {
      window.clearTimeout(timer)
      const id = window.location.hash.slice(1)
      if (!(SECTIONS as readonly string[]).includes(id)) return
      let tries = 0
      const attempt = () => {
        const el = document.getElementById(id)
        if (el) {
          el.scrollIntoView({ block: 'start' })
          if (tries > 0) timer = window.setTimeout(() => { if (window.location.hash.slice(1) === id) el.scrollIntoView({ block: 'start' }) }, 500)
          return
        }
        if (++tries < 40) timer = window.setTimeout(attempt, 100)
      }
      attempt()
    }
    window.addEventListener('hashchange', goTo)
    return () => { window.removeEventListener('hashchange', goTo); window.clearTimeout(timer) }
  }, [])

  // Drawer behaviour (only matters below 1024px): focus moves in, Escape closes and gives focus
  // back to the toggle, Tab wraps inside the drawer, and the page behind does not scroll.
  useEffect(() => {
    if (!open) return
    asideRef.current?.querySelector<HTMLElement>('nav a')?.focus()
    const wide = window.matchMedia('(min-width: 1024px)')
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); toggleRef.current?.focus(); return }
      if (event.key !== 'Tab') return
      const items = Array.from(asideRef.current?.querySelectorAll<HTMLElement>('a[href]') ?? [])
      if (!items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    const onWide = () => { if (wide.matches) setOpen(false) }
    document.addEventListener('keydown', onKey)
    wide.addEventListener('change', onWide)
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      wide.removeEventListener('change', onWide)
      document.body.style.overflow = previousOverflow
    }
  }, [open])

  return (
    <>
      <div className="public-mobilebar">
        <span className="public-mobilebar-brand">
          <img className="brand-seal" src="/brand/crdc-seal-96.webp" width={36} height={36} alt="" />
          <strong>{t('مركز الاستشارات والبحوث والتطوير', 'Consultation, Research & Development Center')}</strong>
        </span>
        <button ref={toggleRef} type="button" className="public-menu-button" aria-expanded={open} aria-controls="public-sidebar" aria-label={t('فتح القائمة', 'Open menu')} onClick={() => setOpen((value) => !value)}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
        </button>
      </div>
      <div className="public-backdrop" data-open={open} onClick={() => setOpen(false)} aria-hidden="true" />
      <aside ref={asideRef} id="public-sidebar" className="public-sidebar" data-open={open}>
        <a className="brand" href="#">
          <img className="brand-seal" src="/brand/crdc-seal-96.webp" width={48} height={48} alt="" />
          <span><strong>{t('مركز الاستشارات والبحوث والتطوير', 'Consultation, Research & Development Center')}</strong><small>{t('أكاديمية السادات للعلوم الإدارية', 'Sadat Academy for Management Sciences')}</small></span>
        </a>
        <nav className="public-sidebar-nav" aria-label={t('أقسام الصفحة', 'Page sections')}>
          {SECTIONS.map((id) => (
            <a key={id} href={`#${id}`} aria-current={current === id ? 'location' : undefined} onClick={() => { setCurrent(id); setOpen(false) }}>
              <Icon path={ICONS[id]} />
              <span>{labels[id]}</span>
            </a>
          ))}
          <a className="nav-audience" href="#organizations" onClick={() => setOpen(false)}>
            <Icon path={ICONS.consulting} />
            <span>{t('للمؤسسات', 'For organizations')}</span>
          </a>
        </nav>
        <div className="public-sidebar-actions">
          <a className="public-signin" href="#login" onClick={() => setOpen(false)}>{t('تسجيل الدخول', 'Sign in')}</a>
          <a className="public-signup" href="#signup" onClick={() => setOpen(false)}>{t('إنشاء حساب', 'Create account')}</a>
        </div>
        <img className="public-academy" src="/brand/sams-logo-192.jpg" width={44} height={44} alt={t('شعار أكاديمية السادات للعلوم الإدارية', 'Sadat Academy for Management Sciences logo')} />
      </aside>
    </>
  )
}
