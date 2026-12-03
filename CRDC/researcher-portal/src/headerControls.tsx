import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react'
import ThemeToggle from './ThemeToggle'
import { LanguageToggle } from './i18n'

const EmbedContext = createContext<(embedded: boolean) => void>(() => {})

/** Global top strip with the language and theme toggles; hidden while a page header carries them. */
export function HeaderControlsProvider({ children }: { children: ReactNode }) {
  const [embedded, setEmbedded] = useState(false)
  return (
    <EmbedContext.Provider value={setEmbedded}>
      {!embedded && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '0.6rem', padding: '0.65rem 1.25rem 0', maxWidth: '1240px', margin: '0 auto' }}>
          <LanguageToggle />
          <ThemeToggle />
        </div>
      )}
      {children}
    </EmbedContext.Provider>
  )
}

/** Language and theme toggles for inside a page header. */
export function HeaderControls() {
  const setEmbedded = useContext(EmbedContext)
  useLayoutEffect(() => {
    setEmbedded(true)
    return () => setEmbedded(false)
  }, [setEmbedded])
  return (
    <div className="header-controls">
      <LanguageToggle />
      <ThemeToggle />
    </div>
  )
}