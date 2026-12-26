import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Analytics } from '@vercel/analytics/react'
import { SpeedInsights } from '@vercel/speed-insights/react'
import './index.css'
import App from './App.tsx'

// The initial HTML may show a product preview. ProductPage manages the live tags after startup.
document.head.querySelectorAll<HTMLElement>('[data-store-default]').forEach(element => {
  const original = element.dataset.storeDefault ?? ''
  if (element instanceof HTMLTitleElement) element.textContent = original
  else element.setAttribute(element instanceof HTMLLinkElement ? 'href' : 'content', original)
  element.removeAttribute('data-store-default')
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <Analytics />
    <SpeedInsights />
  </StrictMode>,
)
