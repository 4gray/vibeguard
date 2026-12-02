import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import '@fontsource/geist/400.css'
import '@fontsource/geist/500.css'
import '@fontsource/geist/600.css'
import '@fontsource/geist/700.css'
import '@fontsource/geist-mono/400.css'
import '@fontsource/geist-mono/500.css'
import './styles.css'
import './shell.css'
import { App } from './App'
import { language } from './i18n'
import { startTheme } from './lib/theme'

document.documentElement.lang = language
// the agent answers in the UI language: keep main in sync with what this window shows
void window.vibe.setLanguage(language).catch(() => undefined)
// paint the stored theme before React renders anything
startTheme((a) => window.vibe.setAppearance(a))

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: true, retry: 1 } }
})

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>
)
