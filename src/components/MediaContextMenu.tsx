import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useToast } from './Toast'
import { useSavedMembershipAction } from './useSavedMembershipAction'
import { useStore } from '../state/store'
import { ArtworkDiagnosticsModal } from './ArtworkDiagnosticsModal'
import { ContextMenu, type ContextMenuItem } from './design-system/ContextMenu'
import { useMenuClipboardAction } from '../lib/useMenuClipboardAction'
import { guardChannelContextAction } from '../lib/channelContextOccurrence'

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
  occurrenceCurrent?: () => boolean
  /** Exact open-time local logical row occurrence, supplied only by LiveTV. */
  channelAuthority?: {
    favourite: { present: boolean; writable: boolean }
    isCurrent: () => boolean
    canChangeFavourite: (present: boolean) => boolean
  }
  resourceActions?: {
    inLibrary: boolean
    isFavourite: boolean
    isEnabled: boolean
    playing?: boolean
    homeRecommendationSource?: boolean
    toggleLibrary: () => void
    toggleFavourite: () => void
    toggleEnabled?: () => void
    copyAddress?: string
  }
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
  occurrenceCurrent,
  channelAuthority,
  resourceActions,
}: MediaContextMenuProps) {
  const store = useStore()
  const toast = useToast()
  const membership = useSavedMembershipAction()
  const navigate = useNavigate()
  const location = useLocation()
  const clipboard=useMenuClipboardAction(JSON.stringify([location.key,itemRef,title,kind,playUrl,detailUrl,resourceActions?.copyAddress]),isOpen)
  const [diagOpen, setDiagOpen] = useState(false)
  const inWatchlist = store.library.watchlist.includes(itemRef)
  const isFavourite = channelAuthority?.favourite.present ?? store.library.favourites.includes(itemRef)
  const favouriteHeld = channelAuthority !== undefined && !channelAuthority.favourite.writable
  const isWatched = store.library.watched.includes(itemRef)
  const savedProgress = store.library.progress[itemRef]
  const items: (ContextMenuItem | 'separator')[] = []

  if (playUrl || onPlayAction) {
    items.push({
      id: 'play',
      label: kind === 'resource' ? resourceActions?.playing ? 'Pause Stream' : 'Play Stream' : 'Watch Now',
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
  if (kind === 'resource') {
    if (resourceActions) {
      items.push({
        id: 'save-source',
        label: resourceActions.inLibrary ? 'Remove from My Sources' : 'Save to My Sources',
        icon: resourceActions.inLibrary ? 'check' : 'plus',
        run: resourceActions.toggleLibrary,
      }, {
        id: 'favourite-source',
        label: resourceActions.isFavourite ? 'Remove from Favourites' : 'Add to Favourites',
        icon: 'heart',
        run: resourceActions.toggleFavourite,
      })
      if (resourceActions.inLibrary && resourceActions.toggleEnabled) {
        items.push({
          id: 'source-enabled',
          label: resourceActions.isEnabled ? 'Disable Source' : 'Enable Source',
          icon: resourceActions.isEnabled ? 'close' : 'check',
          run: resourceActions.toggleEnabled,
        })
      }
    }
  } else if (membership.unavailable) {
    items.push({ id: 'library-unavailable', label: 'Library unavailable', icon: 'warning', disabled: true, run: () => {} })
  } else {
    items.push({
      id: 'watchlist',
      label: inWatchlist ? 'Remove from Watchlist' : 'Add to Watchlist',
      icon: inWatchlist ? 'check' : 'plus',
      disabled: membership.unavailable || membership.isPending('watchlist', itemRef),
      run: () => membership.change('watchlist', itemRef, !inWatchlist,
        inWatchlist ? `Removed “${title}” from Watchlist` : `Added “${title}” to Watchlist`, inWatchlist),
    }, {
      id: 'favourite',
      label: favouriteHeld ? 'Favourite belongs to another or multiple channel sources' : isFavourite ? 'Remove from Favourites' : 'Add to Favourites',
      icon: 'heart',
      disabled: membership.unavailable || favouriteHeld || membership.isPending('favourites', itemRef),
      run: () => {
        if (favouriteHeld || (channelAuthority && !channelAuthority.canChangeFavourite(isFavourite))) return
        membership.change('favourites', itemRef, !isFavourite,
          isFavourite ? `Removed “${title}” from Favourites` : `Added “${title}” to Favourites`, isFavourite)
      },
    })
    if (kind !== 'channel') {
      items.push({
        id: 'watched',
        label: isWatched ? 'Mark as Unwatched' : 'Mark as Watched',
        icon: 'check',
        run: () => {
          if (store.setWatched([itemRef], !isWatched) === false) { toast('Could not save viewing status.'); return }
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
          if (store.removeProgress(itemRef) === false) { toast('Could not remove saved progress.'); return }
          toast(`Removed “${title}” from Continue Watching`, {
            label: 'Undo',
            run: () => { if (store.restoreProgress(itemRef, savedProgress) === false) toast('Could not restore saved progress.') },
          })
        },
      })
    }
  }
  items.push('separator', {
    id: 'copy-link',
    label: clipboard.busy ? 'Clipboard busy (wait)' : kind === 'resource' ? resourceActions?.copyAddress ? 'Copy Source Address' : 'Copy Source ID' : 'Copy Link',
    disabled: clipboard.busy,
    icon: 'link',
    run: () => {
      const link = kind === 'resource' ? resourceActions?.copyAddress ?? itemRef
        : detailUrl ? `${window.location.origin}${detailUrl}` : playUrl ? `${window.location.origin}${playUrl}` : itemRef
      const label = kind === 'resource' ? resourceActions?.copyAddress ? 'Source address' : 'Source ID' : 'Link'
      void clipboard.copy(link,()=>toast('Copy in progress…'),copied=>toast(copied ? `${label} copied to clipboard` : 'Could not access clipboard'))
    },
  })
  // Generic title artwork diagnostics use title matching/overrides. A discovery
  // source has its own real details/provenance rather than pretending to be a title.
  if (kind !== 'resource') items.push({
    id: 'diagnostics',
    label: 'Artwork Details and Diagnostics...',
    icon: 'film',
    closeOnSelect: false,
    run: () => setDiagOpen(true),
  })
  if (kind === 'resource' && resourceActions?.homeRecommendationSource && store.userPreferences) {
    const hidden = store.userPreferences.isItemHidden(itemRef)
    items.push('separator', {
      id: 'home-visibility',
      label: hidden ? 'Show Source in Home Recommendations' : 'Hide Source from Home Recommendations',
      icon: hidden ? 'check' : 'close',
      run: () => {
        const accepted = store.userPreferences?.setItemHiddenChecked(itemRef, !hidden)
        if (accepted) toast(hidden ? 'Source shown in Home recommendations when eligible.' : 'Source hidden from Home recommendations.')
        else toast('Home source visibility change could not be confirmed.')
      },
    })
  }
  if (kind !== 'resource') items.push('separator', {
    id: 'hide',
    label: 'Hide Item',
    icon: 'close',
    destructive: true,
    run: () => {
      if (!store.userPreferences?.hideItem(itemRef)) { toast('Visibility change could not be confirmed.'); return }
      if (channelAuthority) { toast(`Hidden “${title}” from recommendations`); return }
      toast(`Hidden “${title}” from recommendations`, {
        label: 'Undo',
        run: () => { if (!store.userPreferences?.unhideItem(itemRef)) toast('Visibility undo could not be confirmed.') },
      })
    },
  })

  return (
    <>
      <ContextMenu
        open={isOpen && !diagOpen}
        x={position.x}
        y={position.y}
        items={occurrenceCurrent ? items.map(item => item === 'separator' ? item : {
          ...item, run: guardChannelContextAction(occurrenceCurrent, onClose, item.run),
        }) : items}
        inputScope={inputScope}
        mediaCardLabel={kind === 'resource' ? `Options for ${title}` : undefined}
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
          role={kind === 'channel' ? 'channel-logo' : kind === 'resource' ? 'custom-artwork' : undefined}
          inputScope={inputScope}
        />
      )}
    </>
  )
}
