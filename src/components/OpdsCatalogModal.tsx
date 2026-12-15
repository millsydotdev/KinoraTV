import { useTrackedDownloadAdmission } from './useTrackedDownloadAdmission'
/**
 * OPDS Catalogue Browser Modal for Kinora.
 *
 * Browses open publication catalogues (Project Gutenberg, Standard Ebooks),
 * subsections, publication covers, and acquisition formats.
 *
 * Strictly adheres to the zero em-dash typography standard.
 */

import { useEffect, useRef, useState } from 'react'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { Art } from './ui'
import { useToast } from './Toast'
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
import { getOpdsCatalogs, markOpdsCatalogValidated, saveOpdsCatalog } from '../state/opdsCatalogs'
import { inNativeShell, type DownloadItem } from '../lib/native'
import type { ParsedBook } from '../lib/bookParser'
import { readOpdsTextEdition, type OpdsEditionSource } from '../lib/opds/textEdition'
import './OpdsCatalogModal.css'

export interface OpdsCatalogModalProps {
  open: boolean
  onClose: () => void
  onCatalogConnected?: () => void
  initialCatalogUrl?: string
  onOpenBook?: (book: ParsedBook, sourceFile?: File, catalogueName?: string) => void
  onDownloadStarted?: (entry: OpdsEntry, download: DownloadItem) => void
}

