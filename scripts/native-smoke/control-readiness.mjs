// Browser-side readiness predicate shared by the real native 090 operator.
// This is only DOM eligibility; actual WebDriver stable hit and trusted
// pointer remain mandatory, then the native queue/byte receipts decide success.
export function ownedControlReadySource(selector, expectedText = null, expectedEpisode = null) {
  return `(() => {const rows=[...document.querySelectorAll(${JSON.stringify(selector)})],e=rows.length===1?rows[0]:null,text=${JSON.stringify(expectedText)},episode=${JSON.stringify(expectedEpisode)};return !!e&&(text===null||e.textContent.trim()===text)&&(episode===null||e.closest('.podcast-episode-card')?.querySelector('.podcast-episode-title')?.textContent.trim()===episode)&&!e.matches(':disabled')&&e.getAttribute('aria-disabled')!=='true'})()`
}

// The generic native operator retains its button/summary contract. Only the
// explicitly opted-in actual compact audio range can use the same stable
// full-hit/trusted native pointer path, never an arbitrary role="slider".
export const nativeControlActionableSource = `((e,options)=>{
  const admitted=options.nativeRange===true
    ?e.matches('input[type="range"][data-native-range-keys="true"][aria-label="Seek audio position"]:not(:disabled)')&&e.type==='range'&&!!e.closest('.audio-player-bar[aria-label="Audio Playback Bar"]')
    :e.matches('button:not(:disabled),summary');
  return admitted&&e.getAttribute('aria-disabled')!=='true'&&!e.closest('[inert],[hidden],[aria-hidden="true"]')
})`
