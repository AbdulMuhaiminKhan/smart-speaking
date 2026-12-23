import { StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

let note: ReactNode = null
if (import.meta.env.MODE === 'demo') {
  const { startDemo } = await import('./demo/server')
  const { DemoNote } = await import('./demo/DemoNote')
  startDemo()
  note = <DemoNote />
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {note}
    <App />
  </StrictMode>,
)
