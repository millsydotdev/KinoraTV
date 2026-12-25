import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Dialog } from '../components/Dialog'
import { Button } from '../components/design-system/Button'
import { Icon } from '../components/Icon'
import { inNativeShell } from '../lib/native'
import { fetchOpdsCatalogue, type OpdsCatalogConfig } from '../lib/opds'
import { getOpdsCatalogs, removeOpdsCatalog, saveOpdsCatalog, readOpdsCatalogReceipt, recoverOpdsCatalogDefaults, type OpdsCatalogReceipt } from '../state/opdsCatalogs'
import { useOpdsCatalogReceipt } from '../state/useOpdsCatalogReceipt'
import { useProfiles,isProfileStoreMutationAllowed } from '../state/profiles'

function catalogueAddress(input: string): string | null {
  try {
    const address = new URL(input.trim())
    if (!['https:', 'http:'].includes(address.protocol) || address.username || address.password) return null
    address.hash = ''
    return address.href
  } catch {
    return null
  }
}

export function configuredOpdsCatalogs(catalogues: OpdsCatalogConfig[]): OpdsCatalogConfig[] {
  return catalogues.filter((item) => item && !item.isDefault && typeof item.id === 'string' && Boolean(item.id) &&
    typeof item.name === 'string' && typeof item.url === 'string' && Boolean(catalogueAddress(item.url)))
}

