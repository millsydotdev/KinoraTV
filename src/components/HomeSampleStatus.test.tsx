import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { HomeSampleStatus } from './HomeSampleStatus'

it('renders one real sample label without a decorative widget', () => {
  const markup = renderToStaticMarkup(<HomeSampleStatus />)
  expect(markup.match(/Sample titles and schedules/g)).toHaveLength(1)
  expect(markup).not.toMatch(/<canvas|aria-hidden/)
})