export function OpdsCatalogModal({ open, onClose, initialCatalogUrl, onCatalogConnected, onOpenBook, onDownloadStarted }: OpdsCatalogModalProps) {
  const startDownload = useTrackedDownloadAdmission()
  const toast = useToast()
  const [catalogs, setCatalogs] = useState<OpdsCatalogConfig[]>(() => getOpdsCatalogs())
  const [currentUrl, setCurrentUrl] = useState<string>(
    initialCatalogUrl || catalogs[0]?.url || 'https://standardebooks.org/opds/all',
  )
  const scopeFor = (url: string): OpdsEditionSource => ({
    url,
    label: getOpdsCatalogs().find((item) => item.url === url)?.name || 'OPDS Catalogue',
  })
  const [editionSource, setEditionSource] = useState(() => scopeFor(currentUrl))
  const [history, setHistory] = useState<Array<{ url: string; editionSource: OpdsEditionSource }>>([])
  const [feedResult, setFeedResult] = useState<OpdsFeedResult | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [feedLoadError, setFeedLoadError] = useState<string | null>(null)
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [customUrlInput, setCustomUrlInput] = useState('')
  const [acquiringHref, setAcquiringHref] = useState<string | null>(null)
  const [acquisitionError, setAcquisitionError] = useState<{ message: string; retry: () => void } | null>(null)
  const acquisitionInFlightRef = useRef(false)
  const feedRequestGenerationRef = useRef(0)
  const failedHistoryActionRef = useRef<'push' | 'pop' | 'keep'>('keep')
  const failedCatalogIdRef = useRef<string | undefined>(undefined)
  const failedEditionSourceRef = useRef<OpdsEditionSource | undefined>(undefined)

  const loadFeed = async (url: string, historyAction: 'push' | 'pop' | 'keep' = 'push', catalogId?: string, scopeOverride?: OpdsEditionSource): Promise<boolean> => {
    const generation = ++feedRequestGenerationRef.current
    const scope = scopeOverride ?? (catalogId ? scopeFor(url) : editionSource)
    setIsLoading(true)
    setFeedLoadError(null)
    setAcquisitionError(null)
    setFailedUrl(null)
    try {
      const res = await fetchOpdsCatalogue(url)
      if (generation !== feedRequestGenerationRef.current) return false
      if (catalogId) {
        const catalog = getOpdsCatalogs().find((item) => item.id === catalogId)
        if (catalog && !catalog.isDefault) {
          if (!markOpdsCatalogValidated(catalogId)) throw new Error('Catalogue loaded, but Kinora could not save its verified status.')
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
      if (generation !== feedRequestGenerationRef.current) return false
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

  useEffect(() => {
    if (open) {
      const startUrl = initialCatalogUrl || currentUrl
      void loadFeed(startUrl, 'keep', undefined, initialCatalogUrl ? scopeFor(startUrl) : editionSource)
    }
  }, [open, initialCatalogUrl])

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

  const handleAddCustomCatalog = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = customUrlInput.trim()
    if (!trimmed) return

    let parsedUrl: URL
    try {
      parsedUrl = new URL(trimmed)
    } catch {
      toast('Enter a valid OPDS catalogue address starting with http:// or https://.')
      return
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      toast('OPDS catalogue address must start with http:// or https://.')
      return
    }

    const newCat: OpdsCatalogConfig = {
      id: `opds-${Date.now()}`,
      name: `Custom Catalogue (${parsedUrl.hostname})`,
      url: parsedUrl.href,
    }
    if (!saveOpdsCatalog(newCat)) {
      toast('Kinora could not save this catalogue. Check available storage and try again.')
      return
    }
    setCatalogs(getOpdsCatalogs())
    setCustomUrlInput('')
    if (await loadFeed(newCat.url, 'push', newCat.id)) {
      toast('Added and connected custom OPDS catalogue.')
    }
  }

  const handleAcquisitionClick = async (entry: OpdsEntry, href: string, type?: string) => {
    if (acquisitionInFlightRef.current) return
    acquisitionInFlightRef.current = true
    setAcquiringHref(href)
    setAcquisitionError(null)
    try {
      const format = classifyEbookFormat(type, href)
      const isHtml = format === 'html'
      const isPlain = format === 'txt'
      const isMarkdown = type?.toLowerCase().includes('text/markdown') || (href.split('?')[0]?.toLowerCase().endsWith('.md') ?? false)
      const retryDownload = { label: 'Retry', run: () => { void handleAcquisitionClick(entry, href, type) } }

      if (format === 'other') {
        toast('Kinora Reader does not support this format yet.')
        return
      }

      let requestNotice: string | null = null
      if ((isHtml || isPlain) && onOpenBook) {
        try {
          const { book, file } = await readOpdsTextEdition(editionSource, entry, href, isHtml ? 'html' : isMarkdown ? 'md' : 'txt')
          onOpenBook(book, file, editionSource.label)
          onClose()
          return
        } catch (error) {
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
          const downloaded = await startDownload(href, entry.title, 'book', ext, entry.coverUrl ?? null)
          if (downloaded) {
            onDownloadStarted?.(entry, downloaded)
            toast(`Download started: ${entry.title}`, {
              label: 'View Downloads',
              run: () => window.dispatchEvent(new CustomEvent('kinora:open-downloads')),
            })
            return
          }
          toast(`Could not start download for ${entry.title}.`, retryDownload)
          return
        } catch (err) {
          toast(err instanceof Error ? err.message : `Could not download ${entry.title}.`, retryDownload)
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
      toast(`Starting download for ${entry.title}`)
    } finally {
      acquisitionInFlightRef.current = false
      setAcquiringHref(null)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={feedResult?.title || 'OPDS Book Catalogue'}
      wide
      footer={
        <div className="opds-modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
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

        {/* Custom OPDS Feed Drawer */}
        <div className="opds-custom-drawer">
          <form className="opds-custom-form" onSubmit={handleAddCustomCatalog}>
            <label className="opds-custom-label">Add Custom OPDS Feed URL:</label>
            <div className="opds-custom-input-row">
              <input
                className="input opds-custom-input"
                placeholder="https://example.com/opds"
                value={customUrlInput}
                onChange={(e) => setCustomUrlInput(e.target.value)}
              />
              <button type="submit" className="btn btn-secondary btn-sm" disabled={!customUrlInput.trim()}>
                Load Feed
              </button>
            </div>
          </form>
        </div>
      </div>
    </Dialog>
  )
}
