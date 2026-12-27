import { createFileRoute, useRouterState } from '@tanstack/react-router'
import { useEffect } from 'react'
import Basic from '../../docs/demos/glass-tab-bar-basic'
import Lens from '../../docs/demos/glass-tab-bar-lens'

// Comparison harness only: the actual demo modules above are unchanged imports
// from the pinned reference checkout. No upstream runtime is copied to Kinora.
export const Route = createFileRoute('/{-$locale}/capture-tab-bar-reference')({
  component: CaptureTabBarReference,
})

function CaptureTabBarReference() {
  const search = useRouterState({ select: state => state.location.searchStr })
  const params = new URLSearchParams(search)
  const variant = params.get('variant') === 'lens' ? 'lens' : 'basic'
  useEffect(() => {
    const theme = params.get('theme') === 'dark' ? 'dark' : 'light'
    document.documentElement.dataset.theme = theme
    document.documentElement.style.colorScheme = theme
    document.documentElement.lang = 'en'
  }, [])
  return <main data-tabbar-reference="" data-tabbar-variant={variant}>
    {variant === 'lens' ? <Lens /> : <Basic />}
    <style>{`
      [data-tabbar-reference]{position:fixed;inset-inline-start:calc(50vw - 254.5px);inset-block-start:406.53125px;box-sizing:border-box;display:grid;place-items:center;inline-size:758px;block-size:360px;overflow:visible;background:var(--stage)}
      @media(max-width:820px){[data-tabbar-reference]{inset-inline-start:16px;inline-size:calc(100vw - 32px)}}
    `}</style>
  </main>
}
