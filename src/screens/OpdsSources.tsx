import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Dialog } from '../components/Dialog'
import { Button } from '../components/design-system/Button'
import { Icon } from '../components/Icon'
import { inNativeShell } from '../lib/native'
import { fetchOpdsCatalogue, type OpdsCatalogConfig } from '../lib/opds'
import { getOpdsCatalogs, removeOpdsCatalog, saveOpdsCatalog } from '../state/opdsCatalogs'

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

  useLayoutEffect(() => () => { generation.current++ }, [])
  useEffect(() => { if (focused) setShowForm(true) }, [focused])
  useEffect(() => {
    if (showForm && canManage && native) formInput.current?.focus()
    else if (focused) heading.current?.focus()
  }, [focused, showForm, canManage, native])

  async function connect(event: React.FormEvent) {
    event.preventDefault()
    if (busyRef.current || !canManage || !native) return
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
      if (token !== generation.current) return
      if (duplicate()) {
        setNotice({ error: true, text: 'This catalogue already exists. Browse it from its existing entry.' })
        return
      }
      const label = (name.trim() || feed.title || 'OPDS Catalogue').slice(0, 120)
      if (!saveOpdsCatalog({ id: 'opds-' + crypto.randomUUID(), name: label, url, lastValidatedAt: Date.now() })) {
        setNotice({ error: true, text: 'Catalogue read, but Kinora could not save this source. Nothing was added.' })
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
    if (!canManage || !remove || busyRef.current) return
    if (!removeOpdsCatalog(remove.id)) {
      setNotice({ error: true, text: 'Could not remove the catalogue. Saved settings and books have not been changed.' })
      return
    }
    setRemove(null)
    onChanged()
    setNotice({ text: 'Catalogue removed. Cached books and reading progress were kept.' })
  }

  return <section className="podcast-sources" aria-label="OPDS book catalogues">
    <div className="title-actions">
      <h2 ref={heading} tabIndex={-1}>OPDS book catalogues</h2>
      {canManage && native && !showForm && <button type="button" className="btn btn-secondary btn-small"
        onClick={() => setShowForm(true)}>Add OPDS catalogue</button>}
    </div>
    <p className="muted">Catalogue connections are shared on this device. Books and reading progress stay with their profile.</p>
    {catalogues.length > 0 && <ul className="podcast-sources-list">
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
        showForm && <form className="add-form" onSubmit={event => void connect(event)} aria-busy={busy}>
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
