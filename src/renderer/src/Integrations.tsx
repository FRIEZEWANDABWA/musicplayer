import { createElement, useEffect, useRef, useState } from 'react'

type Integration = {
  name: string
  url: string
  note: string
}

const INTEGRATIONS: Integration[] = [
  {
    name: 'SoundMachine',
    url: 'https://sound-machine.com/',
    note:
      'Open the official SoundMachine site/login inside the app or externally.'
  },
  {
    name: 'SoundCloud',
    url: 'https://soundcloud.com/',
    note: 'Browse SoundCloud inside the app when allowed by the site.'
  },
  {
    name: 'Spotify',
    url: 'https://open.spotify.com/',
    note: 'Open Spotify Web Player inside the app; external fallback is available.'
  }
]

export function Integrations(): JSX.Element {
  const [active, setActive] = useState(INTEGRATIONS[0])
  const [url, setUrl] = useState(INTEGRATIONS[0].url)
  const [loadRequested, setLoadRequested] = useState(false)
  const [loading, setLoading] = useState(false)
  const [browserError, setBrowserError] = useState<string | null>(null)
  const webviewRef = useRef<{
    goBack?: () => void
    goForward?: () => void
    reload?: () => void
    loadURL?: (url: string) => void
    getURL?: () => string
    addEventListener?: (event: string, listener: (e: unknown) => void) => void
    removeEventListener?: (event: string, listener: (e: unknown) => void) => void
  } | null>(null)

  useEffect(() => {
    const node = webviewRef.current
    if (!node?.addEventListener || !node.removeEventListener) return

    const onStart = (): void => {
      setLoading(true)
      setBrowserError(null)
    }
    const onStop = (): void => {
      setLoading(false)
      const current = node.getURL?.()
      if (current) setUrl(current)
    }
    const onNav = (): void => {
      const current = node.getURL?.()
      if (current) setUrl(current)
    }
    const onFail = (event: unknown): void => {
      const e = event as { errorCode?: number; errorDescription?: string }
      if (e.errorCode === -3) return
      setBrowserError(e.errorDescription ?? 'Page failed to load')
      setLoading(false)
    }

    node.addEventListener('did-start-loading', onStart)
    node.addEventListener('did-stop-loading', onStop)
    node.addEventListener('did-navigate', onNav)
    node.addEventListener('did-navigate-in-page', onNav)
    node.addEventListener('did-fail-load', onFail)
    return () => {
      node.removeEventListener?.('did-start-loading', onStart)
      node.removeEventListener?.('did-stop-loading', onStop)
      node.removeEventListener?.('did-navigate', onNav)
      node.removeEventListener?.('did-navigate-in-page', onNav)
      node.removeEventListener?.('did-fail-load', onFail)
    }
  }, [active.url, loadRequested])

  const goTo = (item: Integration): void => {
    setActive(item)
    setUrl(item.url)
    setLoadRequested(true)
    setBrowserError(null)
    webviewRef.current?.loadURL?.(item.url)
  }

  return (
    <section className="panel page-card">
      <h2>Streaming Integrations</h2>
      <p className="hint">
        Providers can be heavy, so nothing loads until you click a provider or Go. If a provider blocks embedded
        login/playback, use Open externally.
      </p>
      <div className="integration-tabs">
        {INTEGRATIONS.map((item) => (
          <button
            key={item.name}
            type="button"
            className={active.name === item.name ? 'active' : ''}
            onClick={() => goTo(item)}
          >
            {item.name}
          </button>
        ))}
      </div>
      <div className="browser-toolbar">
        <button type="button" className="btn" onClick={() => webviewRef.current?.goBack?.()}>
          Back
        </button>
        <button type="button" className="btn" onClick={() => webviewRef.current?.goForward?.()}>
          Forward
        </button>
        <button type="button" className="btn" onClick={() => webviewRef.current?.reload?.()}>
          Reload
        </button>
        <input
          className="browser-url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const next = url.startsWith('http') ? url : `https://${url}`
              setUrl(next)
              setLoadRequested(true)
              webviewRef.current?.loadURL?.(next)
            }
          }}
        />
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            const next = url.startsWith('http') ? url : `https://${url}`
            setUrl(next)
            setLoadRequested(true)
            webviewRef.current?.loadURL?.(next)
          }}
        >
          Go
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => {
            void window.api.openExternal(url)
          }}
        >
          Open externally
        </button>
      </div>
      <p className="muted-copy integration-note">{active.note}</p>
      {browserError && <div className="warn-banner">Browser: {browserError}</div>}
      {loading && <p className="muted-copy">Loading {active.name}...</p>}
      {!loadRequested ? (
        <div className="integration-placeholder">
          <strong>Select a provider to load it inside the app.</strong>
          <p>Tip: for fastest startup, use Open externally for heavy sites.</p>
        </div>
      ) : (
        createElement('webview', {
          ref: (node: unknown) => {
            webviewRef.current = node as typeof webviewRef.current
          },
          className: 'integration-webview',
          src: active.url,
          allowpopups: 'true',
          partition: 'persist:integrations'
        })
      )}
    </section>
  )
}
