import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useToast } from './Toast'
import { useStore } from '../state/store'
import { ArtworkDiagnosticsModal } from './ArtworkDiagnosticsModal'
import { ContextMenu, type ContextMenuItem } from './design-system/ContextMenu'
import { writeClipboardText } from '../lib/clipboard'

export interface MediaContextMenuProps {
  isOpen: boolean
  position: { x: number; y: number }
  onClose: () => void
  itemRef: string
  title: string
  playUrl?: string
  detailUrl?: string
  kind?: 'movie' | 'series' | 'channel' | 'resource' | 'episode'
  onPlayAction?: () => void
  onDetailsAction?: () => void
  inputScope?: 'live-guide-channel-context'
}

export function MediaContextMenu({
  isOpen,
  position,
  onClose,
  itemRef,
  title,
  playUrl,
  detailUrl,
  kind,
  onPlayAction,
  onDetailsAction,
  inputScope,
}: MediaContextMenuProps) {
  const store = useStore()
  const toast = useToast()
  const navigate = useNavigate()
  const [diagOpen, setDiagOpen] = useState(false)
  const inWatchlist = store.library.watchlist.includes(itemRef)
  const isFavourite = store.library.favourites.includes(itemRef)
  const isWatched = store.library.watched.includes(itemRef)
  const savedProgress = store.library.progress[itemRef]
  const items: (ContextMenuItem | 'separator')[] = []

  if (playUrl || onPlayAction) {
    items.push({
      id: 'play',
      label: kind === 'resource' ? 'Play Stream' : 'Watch Now',
      icon: 'play',
      run: () => onPlayAction ? onPlayAction() : playUrl && navigate(playUrl),
    })
  }
  if (detailUrl || onDetailsAction) {
    items.push({
      id: 'details',
      label: 'View Details',
      icon: 'info',
      run: () => onDetailsAction ? onDetailsAction() : detailUrl && navigate(detailUrl),
    })
  }
  items.push({
    id: 'watchlist',
    label: inWatchlist ? 'Remove from Watchlist' : 'Add to Watchlist',
    icon: inWatchlist ? 'check' : 'plus',
    run: () => {
      store.toggleWatchlist(itemRef)
      toast(
        inWatchlist ? `Removed “${title}” from Watchlist` : `Added “${title}” to Watchlist`,
        inWatchlist ? { label: 'Undo', run: () => store.toggleWatchlist(itemRef) } : undefined,
      )
    },
  }, {
    id: 'favourite',
    label: isFavourite ? 'Remove from Favourites' : 'Add to Favourites',
    icon: 'heart',
    run: () => {
      store.toggleFavourite(itemRef)
      toast(
        isFavourite ? `Removed “${title}” from Favourites` : `Added “${title}” to Favourites`,
        isFavourite ? { label: 'Undo', run: () => store.toggleFavourite(itemRef) } : undefined,
      )
    },
  })
  if (kind !== 'channel') {
    items.push({
      id: 'watched',
      label: isWatched ? 'Mark as Unwatched' : 'Mark as Watched',
      icon: 'check',
      run: () => {
        store.setWatched([itemRef], !isWatched)
        toast(isWatched ? `Marked “${title}” as unwatched` : `Marked “${title}” as watched`)
      },
    })
  }
  if (savedProgress) {
    items.push({
      id: 'remove-progress',
      label: 'Remove from Continue Watching',
      icon: 'close',
      run: () => {
        store.removeProgress(itemRef)
        toast(`Removed “${title}” from Continue Watching`, {
          label: 'Undo',
          run: () => store.restoreProgress(itemRef, savedProgress),
        })
      },
    })
  }
  items.push('separator', {
    id: 'copy-link',
    label: 'Copy Link',
    icon: 'link',
    run: () => {
      const link = detailUrl ? `${window.location.origin}${detailUrl}` : playUrl ? `${window.location.origin}${playUrl}` : itemRef
      void writeClipboardText(link).then((copied) => toast(copied ? 'Link copied to clipboard' : 'Could not access clipboard', { level: copied ? 'success' : 'error' }))
    },
  }, {
    id: 'diagnostics',
    label: 'Artwork Details and Diagnostics...',
    icon: 'film',
    closeOnSelect: false,
    run: () => setDiagOpen(true),
  }, 'separator', {
    id: 'hide',
    label: 'Hide Item',
    icon: 'close',
    destructive: true,
    run: () => {
      store.userPreferences?.hideItem(itemRef)
      toast(`Hidden “${title}” from recommendations`, {
        label: 'Undo',
        run: () => store.userPreferences?.unhideItem(itemRef),
      })
    },
  })

  return (
    <>
      <ContextMenu
        open={isOpen && !diagOpen}
        x={position.x}
        y={position.y}
        items={items}
        inputScope={inputScope}
        onClose={onClose}
        header={<strong>{title}{kind ? ` · ${kind.toUpperCase()}` : ''}</strong>}
      />
      {diagOpen && (
        <ArtworkDiagnosticsModal
          open
          onClose={() => {
            setDiagOpen(false)
            onClose()
          }}
          itemRef={itemRef}
          title={title}
          role={kind === 'channel' ? 'channel-logo' : undefined}
          inputScope={inputScope}
        />
      )}
    </>
  )
}