/** Shared on this device; copying a catalogue's link never exposes its source address. */
export function OpdsSources({ catalogues, focused, canManage, onChanged, onConnected }: {
  catalogues: OpdsCatalogConfig[]
  focused: boolean
  canManage: boolean
  onChanged: () => void
  onConnected?: () => void
}) {
  const inputId = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const formInput = useRef<HTMLInputElement>(null)
  const generation = useRef(0)
  const busyRef = useRef(false)
  const [name, setName] = useState('')
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [showForm, setShowForm] = useState(focused)
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)
  const [remove, setRemove] = useState<OpdsCatalogConfig | null>(null)
  const native = inNativeShell()
  const {receipt,refresh:reloadReceipt}=useOpdsCatalogReceipt()
  const managing=useRef(canManage)
  managing.current=canManage
  const {getProfileOwnershipSnapshot}=useProfiles()
  const renderedOwner=getProfileOwnershipSnapshot()
  const ownerCurrent=()=>{
    const current=getProfileOwnershipSnapshot()
    return Boolean(managing.current&&renderedOwner&&current?.profileId===renderedOwner.profileId&&current.epoch===renderedOwner.epoch&&isProfileStoreMutationAllowed())
  }
  const [recovery,setRecovery]=useState<OpdsCatalogReceipt|null>(null)

  useLayoutEffect(() => () => { generation.current++ }, [])
  useEffect(() => { if (focused) setShowForm(true) }, [focused])
  useEffect(() => {
    if (showForm && canManage && native) formInput.current?.focus()
    else if (focused) heading.current?.focus()
  }, [focused, showForm, canManage, native])

  async function connect(event: React.FormEvent) {
    event.preventDefault()
    if (busyRef.current || !ownerCurrent() || !native) return
    const expected=readOpdsCatalogReceipt()
    if(expected.status!=='ready'){setNotice({error:true,text:'The catalogue source index could not be verified. Recheck before connecting another source.'});return}
    const url = catalogueAddress(input)
    if (!url) {
      setNotice({ error: true, text: 'Enter a public HTTP or HTTPS catalogue address without sign-in details.' })
      return
    }
    const duplicate = () => getOpdsCatalogs().some((item) => item && typeof item.url === 'string' && catalogueAddress(item.url) === url)
    if (duplicate()) {
      setNotice({ error: true, text: 'This catalogue already exists. Browse it from its existing entry.' })
      return
    }
    const token = ++generation.current
    busyRef.current = true
    setBusy(true)
    setNotice(null)
    try {
      const feed = await fetchOpdsCatalogue(url)
      if (token !== generation.current || !ownerCurrent()) return
      if (duplicate()) {
        setNotice({ error: true, text: 'This catalogue already exists. Browse it from its existing entry.' })
        return
      }
      const label = (name.trim() || feed.title || 'OPDS Catalogue').slice(0, 120)
      if (!saveOpdsCatalog({ id: 'opds-' + crypto.randomUUID(), name: label, url, lastValidatedAt: Date.now() },expected)) {
        reloadReceipt()
        setNotice({ error: true, text: 'Catalogue read, but Kinora could not confirm saving this source. Recheck saved catalogues before retrying.' })
        return
      }
      setInput('')
      setName('')
      onChanged()
      onConnected?.()
      setNotice({ text: 'Catalogue connected. Editions have not been downloaded or opened.' })
    } catch (error) {
      if (token === generation.current) {
        const message = error instanceof Error ? error.message : ''
        const text = message.startsWith('Access to this catalogue')
          ? 'This catalogue requires permission. Signed-in OPDS catalogues are not supported.'
          : message.startsWith('The request for this catalogue timed out')
            ? 'The catalogue request timed out. Try again.'
            : message.startsWith('Failed to parse OPDS catalogue:')
              ? 'The address did not return a readable OPDS catalogue.'
              : 'Could not verify this OPDS catalogue. Check the address and public access.'
        setNotice({ error: true, text: `${text} Nothing was added.` })
      }
    } finally {
      if (token === generation.current) {
        busyRef.current = false
        setBusy(false)
      }
    }
  }

  const dismissRemoval = () => { setRemove(null); setNotice(null) }

  function removeCatalogue() {
    if (!ownerCurrent() || !remove || busyRef.current) return
    if (!removeOpdsCatalog(remove.id,remove.url)) {
      reloadReceipt()
      setNotice({ error: true, text: 'Could not confirm removing the catalogue. Recheck saved settings before retrying. Saved books were not changed.' })
      return
    }
    setRemove(null)
    onChanged()
    setNotice({ text: 'Catalogue removed. Cached books and reading progress were kept.' })
  }
  function recover(){
    if(!ownerCurrent()||!recovery||busyRef.current)return
    const result=recoverOpdsCatalogDefaults(recovery)
    reloadReceipt();onChanged()
    setRecovery(null)
    setNotice(result==='saved'?{text:'Default catalogue settings restored. Previous unreadable settings were retained locally; saved books and progress were kept.'}:
      {error:true,text:'Could not confirm restoring default catalogue settings. Recheck the source index before retrying.'})
  }

  return <section className="podcast-sources" aria-label="OPDS book catalogues">
    <div className="title-actions">
      <h2 ref={heading} tabIndex={-1}>OPDS book catalogues</h2>
      {canManage && native && receipt.status==='ready' && !showForm && <button type="button" className="btn btn-secondary btn-small"
        onClick={() => setShowForm(true)}>Add OPDS catalogue</button>}
    </div>
    <p className="muted">Catalogue connections are shared on this device. Books and reading progress stay with their profile.</p>
    {canManage&&receipt.status!=='ready'&&<div role="alert">
      <p>Saved OPDS catalogue settings could not be verified. No saved catalogue count or default restoration is assumed.</p>
      <button type="button" className="btn btn-secondary btn-small" onClick={reloadReceipt}>Retry OPDS source index</button>
      {receipt.status==='corrupt'&&<button type="button" className="btn btn-secondary btn-small" onClick={()=>{setNotice(null);setRecovery(receipt)}}>Recover default catalogues</button>}
    </div>}
    {receipt.status==='ready'&&catalogues.length > 0 && <ul className="podcast-sources-list">
      {catalogues.map(catalogue => <li key={catalogue.id}>
        <div>
          <h3>{catalogue.name}</h3>
          <p className="muted">{Number.isFinite(catalogue.lastValidatedAt) && (catalogue.lastValidatedAt ?? 0) > 0
            ? `Last read: ${new Date(catalogue.lastValidatedAt!).toLocaleString()}` : 'Catalogue has not been verified.'}</p>
        </div>
        <div className="title-actions">
          {native && <Link to={'/books?' + new URLSearchParams({ catalogue: catalogue.id }).toString()}
            className="btn btn-secondary btn-small" aria-label={`Browse ${catalogue.name}`}>Browse in Books</Link>}
          {canManage && <button type="button" className="btn btn-secondary btn-small" disabled={busy}
            aria-label={`Remove ${catalogue.name}`} onClick={() => { setNotice(null); setRemove(catalogue) }}>Remove</button>}
        </div>
      </li>)}
    </ul>}
    {!canManage ? <p className="muted">Only an unrestricted profile can change shared catalogue connections.</p>
      : !native ? <p className="muted">Connect and browse OPDS catalogues using the Kinora desktop app.</p> :
        receipt.status==='ready'&&showForm && <form className="add-form" onSubmit={event => void connect(event)} aria-busy={busy}>
          <label className="field">
            <span>Catalogue name (optional)</span>
            <input className="input" value={name} maxLength={120} disabled={busy} onChange={event => setName(event.target.value)} />
          </label>
          <label className="field" htmlFor={inputId}>
            <span>Public OPDS catalogue address</span>
            <input className="input" id={inputId} ref={formInput} value={input} maxLength={2048} disabled={busy}
              onChange={event => setInput(event.target.value)} required />
          </label>
          <button type="submit" className="btn btn-primary btn-small" disabled={busy}>
            <Icon name="library" size={16} />{busy ? 'Checking catalogue…' : 'Connect catalogue'}
          </button>
        </form>}
    {notice && !remove && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
    <Dialog open={Boolean(recovery)} onClose={()=>setRecovery(null)} title="Recover default OPDS catalogues?" footer={recovery&&<>
      <Button variant="secondary" size="large" data-dialog-initial-focus onClick={()=>setRecovery(null)}>Cancel</Button>
      <Button variant="destructive" size="large" className="opds-recovery-confirm" disabled={!canManage} onClick={recover}>Restore defaults and retain previous settings</Button>
    </>}>
      {recovery&&<p>Restore only the built-in catalogue list? The exact previous unreadable settings will be kept locally in a separate recovery copy. Existing books, downloads and reading progress will not be changed. If a previous different recovery copy exists, Kinora refuses to overwrite it.</p>}
    </Dialog>
    <Dialog open={Boolean(remove)} onClose={dismissRemoval} title="Remove OPDS catalogue?" footer={remove && <>
      <Button variant="secondary" size="large" data-dialog-initial-focus onClick={dismissRemoval}>Cancel</Button>
      <Button variant="destructive" size="large" onClick={removeCatalogue}>Remove catalogue</Button>
    </>}>
      {remove && <>
        <p>Remove {remove.name} from this device? Downloaded books and reading progress are kept.</p>
        {notice?.error && <p role="alert">{notice.text}</p>}
      </>}
    </Dialog>
  </section>
}
