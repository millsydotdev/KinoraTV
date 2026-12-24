// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import { DISCOVERED_RESOURCES } from '../data/discoveredResources'
import { ResourceDetailModal } from './ResourceDetailModal'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('ResourceDetailModal licence disclosure', () => {
  it.each([
    [undefined, 'Not specified'],
    ['Private account terms', 'Private account terms'],
  ])('reports supplied licence %s without assuming public rights', async (licence, expected) => {
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const noop = () => {}
    try {
      await act(async () => {
        root.render(
          <ResourceDetailModal
            resource={{ ...DISCOVERED_RESOURCES[0]!, licence }}
            inLibrary={false}
            isFavourite={false}
            userNotes=""
            onClose={noop}
            onToggleLibrary={noop}
            onToggleFavourite={noop}
            onSaveNotes={() => true}
          />,
        )
      })
      const row = Array.from(document.querySelectorAll('.res-detail-prop'))
        .find((el) => el.querySelector('.res-detail-prop-label')?.textContent === 'Licence / Terms')
      expect(row?.querySelector('.res-detail-prop-val')?.textContent).toBe(expected)
    } finally {
      await act(async () => { root.unmount() })
      host.remove()
    }
  })
})
