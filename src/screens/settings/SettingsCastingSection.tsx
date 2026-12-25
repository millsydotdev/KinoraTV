import { Icon } from '../../components/Icon'
import { useCasting } from '../../lib/casting/manager'
import { setFeatureFlag, useFeatureFlag } from '../../lib/featureFlags'
import { isTauri } from '../../lib/native'
import { Group, Row } from './SettingsPrimitives'

export function CastingSettings() {
  const { isScanning, devices, session, error, startDiscovery, connect, disconnect, setVolume } = useCasting()
  const isCastingEnabled = useFeatureFlag('dlnaCasting')
  const canDiscoverCastTargets = isTauri()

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
                {session.device.model} ({session.device.protocol.toUpperCase()}) - Connected at {session.device.ip}
              </span>
            </div>
            <div className="set-control">
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => disconnect()}
              >
                Disconnect
              </button>
            </div>
          </div>
          <div className="set-row" id="setting-cast-volume" tabIndex={-1} role="group" aria-label="Receiver volume">
            <div className="set-text">
              <span className="set-title">Receiver Volume</span>
              <span className="faint">{session.volume}%</span>
            </div>
            <div className="set-control">
              <input
                type="range"
                aria-label="Receiver volume"
                min="0"
                max="100"
                value={session.volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                style={{ width: 140 }}
              />
            </div>
          </div>
        </Group>
      )}

      <Group title="Discovered Receivers">
        <div id="setting-cast-scan" tabIndex={-1} role="group" aria-label="Scan network for casting receivers" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <span className="faint">
            {canDiscoverCastTargets
              ? 'Find supported receivers on your local network.'
              : 'Receiver discovery is unavailable in this browser. Open the desktop app to look for receivers.'}
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={() => startDiscovery()}
            disabled={isScanning || !canDiscoverCastTargets}
          >
            {isScanning ? 'Scanning...' : 'Scan Network'}
          </button>
        </div>

        {devices.map((device) => (
          <div key={device.id} className="set-row" data-setting-record-kind="discovered-receiver">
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
              {session?.device.id === device.id ? (
                <span style={{ color: 'var(--accent)', fontWeight: 600, fontSize: '0.875rem' }}>Active</span>
              ) : device.protocol === 'chromecast' ? (
                <span className="muted">Select from Cast while watching</span>
              ) : (
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  onClick={() => connect(device)}
                  disabled={device.status === 'busy' || isScanning}
                >
                  Connect
                </button>
              )}
            </div>
          </div>
        ))}
      </Group>

      <Group title="Discovery Protocols">
        <Row title="DLNA / UPnP AV" hint="Discover DLNA MediaRenderer devices and network media streamers on your local network.">
          <span className="muted">{canDiscoverCastTargets ? 'Supported (UPnP AV)' : 'Unavailable in this browser'}</span>
        </Row>
        <Row title="Google Cast (Chromecast)" hint="Start HLS video in Kinora, then select your receiver from the Cast menu.">
          <span className="muted">HLS video</span>
        </Row>
        <Row title="Apple AirPlay" hint="AirPlay discovery and receiver streaming are planned for a future release.">
          <span className="pending-tag">Not yet supported</span>
        </Row>
      </Group>
    </div>
  )
}
