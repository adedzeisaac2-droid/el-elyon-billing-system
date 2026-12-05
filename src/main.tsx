import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import { App } from './App'
import { AuthProvider } from './context/AuthContext'
import { SettingsProvider } from './context/SettingsContext'
import { ToastProvider } from './context/ToastContext'
import { initTheme } from './lib/theme'
import './styles/global.css'
import './styles/layout.css'

// Apply theme before render to avoid a flash (preference only; no user data).
initTheme()

// HashRouter keeps deep links working on GitHub Pages, which does not have a
// server-side SPA fallback.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <ToastProvider>
        <SettingsProvider>
          <AuthProvider>
            <App />
          </AuthProvider>
        </SettingsProvider>
      </ToastProvider>
    </HashRouter>
  </StrictMode>
)
