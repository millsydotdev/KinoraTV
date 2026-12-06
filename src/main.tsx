import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/hanken-grotesk'
import '@fontsource-variable/outfit'
import './styles/global.css'
import './styles/presentation.css'
import { App } from './App'
import { initializePodcastStorage } from './state/podcastSubscriptions'

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root element')
void initializePodcastStorage().finally(() => {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
})
