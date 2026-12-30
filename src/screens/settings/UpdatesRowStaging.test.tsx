// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../../components/Toast'
import { STAGING_UPDATES_DISABLED_MESSAGE } from '../../state/updater'
import { UpdatesRow } from './SettingsSystemSections'

const runtime = vi.hoisted(() => ({ staging: false, native: true }))

vi.mock('../../lib/native', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/native')>()
  return {
    ...actual,
    isStaging: () => runtime.staging,
    inNativeShell: () => runtime.native,
  }
})

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement | null = null
let root: Root | null = null

async function mountUpdatesRow() {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(<ToastProvider><UpdatesRow /></ToastProvider>)
  })
}

beforeEach(() => {
  runtime.staging = false
  runtime.native = true
})

afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  root = null
  host?.remove()
  host = null
  document.body.replaceChildren()
})

describe('staging updater Settings row', () => {
  it('shows the honest disabled reason and hides every updater action in staging', async () => {
    runtime.staging = true
    await mountUpdatesRow()

    expect(document.querySelector('[role="status"]')?.textContent).toBe(STAGING_UPDATES_DISABLED_MESSAGE)
    expect(document.querySelector('button')).toBeNull()
    expect(document.querySelector('select')).toBeNull()
    expect(document.querySelector('input[type="checkbox"]')).toBeNull()
  })

  it('keeps production updater controls available', async () => {
    await mountUpdatesRow()

    expect(Array.from(document.querySelectorAll('button')).some((button) => button.textContent?.includes('Check for updates'))).toBe(true)
    expect(document.querySelector('[role="status"]')?.textContent).not.toBe(STAGING_UPDATES_DISABLED_MESSAGE)
  })
})
