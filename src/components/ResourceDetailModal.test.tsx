// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DISCOVERED_RESOURCES } from '../data/discoveredResources'
import { ResourceDetailModal } from './ResourceDetailModal'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
async function mount(onVerifyNow: (id: string) => void | Promise<void>) {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(
    <ResourceDetailModal
      resource={DISCOVERED_RESOURCES[0]!}
      inLibrary={false}
      isFavourite={false}
      userNotes=""
      onClose={() => {}}
      onToggleLibrary={() => {}}
      onToggleFavourite={() => {}}
      onSaveNotes={() => {}}
      onVerifyNow={onVerifyNow}
    />,
  ))
}

afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  root = null
  document.body.replaceChildren()
})

describe('ResourceDetailModal availability checks', () => {
  it('stays pending until the actual check completes', async () => {
    let resolve!: () => void
    const check = vi.fn(() => new Promise<void>((done) => { resolve = done }))
    await mount(check)
    const button = [...document.querySelectorAll('button')].find((item) => item.textContent?.includes('Check Availability'))!

    await act(async () => button.click())
    expect(button.disabled).toBe(true)
    expect(button.textContent).toContain('Checking...')
    expect(check).toHaveBeenCalledWith(DISCOVERED_RESOURCES[0]!.id)

    await act(async () => resolve())
    expect(button.disabled).toBe(false)
    expect(button.textContent).toContain('Check Availability')
  })

  it('shows a retryable error when the check rejects', async () => {
    await mount(async () => { throw new Error('private endpoint detail') })
    const button = [...document.querySelectorAll('button')].find((item) => item.textContent?.includes('Check Availability'))!

    await act(async () => button.click())
    expect(await document.querySelector('[role="alert"]')?.textContent).toBe('Availability check failed. Try again.')
    expect(button.disabled).toBe(false)
  })
})
