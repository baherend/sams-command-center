import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { LanguageProvider } from './i18n'
import { HeaderControlsProvider } from './headerControls'
import './styles.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <LanguageProvider>
      <HeaderControlsProvider>
        <App />
      </HeaderControlsProvider>
    </LanguageProvider>
  </React.StrictMode>,
)