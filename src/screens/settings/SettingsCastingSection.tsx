import { Icon } from '../../components/Icon'
import { CastTransportControls, CastVolumeControls, castSessionLabel, castDisconnectLabel } from '../../components/CastReceiverControls'
import { useCasting } from '../../lib/casting/manager'
import { receiverKey, sameReceiverIdentity } from '../../lib/casting/types'
import { setFeatureFlag, useFeatureFlag } from '../../lib/featureFlags'
import { isTauri } from '../../lib/native'
import { Group, Row } from './SettingsPrimitives'

export function CastingSettings() {
  const { isScanning, devices, session, error, startDiscovery, disconnect, setVolume, play, pause, toggleMute } = useCasting()
  const isCastingEnabled = useFeatureFlag('dlnaCasting')
  const canDiscoverCastTargets = isCastingEnabled && isTauri()

  return (
    <div className="settings-panel">
      {!isCastingEnabled && (
        <Group title="Casting Feature Flag">
          <Row
            title="Casting is off"
            hint="Enable casting to use Google Cast, DLNA / UPnP, and Kinora TV from the header and player."
          >
            <button
              type="button"
              className="btn btn-primary btn-small"
              onClick={() => setFeatureFlag('dlnaCasting', true)}
            >
              Enable Casting
            </button>
          </Row>
        </Group>
      )}
      {error && (
        <div className="notice" role="alert" style={{ marginBottom: 12 }}>
          <Icon name="warning" size={16} />
          <span>{error}</span>
        </div>
      )}
      {session && (
        <Group title="Active Cast Session">
          <div className="set-row" id="setting-cast-disconnect" tabIndex={-1} role="group" aria-label="Disconnect active receiver">
            <div className="set-text">
              <span className="set-title">{session.device.name}</span>
              <span className="faint">
                {session.device.model} ({session.device.protocol.toUpperCase()}) · {castSessionLabel(session)}
              </span>
            </div>
            <div className="set-control">
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => disconnect()}
                disabled={session.commandPending}
              >
                {castDisconnectLabel(session)}
              </button>
            </div>
          </div>
          {isCastingEnabled && <>
            <div className="set-row" id="setting-cast-volume" tabIndex={-1} role="group" aria-label="Receiver volume">
              <div className="set-text">
                <span className="set-title">Receiver Volume</span>
                <span className="faint">{session.volume===null?'Unknown':session.volume+'%'}</span>
              </div>
              <div className="set-control">
                <CastVolumeControls key={session.sessionId} session={session} setVolume={setVolume} toggleMute={toggleMute}/>
              </div>
            </div>
            <CastTransportControls session={session} play={play} pause={pause} disconnect={disconnect}/>
          </>}
          {!isCastingEnabled && <p className="faint" role="status">Casting is off. Receiver discovery and playback controls are disabled; the existing session can still be ended above.</p>}
          {session.lastAcknowledgedCommand&&<p className="faint" role="status">{session.lastAcknowledgedCommand}</p>}
        </Group>
      )}

      <Group title="Discovered Receivers">
        <div id="setting-cast-scan" tabIndex={-1} role="group" aria-label="Scan network for casting receivers" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <span className="faint">
            {!isCastingEnabled
              ? 'Casting is off. Enable casting before discovering receivers.'
              : canDiscoverCastTargets
              ? 'Find supported receivers on your local network.'
              : 'Receiver discovery is unavailable in this browser. Open the desktop app to look for receivers.'}
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={() => { if (canDiscoverCastTargets) void startDiscovery() }}
            disabled={isScanning || !canDiscoverCastTargets}
          >
            {isScanning ? 'Scanning...' : 'Scan Network'}
          </button>
        </div>

        {isCastingEnabled && devices.map((device) => (
          <div key={receiverKey(device)} className="set-row" data-setting-record-kind="discovered-receiver">
            <div className="set-text">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="set-title">{device.name}</span>
                <span
                  style={{
                    fontSize: '0.6875rem',
                    textTransform: 'uppercase',
                    fontWeight: 700,
                    padding: '2px 6px',
                    borderRadius: 4,
                    background: 'var(--surface-3)',
                    color: 'var(--text-2)',
                    border: '1px solid var(--line)',
                  }}
                >
                  {device.protocol}
                </span>
                {device.signalStrength && (
                  <span className="faint" style={{ fontSize: '0.75rem' }}>
                    {device.signalStrength}% signal
                  </span>
                )}
              </div>
              <span className="faint">{device.model} ({device.ip})</span>
            </div>
            <div className="set-control">
              {session && sameReceiverIdentity(session.device, device) ? (
                <span style={{ color: 'var(--accent)', fontWeight: 600, fontSize: '0.875rem' }}>Active</span>
              ) : (
                <span className="muted">Select from Cast while watching</span>
              )}
            </div>
          </div>
        ))}
      </Group>

      <Group title="Discovery Protocols">
        <Row title="DLNA / UPnP AV" hint={!isCastingEnabled
          ? 'Enable the Casting feature flag before discovering or connecting to DLNA receivers.'
          : 'Discover compatible DLNA MediaRenderer devices. Start supported HLS video in Kinora before casting via a receiver-bound playback relay; direct source addresses are not sent.'}>
          <span className="muted">{!isCastingEnabled ? 'Disabled by feature flag' : canDiscoverCastTargets ? 'HLS relay (UPnP AV)' : 'Unavailable in this browser'}</span>
        </Row>
        <Row title="Google Cast (Chromecast)" hint={!isCastingEnabled
          ? 'Enable the Casting feature flag before starting a Google Cast session.'
          : 'Start HLS video in Kinora, then select your receiver from the Cast menu.'}>
          <span className="muted">{isCastingEnabled ? 'HLS video' : 'Disabled by feature flag'}</span>
        </Row>
        <Row title="Apple AirPlay" hint="AirPlay discovery and receiver streaming are planned for a future release.">
          <span className="pending-tag">Not yet supported</span>
        </Row>
      </Group>
    </div>
  )
}
