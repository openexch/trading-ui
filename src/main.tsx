// SPDX-License-Identifier: Apache-2.0
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router'

// Self-hosted: no request to a font service at runtime.
import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'

import './index.css'
import App from './App'
import { AuthProvider } from './auth/AuthContext'
import { BalancesProvider } from './hooks/useBalances'
import { initAnalytics, setStackVersion, EV, track } from './analytics'
import { STACK_VERSION } from './config'
import { getSession } from './auth/session'

// Analytics is a no-op unless VITE_POSTHOG_KEY was set at build time, and
// posthog-js is a dynamic import inside initAnalytics, so nothing here delays
// the first render.
setStackVersion(STACK_VERSION)
initAnalytics()
track(EV.app_open, { signed_in: getSession() !== null })

ReactDOM.createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <AuthProvider>
      <BalancesProvider>
        <App />
      </BalancesProvider>
    </AuthProvider>
  </BrowserRouter>
)
