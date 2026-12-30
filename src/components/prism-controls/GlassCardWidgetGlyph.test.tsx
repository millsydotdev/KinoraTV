// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { GlassCardWidgetGlyph } from './GlassCardWidgetGlyph'

it('keeps all four licensed Card widget glyph paths and stock SVG attributes exact', () => {
  const markup = renderToStaticMarkup(<>
    <GlassCardWidgetGlyph name="flame" size={16} />
    <GlassCardWidgetGlyph name="smartphone" size={14} />
    <GlassCardWidgetGlyph name="headphones" size={14} />
    <GlassCardWidgetGlyph name="smartwatch" size={14} />
  </>)
  const host = document.createElement('div')
  host.innerHTML = markup
  const icons = [...host.querySelectorAll<SVGSVGElement>('[data-card-widget-icon]')]
  expect(icons.map(icon => [icon.dataset.cardWidgetIcon, icon.getAttribute('viewBox'), icon.getAttribute('width'), icon.getAttribute('height')])).toEqual([
    ['flame', '0 0 24 24', '16', '16'],
    ['smartphone', '0 0 24 24', '14', '14'],
    ['headphones', '0 0 24 24', '14', '14'],
    ['smartwatch', '0 0 24 24', '14', '14'],
  ])
  expect(icons.map(icon => [icon.getAttribute('fill'), icon.getAttribute('stroke'), icon.getAttribute('stroke-width'), icon.getAttribute('stroke-linecap'), icon.getAttribute('stroke-linejoin'), icon.getAttribute('aria-hidden'), icon.getAttribute('focusable')])).toEqual([
    ['currentColor', 'currentColor', '1.5', 'round', 'round', 'true', 'false'],
    ['none', 'currentColor', '1.5', 'round', 'round', 'true', 'false'],
    ['none', 'currentColor', '1.5', 'round', 'round', 'true', 'false'],
    ['none', 'currentColor', '1.5', 'round', 'round', 'true', 'false'],
  ])
  expect(icons.map(icon => [...icon.querySelectorAll<SVGPathElement>('path')].map(path => path.getAttribute('d')))).toEqual([
    [
      'M12 21.25C16.1421 21.25 19.5 17.8669 19.5 13.6935C19.5 12.8913 19.5 12.089 19.2756 11.0606C19.1017 10.2635 19.0147 9.86498 18.7651 9.64636C18.5475 9.45581 18.3598 9.38913 18.0717 9.39998C17.7412 9.41242 17.1956 9.85347 16.1046 10.7356C16.0227 10.8018 15.9817 10.8349 15.7137 10.8321C15.5671 10.8306 15.2736 10.7004 15.1735 10.5925C14.9905 10.3952 14.9807 10.2443 14.9611 9.94242C14.7677 6.95746 13.8802 5.00687 12.9275 3.77389C12.393 3.08206 12.1257 2.73615 11.6196 2.75042C11.1135 2.7647 10.7283 3.32541 9.9578 4.44682C8.04184 7.23538 4.5 8.84241 4.5 13.6935C4.5 17.8669 7.85786 21.25 12 21.25Z',
      'M16 17.432C16 19.5407 14.2091 21.2501 12 21.2501C9.79086 21.2501 8 19.5407 8 17.432C8 16.3392 9.07446 14.8337 10.1096 13.6368C10.9149 12.7058 11.3175 12.2402 12 12.2402C12.6825 12.2402 13.0851 12.7058 13.8904 13.6368C14.9255 14.8337 16 16.3392 16 17.432Z',
    ],
    [
      'M13.4929 2.00049H10.4929C8.1359 2.00049 6.95739 2.00049 6.22515 2.73272C5.49292 3.46495 5.49292 4.64347 5.49292 7.00049V17.0005C5.49292 19.3575 5.49292 20.536 6.22515 21.2683C6.95739 22.0005 8.1359 22.0005 10.4929 22.0005H13.4929C15.8499 22.0005 17.0285 22.0005 17.7607 21.2683C18.4929 20.536 18.4929 19.3575 18.4929 17.0005V7.00049C18.4929 4.64347 18.4929 3.46495 17.7607 2.73272C17.0285 2.00049 15.8499 2.00049 13.4929 2.00049Z',
      'M13.9929 2.00049H9.99292L10.2165 2.4477C10.3859 2.78649 10.7322 3.00049 11.111 3.00049H12.8749C13.2537 3.00049 13.5999 2.78649 13.7693 2.4477L13.9929 2.00049Z',
    ],
    [
      'M20.0849 17C20.5849 15.5 21 13.4368 21 12C21 7.02944 16.9706 3 12 3C7.02944 3 3 7.02944 3 12C3 13.4368 3.41512 15.5 3.91512 17',
      'M8.97651 19.6043L7.23857 14.6127C7.05341 14.1466 6.4617 13.9131 5.97493 14.0297C4.46441 14.5333 3.6462 16.1718 4.14742 17.6895L4.58543 19.0158C5.08664 20.5334 6.71747 21.3555 8.22799 20.8519C8.68896 20.6556 9.10449 20.0897 8.97651 19.6043Z',
      'M15.0235 19.6043L16.7614 14.6127C16.9466 14.1466 17.5383 13.9131 18.0251 14.0297C19.5356 14.5333 20.3538 16.1718 19.8526 17.6895L19.4146 19.0158C18.9134 20.5334 17.2825 21.3555 15.772 20.8519C15.311 20.6556 14.8955 20.0897 15.0235 19.6043Z',
    ],
    [
      'M8 7.5C8 7.5 8.89734 5.92822 9.06196 4.01957C9.13851 3.13198 9.17678 2.68819 9.42636 2.43221C9.67594 2.17623 9.97701 2.14256 10.5792 2.07523C10.9774 2.03069 11.451 2 12 2C12.549 2 13.0226 2.03069 13.4208 2.07523C14.023 2.14256 14.3241 2.17623 14.5736 2.43221C14.8232 2.68819 14.8615 3.13198 14.938 4.01957C15.1027 5.92822 16 7.5 16 7.5',
      'M16 16.5C16 16.5 15.1027 18.0718 14.938 19.9804C14.8615 20.868 14.8232 21.3118 14.5736 21.5678C14.3241 21.8238 14.023 21.8574 13.4208 21.9248C13.0226 21.9693 12.549 22 12 22C11.451 22 10.9774 21.9693 10.5792 21.9248C9.97701 21.8574 9.67594 21.8238 9.42636 21.5678C9.17678 21.3118 9.13851 20.868 9.06196 19.9804C8.89734 18.0718 8 16.5 8 16.5',
    ],
  ])
  expect([...icons[3]!.querySelectorAll('circle')].map(circle => [circle.getAttribute('cx'), circle.getAttribute('cy'), circle.getAttribute('r')])).toEqual([['12', '12', '6']])
})
