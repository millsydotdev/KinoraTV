import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { isSafeComicRaster } from '../lib/comicRaster'
import './PersonalPhotos.css'

const MAX_PHOTOS = 32
const MAX_PHOTO_BYTES = 8 * 1024 * 1024
const MAX_BATCH_BYTES = 48 * 1024 * 1024
const SLIDE_MS = 5000

interface Photo {
  name: string
  src: string
}

export function PersonalPhotos() {
  const picker = useRef<HTMLInputElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const viewer = useRef<HTMLDivElement>(null)
  const generation = useRef(0)
  const urls = useRef<Photo[]>([])
  const [photos, setPhotos] = useState<Photo[]>([])
  const [index, setIndex] = useState(0)
  const [failed, setFailed] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(false)
  const shown = photos[index]
  const viewing = photos.length > 0

  const clearUrls = () => {
    for (const photo of urls.current) URL.revokeObjectURL(photo.src)
    urls.current = []
  }

  useEffect(() => () => {
    generation.current++
    clearUrls()
  }, [])

  useEffect(() => {
    if (viewing) viewer.current?.focus({ preventScroll: true })
  }, [viewing])

  useEffect(() => {
    if (!playing) return
    if (document.hidden) {
      setPlaying(false)
      return
    }
    const pauseInBackground = () => { if (document.hidden) setPlaying(false) }
    document.addEventListener('visibilitychange', pauseInBackground)
    const timer = window.setTimeout(() => {
      if (index < photos.length - 1) {
        setFailed(false)
        setIndex(index + 1)
      } else setPlaying(false)
    }, SLIDE_MS)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', pauseInBackground)
    }
  }, [playing, index, photos.length])

  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const selected = Array.from(input.files ?? [])
    input.value = ''
    if (selected.length === 0) return
    if (selected.length > MAX_PHOTOS || selected.reduce((bytes, file) => bytes + file.size, 0) > MAX_BATCH_BYTES) {
      setNotice('Choose up to 32 photos and no more than 48 MiB in total.')
      return
    }
    const request = ++generation.current
    const files: File[] = []
    setLoading(true)
    setNotice('')
    for (const file of selected) {
      if (file.size === 0 || file.size > MAX_PHOTO_BYTES || !/\.(jpe?g|png)$/i.test(file.name)) continue
      try {
        if (isSafeComicRaster(new Uint8Array(await file.arrayBuffer()), file.name)) files.push(file)
      } catch {
        // Unreadable files do not prevent viewing valid photos in this selection.
      }
      if (request !== generation.current) return
    }
    if (request !== generation.current) return
    setLoading(false)
    const skipped = selected.length - files.length
    if (skipped > 0) {
      setNotice(files.length === 0
        ? 'No supported photos were opened. Choose readable PNG or JPEG photos under 8 MiB and 12 megapixels each.'
        : `${skipped} unsupported or unreadable ${skipped === 1 ? 'file' : 'files'} skipped.`)
    }
    if (!files.length) return
    clearUrls()
    const next = files.map((file) => ({
      name: file.name,
      // The raster header was checked against the extension. Never trust the
      // supplied MIME type, and do not send contents to a service.
      src: URL.createObjectURL(file.slice(0, file.size, /\.png$/i.test(file.name) ? 'image/png' : 'image/jpeg')),
    }))
    urls.current = next
    setPhotos(next)
    setIndex(0)
    setFailed(false)
    setPlaying(false)
  }

  const close = () => {
    if (!urls.current.length) return
    clearUrls()
    setPhotos([])
    setPlaying(false)
    setNotice('')
    requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }))
  }

  const move = (step: number) => {
    setPlaying(false)
    const next = Math.min(Math.max(index + step, 0), photos.length - 1)
    if (next !== index) {
      setFailed(false)
      setIndex(next)
    }
  }

  return (
    <section className="personal-photos" aria-labelledby="personal-photos-title">
      <div>
        <h2 className="section-title" id="personal-photos-title">Personal photos</h2>
        <p className="section-sub">View PNG or JPEG photos from this device. These photos aren’t uploaded or saved in Kinora.</p>
      </div>
      <input type="file" accept=".png,.jpg,.jpeg" multiple hidden ref={picker} onChange={(event) => void choose(event)} />
      <button type="button" className="btn btn-secondary" ref={opener} disabled={loading} onClick={() => picker.current?.click()}>
        <Icon name="folder" size={16} /> {loading ? 'Opening photos…' : 'Open photos'}
      </button>
      {!shown && notice && <p role="status">{notice}</p>}
      <Dialog open={viewing} onClose={close} title="Personal photos" wide>
        {shown && (
          <div ref={viewer} className="personal-photos-viewer" role="region" aria-label="Photo viewer" tabIndex={0} onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
            event.preventDefault()
            event.stopPropagation()
            move(event.key === 'ArrowLeft' ? -1 : 1)
          }}>
            <figure className="personal-photos-frame">
              {failed ? <p role="alert">This photo could not be displayed.</p> : <img key={shown.src} src={shown.src} alt={shown.name} onError={() => { setFailed(true); setPlaying(false) }} />}
              <figcaption><b>{shown.name}</b><span>{index + 1} of {photos.length}</span></figcaption>
            </figure>
            <div className="personal-photos-actions">
              <button type="button" className="btn btn-secondary" aria-disabled={index === 0} onClick={() => { if (index > 0) move(-1) }}>Previous photo</button>
              {photos.length > 1 && <button type="button" className="btn btn-secondary" onClick={() => {
                if (!playing && index === photos.length - 1) {
                  setFailed(false)
                  setIndex(0)
                }
                setPlaying(!playing)
              }}>{playing ? 'Pause slideshow' : 'Play slideshow'}</button>}
              <button type="button" className="btn btn-secondary" aria-disabled={index >= photos.length - 1} onClick={() => { if (index < photos.length - 1) move(1) }}>Next photo</button>
            </div>
            {!playing && <div className="sr-only" aria-live="polite">{`Photo ${index + 1} of ${photos.length}: ${shown.name}`}</div>}
            {notice && <p role="status">{notice}</p>}
          </div>
        )}
      </Dialog>
    </section>
  )
}
