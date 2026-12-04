import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/instrument-sans'
import './brand.css'
import Root from './Root'

createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>)
