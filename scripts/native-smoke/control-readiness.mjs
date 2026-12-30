// Browser-side readiness predicate shared by the real native 090 operator.
// This is only DOM eligibility; actual WebDriver stable hit and trusted
// pointer remain mandatory, then the native queue/byte receipts decide success.
export function ownedControlReadySource(selector, expectedText = null, expectedEpisode = null) {
  return `(() => {const rows=[...document.querySelectorAll(${JSON.stringify(selector)})],e=rows.length===1?rows[0]:null,text=${JSON.stringify(expectedText)},episode=${JSON.stringify(expectedEpisode)};return !!e&&(text===null||e.textContent.trim()===text)&&(episode===null||e.closest('.podcast-episode-card')?.querySelector('.podcast-episode-title')?.textContent.trim()===episode)&&!e.matches(':disabled')&&e.getAttribute('aria-disabled')!=='true'})()`
}

// The generic native operator retains its button/summary contract. Two exact
// per-call opt-ins admit the compact audio seek range or the Sources refresh
// schedule select; never an arbitrary slider or select.
export const nativeControlActionableSource = `((e,options)=>{
  const ordinary=e.matches('button:not(:disabled),summary');
  const audioRange=e.matches('input[type="range"][data-native-range-keys="true"][aria-label="Seek audio position"]:not(:disabled)')&&e.type==='range'&&!!e.closest('.audio-player-bar[aria-label="Audio Playback Bar"]');
  const refreshSelect=options.nativeRefreshSelect===true&&options.route==='/settings/sources'&&e.matches('select[aria-label="Automatic refresh schedule"]:not(:disabled)');
  const admitted=options.nativeRange===true?audioRange:ordinary||refreshSelect;
  return admitted&&e.getAttribute('aria-disabled')!=='true'&&!e.closest('[inert],[hidden],[aria-hidden="true"]')
})`

// Polling must wait until the visible control, active store, and exact
// profile-persisted value all agree. A partial receipt is not success.
export const sourceRefreshPreferenceReceiptSource = `((control,store,persisted)=>{
  const receipt={controlMatches:control==='manual',storeMatches:store==='manual',persistedMatches:persisted==='manual'};
  return receipt.controlMatches&&receipt.storeMatches&&receipt.persistedMatches?receipt:null
})`
