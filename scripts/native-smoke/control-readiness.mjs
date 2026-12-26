// Browser-side readiness predicate shared by the real native 090 operator.
// This is only DOM eligibility; actual WebDriver stable hit and trusted
// pointer remain mandatory, then the native queue/byte receipts decide success.
export function ownedControlReadySource(selector, expectedText = null, expectedEpisode = null) {
  return `(() => {const rows=[...document.querySelectorAll(${JSON.stringify(selector)})],e=rows.length===1?rows[0]:null,text=${JSON.stringify(expectedText)},episode=${JSON.stringify(expectedEpisode)};return !!e&&(text===null||e.textContent.trim()===text)&&(episode===null||e.closest('.podcast-episode-card')?.querySelector('.podcast-episode-title')?.textContent.trim()===episode)&&!e.matches(':disabled')&&e.getAttribute('aria-disabled')!=='true'})()`
}
