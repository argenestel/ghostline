import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/instrument-sans'
import './brand.css'
import Root from './Root'
import { initAnalytics } from './analytics'

initAnalytics()
createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>)
