import { createFileRoute, useRouterState } from '@tanstack/react-router'
import { useEffect } from 'react'
import Basic from '../../docs/demos/glass-tabs-basic'
import Icons from '../../docs/demos/glass-tabs-icons'
import Vertical from '../../docs/demos/glass-tabs-vertical'

// Temporary comparison entry point. The demos above are imported unchanged from
// the pinned official checkout; this wrapper only gives the hosted operator a
// fixed, named stage and deterministic theme/locale inputs.
export const Route = createFileRoute('/{-$locale}/capture-tabs-reference')({
  component: CaptureTabsReference,
})

function CaptureTabsReference() {
  const search = useRouterState({ select: state => state.location.searchStr })
  const params = new URLSearchParams(search)
  const variant = params.get('variant')
  const demo = variant === 'icons' ? <Icons /> : variant === 'vertical' ? <Vertical /> : <Basic />
  useEffect(() => {
    const theme = params.get('theme') === 'dark' ? 'dark' : 'light'
    document.documentElement.dataset.theme = theme
    document.documentElement.style.colorScheme = theme
    document.documentElement.lang = 'en'
  }, [])
  return <div style={{ minHeight: '100vh', width: '100%' }}>
    <main data-reference-stage data-reference-variant={variant || 'basic'}
      style={{ position: 'fixed', left: 'calc(50vw - 254.5px)', top: '406.53125px', width: '758px', height: '340px',
        background: 'var(--stage)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      {demo}
    </main>
    <style>{`@media(max-width:820px){main[data-reference-stage]{left:16px;top:406.53125px;width:calc(100vw - 32px);height:340px}}`}</style>
  </div>
}
