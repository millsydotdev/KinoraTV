import { createRoot } from 'react-dom/client'
import Basic from './docs/demos/glass-tab-bar-basic'
import Lens from './docs/demos/glass-tab-bar-lens'
import './styles.css'

// Disposable comparison entry in the pinned reference checkout only.
// The genuine demo/component/engine sources remain unmodified imports.
// No docs layout, analytics, router, footer or external font stylesheet.
const params = new URLSearchParams(location.search)
const variant = params.get('variant') === 'lens' ? 'lens' : 'basic'
const theme = params.get('theme') === 'dark' ? 'dark' : 'light'
document.documentElement.dataset.theme = theme
document.documentElement.style.colorScheme = theme
document.documentElement.lang = 'en'
const root = document.getElementById('root')
if (!root) throw new Error('Missing reference capture root')
createRoot(root).render(<main data-tabbar-reference="" data-tabbar-variant={variant}>
  {variant === 'lens' ? <Lens /> : <Basic />}
  <style>{`
    @font-face{font-family:Geist;src:url('/parity-fonts/geist-latin-variable.woff2') format('woff2');font-weight:100 900;font-style:normal;font-display:swap}
    html,body,#root{margin:0;min-height:100vh;background:var(--stage)}
    #root{display:grid;place-items:center}
    [data-tabbar-reference]{box-sizing:border-box;display:grid;place-items:center;inline-size:min(758px,100%);block-size:360px;overflow:visible;background:var(--stage)}
  `}</style>
</main>)
