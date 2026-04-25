import { useCallback, useEffect, useState } from 'react'
import type { QueueState, ScheduleEntry } from '../shared/types'

const TOKEN_KEY = 'bap_api_token'

function authHeaders(): HeadersInit {
  const t = localStorage.getItem(TOKEN_KEY) ?? ''
  const h: Record<string, string> = {}
  if (t) h.Authorization = `Bearer ${t}`
  h['Content-Type'] = 'application/json'
  return h
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { ...authHeaders(), ...(init?.headers as Record<string, string>) }
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || res.statusText)
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

export function App(): JSX.Element {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) ?? '')
  const [err, setErr] = useState<string | null>(null)
  const [queue, setQueue] = useState<QueueState | null>(null)
  const [schedules, setSchedules] = useState<ScheduleEntry[] | null>(null)
  const [meta, setMeta] = useState<{ remoteApiEnabled?: boolean; port?: number } | null>(null)
  const [pathInput, setPathInput] = useState('')

  const saveToken = (): void => {
    localStorage.setItem(TOKEN_KEY, token.trim())
    setErr(null)
  }

  const refresh = useCallback(async () => {
    setErr(null)
    try {
      const m = await api<{ remoteApiEnabled: boolean; port: number }>('/api/meta')
      setMeta(m)
    } catch {
      setMeta(null)
    }
    try {
      const q = await api<QueueState>('/api/queue')
      setQueue(q)
    } catch (e) {
      setQueue(null)
      setErr(e instanceof Error ? e.message : String(e))
    }
    try {
      const s = await api<ScheduleEntry[]>('/api/schedules')
      setSchedules(s)
    } catch {
      setSchedules(null)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  return (
    <div className="wrap">
      <h1>Broadcast automation — remote</h1>
      <p className="muted">
        Use the same machine token from the desktop app (Remote API). In dev, run this UI with{' '}
        <code>npm run dev:admin</code> while Electron is listening on port 3840 (default).
      </p>

      <div className="panel">
        <h2>Connection</h2>
        {meta && (
          <p className="muted">
            Server reports API on port <strong>{meta.port}</strong>, enabled:{' '}
            <strong>{String(meta.remoteApiEnabled)}</strong>
          </p>
        )}
        <div className="row">
          <input
            className="token-input"
            type="password"
            autoComplete="off"
            placeholder="Bearer token (paste from desktop)"
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
          <button type="button" className="primary" onClick={saveToken}>
            Save token
          </button>
          <button type="button" onClick={() => void refresh()}>
            Refresh
          </button>
        </div>
        {err && <div className="err">{err}</div>}
      </div>

      <div className="panel">
        <h2>Transport</h2>
        <div className="row">
          <button type="button" className="primary" onClick={() => void api('/api/playback/play', { method: 'POST' }).then(refresh)}>
            Play
          </button>
          <button type="button" onClick={() => void api('/api/playback/pause', { method: 'POST' }).then(refresh)}>
            Pause
          </button>
          <button type="button" onClick={() => void api('/api/playback/stop', { method: 'POST' }).then(refresh)}>
            Stop
          </button>
          <button type="button" onClick={() => void api('/api/playback/next', { method: 'POST' }).then(refresh)}>
            Next
          </button>
          <button type="button" onClick={() => void api('/api/playback/previous', { method: 'POST' }).then(refresh)}>
            Previous
          </button>
        </div>
      </div>

      <div className="panel">
        <h2>Add files (server paths)</h2>
        <p className="muted">One path per line — must exist on the broadcast PC.</p>
        <textarea
          rows={4}
          style={{ width: '100%', fontFamily: 'inherit', padding: '0.5rem', borderRadius: 8, boxSizing: 'border-box' }}
          value={pathInput}
          onChange={(e) => setPathInput(e.target.value)}
        />
        <div className="row">
          <button
            type="button"
            className="primary"
            onClick={() => {
              const paths = pathInput
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean)
              void api('/api/queue/add', { method: 'POST', body: JSON.stringify({ paths }) }).then(() => {
                setPathInput('')
                void refresh()
              })
            }}
          >
            Add to queue
          </button>
        </div>
      </div>

      <div className="panel">
        <h2>Queue</h2>
        {!queue || queue.tracks.length === 0 ? (
          <p className="muted">Empty</p>
        ) : (
          <ul className="list">
            {queue.tracks.map((t, i) => (
              <li key={t.id}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  {t.title}
                  <span className="muted"> — </span>
                  <code>{t.path}</code>
                </span>
                <button
                  type="button"
                  className="primary"
                  onClick={() =>
                    void api('/api/playback/play-index', {
                      method: 'POST',
                      body: JSON.stringify({ index: i })
                    }).then(refresh)
                  }
                >
                  Play
                </button>
                <button
                  type="button"
                  className="danger"
                  onClick={() =>
                    void api('/api/queue/remove', { method: 'POST', body: JSON.stringify({ index: i }) }).then(refresh)
                  }
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="panel">
        <h2>Override</h2>
        <div className="row">
          <input
            type="text"
            placeholder="Full path to audio file on broadcast PC"
            style={{ flex: 1, minWidth: 200 }}
            id="override-path"
          />
          <button
            type="button"
            className="danger"
            onClick={() => {
              const el = document.getElementById('override-path') as HTMLInputElement
              const path = el?.value?.trim()
              if (!path) return
              void api('/api/override/play-now', { method: 'POST', body: JSON.stringify({ path }) }).then(refresh)
            }}
          >
            PLAY NOW
          </button>
        </div>
      </div>

      <div className="panel">
        <h2>Schedules</h2>
        <div className="row">
          <button type="button" onClick={() => void api('/api/schedules', { method: 'POST' }).then(refresh)}>
            Add schedule
          </button>
        </div>
        {!schedules || schedules.length === 0 ? (
          <p className="muted">No schedules</p>
        ) : (
          <ul className="list">
            {schedules.map((s) => (
              <li key={s.id}>
                <span style={{ flex: 1 }}>
                  {s.label} — {s.hour}:{String(s.minute).padStart(2, '0')} — {s.enabled ? 'on' : 'off'}
                </span>
                <button
                  type="button"
                  className="danger"
                  onClick={() => void api(`/api/schedules/${encodeURIComponent(s.id)}`, { method: 'DELETE' }).then(refresh)}
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
