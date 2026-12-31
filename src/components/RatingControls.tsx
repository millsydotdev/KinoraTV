import { useState } from 'react'
import { Icon } from './Icon'
import { DislikeModal } from './DislikeModal'
import { useToast } from './Toast'
import { useStore } from '../state/store'
import type { DislikeReason, RatingValue } from '../state/userPreferences'
import './RatingControls.css'

interface RatingControlsProps {
  itemRef: string
  title: string
  compact?: boolean
  showStars?: boolean
  className?: string
}

export function RatingControls({
  itemRef,
  title,
  compact = false,
  showStars = false,
  className = '',
}: RatingControlsProps) {
  const store = useStore()
  const toast = useToast()
  const [dislikeModalOpen, setDislikeModalOpen] = useState(false)

  const currentRating = store.userPreferences?.preferences.ratings[itemRef] ?? null
  const previousReason = store.userPreferences?.preferences.dislikeFeedback[itemRef]?.reason
  const restoreRating = () => {
    const restored = currentRating === 'dislike' && previousReason
      ? store.userPreferences?.setDislikeFeedback(itemRef, previousReason)
      : store.userPreferences?.setRating(itemRef, currentRating)
    if (!restored) toast('Rating undo could not be confirmed.')
  }
  const isHidden = store.userPreferences?.isItemHidden(itemRef) ?? false

  const handleRate = (value: RatingValue) => {
    if (currentRating === value) {
      if (!store.userPreferences?.setRating(itemRef, null)) { toast('Rating change could not be confirmed.'); return }
      toast(`Removed rating for ${title}`)
      return
    }

    if (value === 'dislike') {
      setDislikeModalOpen(true)
      return
    }

    if (!store.userPreferences?.setRating(itemRef, value)) { toast('Rating change could not be confirmed.'); return }
    const message = typeof value === 'number' ? `Rated ${title} ${value} out of 5` : `${value === 'strong-like' ? 'Loved' : 'Liked'} "${title}"`
    toast(message, {
      label: 'Undo',
      run: restoreRating,
    })
  }

  const handleDislikeReason = (reason: DislikeReason) => {
    if (!store.userPreferences?.setDislikeFeedback(itemRef, reason)) { toast('Rating change could not be confirmed.'); return }
    toast(`Marked "${title}" as not for you`, {
      label: 'Undo',
      run: restoreRating,
    })
  }

  const handleToggleHide = () => {
    if (isHidden) {
      if (!store.userPreferences?.unhideItem(itemRef)) { toast('Visibility change could not be confirmed.'); return }
      toast(`Unhid "${title}"`)
    } else {
      if (!store.userPreferences?.hideItem(itemRef)) { toast('Visibility change could not be confirmed.'); return }
      toast(`Hidden "${title}" from discovery`, {
        label: 'Undo',
        run: () => { if (!store.userPreferences?.unhideItem(itemRef)) toast('Visibility undo could not be confirmed.') },
      })
    }
  }

  return (
    <div className={`ds-rating-controls ${compact ? 'is-compact' : ''} ${className}`}>
      {/* Thumbs Down */}
      <button
        type="button"
        className={`ds-rate-btn ds-rate-dislike ${currentRating === 'dislike' ? 'is-active' : ''}`}
        aria-label="Dislike this"
        aria-pressed={currentRating === 'dislike'}
        title="Dislike this"
        onClick={() => handleRate('dislike')}
      >
        <Icon name="thumbsDown" size={compact ? 16 : 18} />
      </button>

      {/* Thumbs Up (Like) */}
      <button
        type="button"
        className={`ds-rate-btn ds-rate-like ${currentRating === 'like' ? 'is-active' : ''}`}
        aria-label="Like this"
        aria-pressed={currentRating === 'like'}
        title="Like this"
        onClick={() => handleRate('like')}
      >
        <Icon name="thumbsUp" size={compact ? 16 : 18} />
      </button>

      {/* Double Thumbs Up (Love / Strong Like) */}
      <button
        type="button"
        className={`ds-rate-btn ds-rate-strong ${currentRating === 'strong-like' ? 'is-active' : ''}`}
        aria-label="Love this"
        aria-pressed={currentRating === 'strong-like'}
        title="Love this (Strong recommendation)"
        onClick={() => handleRate('strong-like')}
      >
        <span className="ds-rate-double-icon" aria-hidden="true">
          <Icon name="sparkles" size={compact ? 16 : 18} />
        </span>
      </button>

      {/* Hide Toggle */}
      <button
        type="button"
        className={`ds-rate-btn ds-rate-hide ${isHidden ? 'is-hidden-active' : ''}`}
        aria-label="Hide from discovery"
        aria-pressed={isHidden}
        title={isHidden ? 'Unhide this' : 'Hide from discovery'}
        onClick={handleToggleHide}
      >
        <Icon name={isHidden ? 'eye' : 'eyeOff'} size={compact ? 16 : 18} />
      </button>

      {/* Optional 1-5 Stars */}
      {showStars && (
        <div className="ds-star-rating" role="group" aria-label="1 to 5 star rating">
          {[1, 2, 3, 4, 5].map((star) => (
            <button
              key={star}
              type="button"
              className={`ds-star-btn ${typeof currentRating === 'number' && currentRating >= star ? 'is-active' : ''}`}
              aria-pressed={currentRating === star}
              aria-label={`${star} star${star > 1 ? 's' : ''}`}
              onClick={() => handleRate(star as RatingValue)}
            >
              <Icon name="star" size={16} />
            </button>
          ))}
        </div>
      )}

      <DislikeModal
        open={dislikeModalOpen}
        title={title}
        onClose={() => setDislikeModalOpen(false)}
        onSelectReason={handleDislikeReason}
      />
    </div>
  )
}
