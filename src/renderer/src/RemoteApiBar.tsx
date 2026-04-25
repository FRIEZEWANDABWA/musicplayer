import { useCallback, useEffect, useState } from 'react'

export function RemoteApiBar(): JSX.Element {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof window.api.remoteGetStatus>> | null>(null)
  const [port, setPort] = useState(3840)
  const [enabled, setEnabled] = useState(true)
  const [showToken, setShowToken] = useState(false)

  const load = useCallback(async () => {
    const s = await window.api.remoteGetStatus()
    setStatus(s)
    setPort(s.port)
    setEnabled(s.enabled)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <section className="panel remote-api-bar">
      <h2>Phase 4 — Remote API</h2>
      <p className="hint">
        Browser admin UI: open the URL on another device on the same LAN. Token is required on every request (
        <code>Authorization: Bearer …</code>).
      </p>
      {status && (
        <div className="path-row" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
          <div>
            <strong>Local</strong>: <code>{status.localUrl}</code>
          </div>
          {status.lanUrl && (
            <div>
              <strong>LAN</strong>: <code>{status.lanUrl}</code>
            </div>
          )}
          <div className="toolbar" style={{ marginTop: '0.5rem' }}>
            <label className="field-inline" style={{ gap: '0.35rem' }}>
              <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
              API enabled
            </label>
            <label className="field-inline">
              Port
              <input
                type="number"
                min={1024}
                max={65535}
                value={port}
                onChange={(e) => setPort(Number(e.target.value))}
                style={{ width: '5rem' }}
              />
            </label>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                void (async () => {
                  await window.api.setRemoteSettings({ remotePort: port, remoteApiEnabled: enabled })
                  await load()
                })()
              }}
            >
              Apply &amp; restart API
            </button>
            <button type="button" className="btn" onClick={() => void load()}>
              Refresh status
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setShowToken((v) => !v)}>
              {showToken ? 'Hide token' : 'Show API token'}
            </button>
          </div>
          {showToken && status.token && (
            <p className="queue-meta" style={{ marginTop: '0.5rem', wordBreak: 'break-all' }}>
              <code>{status.token}</code>
            </p>
          )}
          <p className="hint" style={{ marginTop: '0.5rem' }}>
            After <code>npm run build</code>, the admin SPA is served from the same port. For dev UI only, run{' '}
            <code>npm run dev:admin</code> (proxies to this app).
          </p>
        </div>
      )}
    </section>
  )
}
