import { useTrackedDownloadAdmission } from './useTrackedDownloadAdmission'
import { DownloadAdmissionBusyError } from '../lib/downloadAdmission'
/**
 * OPDS Catalogue Browser Modal for Kinora.
 *
 * Browses open publication catalogues (Project Gutenberg, Standard Ebooks),
 * subsections, publication covers, and acquisition formats.
 *
 * Strictly adheres to the zero em-dash typography standard.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { Art } from './ui'
import { useToast } from './Toast'
import { useProfiles } from '../state/profiles'
import { useProfileFeedbackOwner } from '../lib/useProfileFeedbackOwner'
import {
  fetchOpdsCatalogue,
  buildOpdsSearchUrl,
  classifyEbookFormat,
  opdsAcquisitionNotice,
  opdsRequestNotice,
  type OpdsCatalogConfig,
  type OpdsEntry,
  type OpdsFeedResult,
} from '../lib/opds'
import { getOpdsCatalogs, markOpdsCatalogValidated, OPDS_CATALOGS_STORAGE_KEY, OPDS_CATALOG_CHANGED } from '../state/opdsCatalogs'
import { inNativeShell, type DownloadItem } from '../lib/native'
import type { ParsedBook } from '../lib/bookParser'
import { readOpdsTextEdition, type OpdsEditionSource } from '../lib/opds/textEdition'
import './OpdsCatalogModal.css'

export interface OpdsCatalogModalProps {
  open: boolean
  onClose: () => void
  onCatalogConnected?: () => void
  initialCatalogUrl?: string
  initialCatalogId?:string
  onOpenBook?: (book: ParsedBook, sourceFile?: File, catalogueName?: string) => void
  onDownloadStarted?: (entry: OpdsEntry, download: DownloadItem) => void
  manageSourcesLink?: React.ReactNode
}

export function OpdsCatalogModal({ open, onClose, initialCatalogUrl, initialCatalogId, onCatalogConnected, onOpenBook, onDownloadStarted, manageSourcesLink }: OpdsCatalogModalProps) {
  const startDownload = useTrackedDownloadAdmission()
  const toast = useToast()
  const profiles=useProfiles()
  const captureFeedbackOwner=useProfileFeedbackOwner()
  const profileEpoch=profiles.getProfileOwnershipSnapshot()?.epoch??null
  const [catalogs,setCatalogs] = useState<OpdsCatalogConfig[]>(() => getOpdsCatalogs())
  const openRef=useRef(open)
  openRef.current=open
  type OwnedEditionSource=OpdsEditionSource&{catalogueId?:string}
  const scopeFor=(url:string,catalogId?:string):OwnedEditionSource=>{
    const matches=getOpdsCatalogs().filter(item=>item?.url===url&&(!catalogId||item.id===catalogId))
    return {url,label:matches.length===1?matches[0]!.name:'OPDS Catalogue',catalogueId:matches.length===1?matches[0]!.id:undefined}
  }
  const scopeCurrent=(scope:OwnedEditionSource)=>{
    const matches=getOpdsCatalogs().filter(item=>item?.id===scope.catalogueId||item?.url===scope.url)
    return Boolean(scope.catalogueId&&matches.length===1&&matches[0]?.id===scope.catalogueId&&matches[0]?.url===scope.url)
  }
  const [currentUrl, setCurrentUrl] = useState<string>(
    initialCatalogUrl || catalogs[0]?.url || 'https://standardebooks.org/opds/all',
  )
  const [editionSource, setEditionSource] = useState(() => scopeFor(currentUrl,initialCatalogId))
  const [history, setHistory] = useState<Array<{ url: string; editionSource: OwnedEditionSource }>>([])
  const [feedResult, setFeedResult] = useState<OpdsFeedResult | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [feedLoadError, setFeedLoadError] = useState<string | null>(null)
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [acquiringHref, setAcquiringHref] = useState<string | null>(null)
  const [acquisitionError, setAcquisitionError] = useState<{ message: string; retry: () => void } | null>(null)
  const acquisitionInFlightRef = useRef<symbol|null>(null)
  const retireAcquisition=()=>{acquisitionInFlightRef.current=null;setAcquiringHref(null);setAcquisitionError(null)}
  useLayoutEffect(()=>{
    retireAcquisition()
    return ()=>{acquisitionInFlightRef.current=null}
  },[open,profiles.activeProfile.id,profiles.activeProfile.createdAt,profileEpoch])
  const feedRequestGenerationRef = useRef(0)
  const requestClose=()=>{openRef.current=false;feedRequestGenerationRef.current++;retireAcquisition();onClose()}
  const failedHistoryActionRef = useRef<'push' | 'pop' | 'keep'>('keep')
  const failedCatalogIdRef = useRef<string | undefined>(undefined)
  const failedEditionSourceRef = useRef<OwnedEditionSource | undefined>(undefined)

  const loadFeed = async (url: string, historyAction: 'push' | 'pop' | 'keep' = 'push', catalogId?: string, scopeOverride?: OwnedEditionSource): Promise<boolean> => {
    const generation = ++feedRequestGenerationRef.current
    retireAcquisition()
    const scope = scopeOverride ?? (catalogId ? scopeFor(url,catalogId) : editionSource)
    const current=()=>openRef.current&&generation===feedRequestGenerationRef.current&&scopeCurrent(scope)
    if(!current()){
      setFeedResult(null);setFeedLoadError('This catalogue is no longer configured. Open its current entry in Sources.');setFailedUrl(null);setIsLoading(false)
      return false
    }
    setIsLoading(true)
    setFeedLoadError(null)
    setAcquisitionError(null)
    setFailedUrl(null)
    try {
      const res = await fetchOpdsCatalogue(url)
      if (!current()) {
        if(openRef.current&&generation===feedRequestGenerationRef.current){setFeedResult(null);setFeedLoadError('This catalogue is no longer configured. Open its current entry in Sources.');setFailedUrl(null)}
        return false
      }
      if (catalogId) {
        const catalog = getOpdsCatalogs().find((item) => item.id === catalogId&&item.url===scope.url)
        if (catalog && !catalog.isDefault) {
          if (!markOpdsCatalogValidated(catalogId,Date.now(),scope.url)) throw new Error('Catalogue loaded, but Kinora could not save its verified status.')
          if(!current())return false
          onCatalogConnected?.()
        }
      }
      if (historyAction === 'push' && currentUrl && currentUrl !== url) {
        setHistory((prev) => [...prev, { url: currentUrl, editionSource }])
      } else if (historyAction === 'pop') {
        setHistory((prev) => prev.slice(0, -1))
      }
      failedHistoryActionRef.current = 'keep'
      failedCatalogIdRef.current = undefined
      setCurrentUrl(url)
      setEditionSource(scope)
      setFeedResult(res)
      return true
    } catch (error) {
      if (!current()) return false
      const message = error instanceof Error ? error.message : ''
      setFeedLoadError(
        message.includes('Authenticated OPDS catalogues are not supported')
          ? 'Authenticated OPDS catalogues are not supported in this build. Use a public catalogue.'
          : message.startsWith('Access to this catalogue') || message.startsWith('The request for this catalogue timed out')
            ? message
            : message.startsWith('Failed to parse OPDS catalogue:')
            ? 'Kinora could not read this catalogue response. Check that the address points to an OPDS feed.'
            : message.startsWith('Could not reach OPDS catalogue:')
              ? 'Kinora could not reach this catalogue. Check the address or connection.'
              : message.startsWith('Catalogue loaded, but Kinora could not save its verified status')
                ? 'Catalogue loaded, but Kinora could not save its verified status. Check available storage and retry.'
                : 'Could not load this catalogue page. Check the address or connection.',
      )
      setFailedUrl(url)
      failedHistoryActionRef.current = historyAction
      failedCatalogIdRef.current = catalogId
      failedEditionSourceRef.current = scope
      return false
    } finally {
      if (generation === feedRequestGenerationRef.current) setIsLoading(false)
    }
  }

  const currentEdition=useRef(editionSource)
  currentEdition.current=editionSource
  useLayoutEffect(()=>{
    if(!open)return
    const retire=(event:Event)=>{
      const storageEvent=event.type==='storage'?event as StorageEvent:null
      if(storageEvent&&storageEvent.key!==null&&storageEvent.key!==OPDS_CATALOGS_STORAGE_KEY)return
      setCatalogs(getOpdsCatalogs())
      const scope=currentEdition.current
      const includesExact=(raw:string|null)=>{
        if(raw===null)return catalogs.some(item=>item.isDefault&&item.id===scope.catalogueId&&item.url===scope.url)
        try{
          const parsed:unknown=JSON.parse(raw)
          if(!Array.isArray(parsed))return false
          const matches=parsed.filter(item=>item?.id===scope.catalogueId||item?.url===scope.url)
          return matches.length===1&&matches[0]?.id===scope.catalogueId&&matches[0]?.url===scope.url
        }catch{return false}
      }
      if(!scopeCurrent(scope)||(storageEvent&&(!includesExact(storageEvent.oldValue)||!includesExact(storageEvent.newValue)))){
        feedRequestGenerationRef.current++;retireAcquisition();setFeedResult(null);setHistory([]);setFailedUrl(null);setIsLoading(false)
        setFeedLoadError('This catalogue is no longer configured. Open its current entry in Sources.')
      }
    }
    window.addEventListener('storage',retire)
    window.addEventListener(OPDS_CATALOG_CHANGED,retire)
    return ()=>{feedRequestGenerationRef.current++;window.removeEventListener('storage',retire);window.removeEventListener(OPDS_CATALOG_CHANGED,retire)}
  },[open])
  useEffect(() => {
    if (open) {
      const startUrl = initialCatalogUrl || currentUrl
      const scope=initialCatalogId||initialCatalogUrl?scopeFor(startUrl,initialCatalogId):editionSource
      setCatalogs(getOpdsCatalogs())
      void loadFeed(startUrl, 'keep',scope.catalogueId,scope)
    }
  }, [open, initialCatalogUrl,initialCatalogId])

  if (!open) return null

  const handleBack = () => {
    if (history.length === 0) return
    const previous = history[history.length - 1]
    if (previous) loadFeed(previous.url, 'pop', undefined, previous.editionSource)
  }

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault()
    if (!searchQuery.trim() || !feedResult?.searchUrl) return
    const searchUrl = buildOpdsSearchUrl(feedResult.searchUrl, searchQuery)
    loadFeed(searchUrl)
  }

  const handleAcquisitionClick = async (entry: OpdsEntry, href: string, type?: string) => {
    const profileCurrent=captureFeedbackOwner()
    if (acquisitionInFlightRef.current||!openRef.current||isLoading||!scopeCurrent(editionSource)||!profileCurrent()) return
    const acquiredScope=editionSource
    const acquiredGeneration=feedRequestGenerationRef.current
    const viewCurrent=()=>profileCurrent()&&openRef.current&&acquiredGeneration===feedRequestGenerationRef.current&&scopeCurrent(acquiredScope)
    const request=Symbol('opds-acquisition')
    const currentAcquisition=()=>viewCurrent()&&acquisitionInFlightRef.current===request
    const matchingLinks = entry.acquisitionLinks.filter(link => link.href === href && link.type === type)
    const refusal = matchingLinks.length !== 1 ? 'The catalogue did not identify a unique direct acquisition.' : opdsAcquisitionNotice(matchingLinks[0]!)
    if (refusal) { toast(refusal); return }
    acquisitionInFlightRef.current = request
    setAcquiringHref(href)
    setAcquisitionError(null)
    try {
      const format = classifyEbookFormat(type, href)
      const isHtml = format === 'html'
      const isPlain = format === 'txt'
      const isMarkdown = type?.toLowerCase().includes('text/markdown') || (href.split('?')[0]?.toLowerCase().endsWith('.md') ?? false)
      const retryDownload = { label: 'Retry', run: () => { if(viewCurrent())void handleAcquisitionClick(entry, href, type) } }

      if (format === 'other') {
        toast('Kinora Reader does not support this format yet.')
        return
      }

      let requestNotice: string | null = null
      if ((isHtml || isPlain) && onOpenBook) {
        try {
          const { book, file } = await readOpdsTextEdition(editionSource, entry, href, isHtml ? 'html' : isMarkdown ? 'md' : 'txt')
          if(!currentAcquisition())return
          onOpenBook(book, file, acquiredScope.label)
          if(currentAcquisition())requestClose()
          return
        } catch (error) {
          if(!currentAcquisition())return
          requestNotice = opdsRequestNotice(error, 'this edition')
        }
      }

      if (isHtml && !onOpenBook) {
        window.open(href, '_blank', 'noopener,noreferrer')
        toast(`Opening web edition of ${entry.title}`)
        return
      }

      if (isPlain || isHtml) {
        setAcquisitionError({
          message: requestNotice ?? `Could not open the ${isHtml ? 'HTML' : 'text'} edition of ${entry.title} in Kinora Reader.`,
          retry: retryDownload.run,
        })
        return
      }

      if (inNativeShell()) {
        const ext = format === 'pdf' ? 'pdf' : 'epub'
        try {
          const downloaded = await startDownload('provider-file', href, entry.title, 'book', ext, entry.coverUrl ?? null,currentAcquisition)
          if(!currentAcquisition())return
          if (downloaded) {
            onDownloadStarted?.(entry, downloaded)
            if(!currentAcquisition())return
            const status=downloaded.status==='queued'?'Download queued':downloaded.status==='downloading'?'Download in progress':'Download complete'
            toast(`${status}: ${entry.title}`, {
              label: 'View Downloads',
              run: () => { if(viewCurrent())window.dispatchEvent(new CustomEvent('kinora:open-downloads')) },
            })
            return
          }
          toast(`Could not confirm download for ${entry.title}. Check Downloads before retrying.`, retryDownload)
          return
        } catch(error) {
          if(currentAcquisition()){
            if(error instanceof DownloadAdmissionBusyError)toast(error.message)
            else toast(`Could not confirm download for ${entry.title}. Check Downloads before retrying.`, retryDownload)
          }
          return
        }
      }

      // Browser dev fallback for direct EPUB/PDF links
      const a = document.createElement('a')
      a.href = href
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      a.download = ''
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      if(currentAcquisition())toast(`Download requested for ${entry.title}. Check your browser for the result.`)
    } finally {
      if(acquisitionInFlightRef.current===request){
        acquisitionInFlightRef.current=null
        if(viewCurrent())setAcquiringHref(null)
      }
    }
  }

  return (
    <Dialog
      open={open}
      onClose={requestClose}
      title={feedResult?.title || 'OPDS Book Catalogue'}
      wide
      footer={
        <div className="opds-modal-footer">
          <button type="button" className="btn btn-secondary" onClick={requestClose}>
            Close
          </button>
        </div>
      }
    >
      <div className="opds-modal-container">
        {/* Catalog Switcher & Navigation Toolbar */}
        <div className="opds-toolbar">
          <div className="opds-catalog-selector">
            {history.length > 0 && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={handleBack}
                title="Go back"
              >
                <Icon name="chevronLeft" size={16} /> Back
              </button>
            )}

            <div className="opds-catalog-chips">
              {catalogs.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`opds-chip ${currentUrl === c.url ? 'active' : ''}`}
                  onClick={() => loadFeed(c.url, 'push', c.id)}
                >
                  <Icon name="book" size={12} />
                  <span>{c.name}</span>
                </button>
              ))}
            </div>
          </div>

          <button type="button" className="btn btn-secondary btn-sm" disabled={isLoading||acquiringHref!==null||!scopeCurrent(editionSource)}
            onClick={()=>void loadFeed(currentUrl,'keep',currentUrl===editionSource.url?editionSource.catalogueId:undefined,editionSource)}>
            Refresh catalogue page
          </button>
          {feedResult?.searchUrl && (
            <form className="opds-search-form" onSubmit={handleSearch}>
              <Icon name="search" size={14} />
              <input
                className="opds-search-input"
                aria-label="Search catalogue publications"
                placeholder="Search catalog publications..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </form>
          )}
        </div>

        {/* Loading Indicator */}
        {isLoading && (
          <div className="opds-loading-bar">
            <span>Loading publications...</span>
          </div>
        )}
        {feedLoadError && !failedUrl && <p className="opds-feed-error" role="alert">{feedLoadError}</p>}
        {feedLoadError && failedUrl && (
          <div className="opds-feed-error" role="alert">
            <span>{feedLoadError} Retry or keep browsing the last loaded page.</span>
            <button type="button" className="btn btn-secondary btn-sm" disabled={isLoading} onClick={() => void loadFeed(failedUrl, failedHistoryActionRef.current, failedCatalogIdRef.current, failedEditionSourceRef.current)}>
              Retry
            </button>
          </div>
        )}

        {acquisitionError && (
          <div className="opds-feed-error" role="alert">
            <span>{acquisitionError.message}</span>
            <button type="button" className="btn btn-secondary btn-sm" disabled={acquiringHref !== null} onClick={acquisitionError.retry}>
              Retry edition
            </button>
          </div>
        )}

        {/* Subsections & Navigation Links */}
        {feedResult?.navigation && feedResult.navigation.length > 0 && (
          <div className="opds-subsections-strip">
            <span className="opds-strip-label">Sections:</span>
            {feedResult.navigation.map((nav, idx) => (
              <button
                key={idx}
                type="button"
                className="btn btn-ghost btn-sm opds-nav-btn"
                onClick={() => loadFeed(nav.href)}
              >
                {nav.title}
              </button>
            ))}
          </div>
        )}

        {/* Book Entries Grid */}
        <div className="opds-entries-grid">
          {feedResult?.entries && feedResult.entries.length > 0 ? (
            feedResult.entries.map((entry) => (
              <article key={entry.id} className="opds-book-card">
                <div className="opds-book-cover-wrap">
                  {entry.coverUrl ? (
                    <Art
                      src={entry.coverUrl}
                      alt={entry.title}
                      fitMode="poster"
                      contentId={`book:${entry.id}`}
                      artworkType="book-cover"
                      className="opds-book-cover"
                      fallbackIcon="book"
                    />
                  ) : (
                    <div className="opds-book-cover-placeholder">
                      <Icon name="book" size={32} />
                    </div>
                  )}
                </div>

                <div className="opds-book-info">
                  <h4 className="opds-book-title" title={entry.title}>
                    {entry.title}
                  </h4>
                  <span className="opds-book-authors">
                    {entry.authors.join(', ')}
                  </span>
                  {entry.summary && (
                    <p className="opds-book-summary">{entry.summary}</p>
                  )}

                  <div className="opds-book-actions">
                    {entry.acquisitionLinks.map((link, lIdx) => {
                      const format = classifyEbookFormat(link.type, link.href)
                      const notice = opdsAcquisitionNotice(link)
                      if (notice) {
                        return (
                          <span key={lIdx} className="opds-acq-unsupported" role="note">
                            {notice}{format === 'other' && link.title ? ` (${link.title})` : ''}
                          </span>
                        )
                      }
                      const isAcquiring = acquiringHref === link.href
                      return (
                        <button
                          key={lIdx}
                          type="button"
                          className="btn btn-ghost btn-sm opds-acq-btn"
                          onClick={() => handleAcquisitionClick(entry, link.href, link.type)}
                          disabled={acquiringHref !== null}
                          aria-busy={isAcquiring}
                        >
                          <Icon name="download" size={12} />
                          <span>{isAcquiring ? (format === 'epub' || format === 'pdf' ? 'Starting download...' : 'Opening in Reader...') : link.title || 'Get Book'}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              </article>
            ))
          ) : (
            !isLoading && !feedLoadError && (
              <p className="faint opds-empty-notice">
                No publications found in this catalogue subsection.
              </p>
            )
          )}
        </div>

        {/* Pagination Toolbar */}
        {(feedResult?.prevPageUrl || feedResult?.nextPageUrl) && (
          <div className="opds-pagination-bar">
            {feedResult.prevPageUrl && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => loadFeed(feedResult.prevPageUrl!)}
              >
                <Icon name="chevronLeft" size={14} /> Previous Page
              </button>
            )}
            {feedResult.nextPageUrl && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => loadFeed(feedResult.nextPageUrl!)}
              >
                Next Page <Icon name="chevronRight" size={14} />
              </button>
            )}
          </div>
        )}

        {manageSourcesLink && <div className="opds-custom-drawer">{manageSourcesLink}</div>}
      </div>
    </Dialog>
  )
}
