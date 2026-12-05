import React from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/hanken-grotesk'
import '@fontsource-variable/outfit'
import '@kinora/styles/global.css'
import '@kinora/components/design-system/design-system.css'
import './styles.css'
import { App } from './App.jsx'

createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>)
