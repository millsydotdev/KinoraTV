// Direct numeric keypad channel tuning HUD for Kinora.
// Allows instant channel jump via remote number keys (0-9) or desktop keyboard.
// Strictly adheres to typography standards: zero em-dashes across all code and comments.

import { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo } from 'react'
import { createChannelTuningIndex } from '../lib/channelTuning'
import type { Channel } from '../data/types'
import { ChannelMark } from './ui'
import { isInputCaptureMode, loadInputConfig } from '../lib/inputManager'
import { cleanChannelTitle, parseChannelMetadata } from '../state/playlists'
import { useProfiles } from '../state/profiles'
import './NumericZapHUD.css'

export interface NumericZapHUDProps {
  channels: Channel[]
  onTune: (channel: Channel) => void
  disabled?: boolean
  foregroundOwnsInput?: (target: EventTarget | null) => boolean
}

export function NumericZapHUD({ channels, onTune, disabled = false, foregroundOwnsInput }: NumericZapHUDProps) {
  const [digits, setDigits] = useState<string>('')
  const [active, setActive] = useState<boolean>(false)
  const timerRef = useRef<number | null>(null)
  const digitsRef = useRef<string>('')
  const tuningIndex = useMemo(() => createChannelTuningIndex(channels), [channels])
  const tuningRef = useRef(tuningIndex)
  const onTuneRef = useRef<(channel: Channel) => void>(onTune)
  const foregroundRef = useRef(foregroundOwnsInput)
  const disabledRef = useRef(disabled)
  const profiles = useProfiles()
  const owner = profiles.getProfileOwnershipSnapshot()
  const profileId = owner?.profileId
  const profileEpoch = owner?.epoch
  const profilesRef = useRef(profiles)

  digitsRef.current = digits
  tuningRef.current = tuningIndex
  onTuneRef.current = onTune
  foregroundRef.current = foregroundOwnsInput
  disabledRef.current = disabled

  const yieldsToInputOwner = useCallback((target: EventTarget | null) => {
    const focused = target instanceof Element ? target : document.activeElement
    return disabledRef.current || isInputCaptureMode() || Boolean(
      focused instanceof HTMLElement && (focused.closest('input, textarea, select, [role="textbox"]') || focused.isContentEditable)
      || foregroundRef.current?.(focused)
    )
  }, [])

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const dismiss = useCallback(() => {
    clearTimer()
    setDigits('')
    digitsRef.current = ''
    setActive(false)
  }, [clearTimer])

  useLayoutEffect(() => {
    profilesRef.current = profiles
  }, [profiles])

  useLayoutEffect(() => {
    if (digitsRef.current) dismiss()
  }, [tuningIndex, profileId, profileEpoch, dismiss])

  const findMatch = useCallback((dig: string): Channel | null => {
    if (!dig) return null
    const result = tuningRef.current.resolveNumber(dig)
    return result.status === 'matched' ? result.channel : null
  }, [])

  const executeTune = useCallback(() => {
    const currentDig = digitsRef.current
    const targetChannel = findMatch(currentDig)
    // A pending digit buffer is not permission to tune after a foreground owner takes focus.
    // A profile handoff can precede React committing the new owner and clearing the digits.
    const current = profilesRef.current.getProfileOwnershipSnapshot()
    if (targetChannel && !yieldsToInputOwner(document.activeElement) && profilesRef.current.isProfileOwnershipCurrent() &&
        current?.profileId === profileId && current?.epoch === profileEpoch) onTuneRef.current(targetChannel)
    dismiss()
  }, [findMatch, dismiss, yieldsToInputOwner, profileId, profileEpoch])

  // Reset auto-commit countdown whenever digits change
  useEffect(() => {
    if (!active || digits.length === 0) return
    clearTimer()
    timerRef.current = window.setTimeout(() => {
      executeTune()
    }, 1300)
    return clearTimer
  }, [digits, active, executeTune, clearTimer])

  useEffect(() => {
    if (disabled) {
      if (digitsRef.current) dismiss()
      return
    }

    const handleFocusIn = (event: FocusEvent) => {
      if (digitsRef.current && yieldsToInputOwner(event.target)) dismiss()
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (yieldsToInputOwner(e.target)) {
        if (digitsRef.current) dismiss()
        return
      }
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
      const digit = /^[0-9]$/.test(e.key)
      if (!digit && (!digitsRef.current || !['Enter', 'Escape', 'Backspace'].includes(e.key))) return
      // The app's explicit key bindings still take precedence when the key is assigned.
      if (Object.values(loadInputConfig().customKeyBindings).some(bound => bound && (bound === e.key || bound === e.code))) {
        if (digitsRef.current) dismiss()
        return
      }

      // Handle Escape to cancel
      if (e.key === 'Escape' && digitsRef.current.length > 0) {
        e.preventDefault()
        dismiss()
        return
      }

      // Handle Backspace to remove last digit
      if (e.key === 'Backspace' && digitsRef.current.length > 0) {
        e.preventDefault()
        const next = digitsRef.current.slice(0, -1)
        digitsRef.current = next
        setDigits(next)
        if (next.length === 0) {
          dismiss()
        }
        return
      }

      // Handle Enter to execute immediate tune
      if (e.key === 'Enter' && digitsRef.current.length > 0) {
        e.preventDefault()
        executeTune()
        return
      }

      // Match digit keys 0-9 (standard keyboard or TV remote number keys)
      if (digit) {
        e.preventDefault()
        const prev = digitsRef.current
        const next = prev.length >= 4 ? prev : prev + e.key
        digitsRef.current = next
        setDigits(next)
        setActive(true)
      }
    }

    // Set defaultPrevented before Route/Player Back or global Select acts on keys owned by a pending buffer.
    // Do not stop propagation: ordinary keyboard activity still clears global remote focus marks.
    window.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('focusin', handleFocusIn)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('focusin', handleFocusIn)
    }
  }, [disabled, dismiss, executeTune, yieldsToInputOwner])

  if (disabled || !active || digits.length === 0) return null

  const matchedChannel = findMatch(digits)
  const cleanName = matchedChannel
    ? matchedChannel.cleanName || cleanChannelTitle(matchedChannel.name)
    : null
  const badges = matchedChannel
    ? matchedChannel.badges ?? parseChannelMetadata(matchedChannel.name).badges
    : []

  return (
    <aside
      className="numeric-zap-hud"
      role="status"
      aria-live="polite"
      aria-label={`Direct channel entry: ${digits}`}
    >
      <div className="numeric-zap-digits-box">
        <span className="numeric-zap-label">CHANNEL</span>
        <span className="numeric-zap-digits tnum">{digits}</span>
      </div>

      <div className="numeric-zap-content">
        {matchedChannel ? (
          <div className="numeric-zap-match">
            <ChannelMark channel={matchedChannel} size={36} />
            <div className="numeric-zap-details">
              <div className="numeric-zap-title-row">
                <span className="numeric-zap-title" title={matchedChannel.name}>{cleanName}</span>
                {badges.map((b, idx) => (
                  <span key={`${b.kind}-${idx}`} className={`numeric-zap-badge tag-${b.kind}`}>
                    {b.label}
                  </span>
                ))}
              </div>
              <span className="numeric-zap-hint faint">
                Press Enter to tune now (auto-tuning in 1s)
              </span>
            </div>
          </div>
        ) : (
          <div className="numeric-zap-no-match">
            <span className="numeric-zap-unknown faint">No channel {digits}</span>
            <span className="numeric-zap-hint faint">Press Esc to cancel</span>
          </div>
        )}
      </div>

      <div className="numeric-zap-progress-bar" />
    </aside>
  )
}
