import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MediaItem, PlaybackHistoryEntry, QueueState, QueueTrack, ScheduleEntry } from '../../shared/types'
import { ScheduleBoard } from './ScheduleBoard'
import { RemoteApiBar } from './RemoteApiBar'
import { Integrations } from './Integrations'
import { Genres } from './Genres'
import { PlaylistsPanel } from './PlaylistsPanel'

function formatDuration(sec: number | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return '—'
  const s = Math.floor(sec % 60)
  const m = Math.floor((sec / 60) % 60)
  const h = Math.floor(sec / 3600)
  const pad = (n: number) => n.toString().padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

function nextRunDate(s: ScheduleEntry, from = new Date()): Date {
  const days = s.daysOfWeek.length === 0 ? [0, 1, 2, 3, 4, 5, 6] : s.daysOfWeek
  for (let offset = 0; offset < 14; offset++) {
    const d = new Date(from)
    d.setDate(from.getDate() + offset)
    d.setHours(s.hour, s.minute, 0, 0)
    if (days.includes(d.getDay()) && d.getTime() > from.getTime()) return d
  }
  const fallback = new Date(from)
  fallback.setDate(from.getDate() + 7)
  fallback.setHours(s.hour, s.minute, 0, 0)
  return fallback
}

export function App(): JSX.Element {
  const [state, setState] = useState<QueueState | null>(null)
  const [media, setMedia] = useState<MediaItem[]>([])
  const [schedules, setSchedules] = useState<ScheduleEntry[]>([])
  const [history, setHistory] = useState<PlaybackHistoryEntry[]>([])
  const [page, setPage] = useState<
    | 'home'
    | 'now'
    | 'schedules'
    | 'genres'
    | 'mixes'
    | 'songs'
    | 'history'
    | 'future'
    | 'integrations'
    | 'remote'
  >('home')
  const [watchFolder, setWatchFolder] = useState<string>('')
  const [crossfadeSeconds, setCrossfadeSeconds] = useState(4)
  const [fileUrl, setFileUrl] = useState<string | null>(null)
  const [nextFileUrl, setNextFileUrl] = useState<string | null>(null)
  const [playbackErr, setPlaybackErr] = useState<string | null>(null)
  const [primaryDeck, setPrimaryDeck] = useState<0 | 1>(0)
  const deck0Ref = useRef<HTMLVideoElement | null>(null)
  const deck1Ref = useRef<HTMLVideoElement | null>(null)
  const primaryDeckRef = useRef<0 | 1>(0)
  const earlyAdvanceRef = useRef(false)
  const crossfadeRunningRef = useRef(false)
  const crossfadeSessionRef = useRef(0)
  const crossfadeRafRef = useRef<number | null>(null)
  const crossfadeSecondsRef = useRef(4)
  const prevFileUrlNormRef = useRef<string>('')
  crossfadeSecondsRef.current = crossfadeSeconds
  primaryDeckRef.current = primaryDeck

  const normUrl = useCallback((u: string | null): string => {
    if (!u) return ''
    try {
      return new URL(u).href
    } catch {
      return u
    }
  }, [])

  const getDeckEl = useCallback((deck: 0 | 1): HTMLVideoElement | null => {
    return deck === 0 ? deck0Ref.current : deck1Ref.current
  }, [])

  const refresh = useCallback(async () => {
    const s = await window.api.getQueueState()
    setState(s)
    const u = await window.api.getCurrentFileUrl()
    setFileUrl(u)
    setMedia(await window.api.mediaList(2000))
    setSchedules(await window.api.schedulesList())
    setHistory(await window.api.historyList(200))
  }, [])

  const syncNextPreload = useCallback(async (s: QueueState | null) => {
    if (!s || s.currentIndex == null) {
      setNextFileUrl(null)
      return
    }
    setNextFileUrl(await window.api.getFileUrlForIndex(s.currentIndex + 1))
  }, [])

  useEffect(() => {
    void (async () => {
      const settings = await window.api.getSettings()
      setWatchFolder(settings.watchFolder)
      const cf = settings.crossfadeSeconds
      setCrossfadeSeconds(typeof cf === 'number' && Number.isFinite(cf) ? cf : 4)
      await refresh()
    })()
  }, [refresh])

  useEffect(() => {
    const offState = window.api.onState((s) => {
      setState(s)
      void syncNextPreload(s)
    })
    const offUrl = window.api.onFileUrl((u) => setFileUrl(u))
    const offSchedules = window.api.onSchedulesChanged((list) => setSchedules(list))
    return () => {
      offState()
      offUrl()
      offSchedules()
    }
  }, [syncNextPreload])

  useEffect(() => {
    void syncNextPreload(state)
  }, [state?.currentIndex, state?.tracks.length, syncNextPreload])

  useEffect(() => {
    const n = normUrl(fileUrl)
    if (n === prevFileUrlNormRef.current) return
    prevFileUrlNormRef.current = n
    crossfadeSessionRef.current += 1
    if (crossfadeRafRef.current != null) {
      cancelAnimationFrame(crossfadeRafRef.current)
      crossfadeRafRef.current = null
    }
    crossfadeRunningRef.current = false
    earlyAdvanceRef.current = false
  }, [fileUrl, normUrl])

  useEffect(() => {
    const pr = primaryDeck
    const el = getDeckEl(pr)
    if (!el) return

    const wantPlay = Boolean(state?.isPlaying && fileUrl)

    const fail = (err: unknown): void => {
      const msg = err instanceof Error ? err.message : String(err)
      setPlaybackErr(msg)
      console.error('[playback]', err)
    }

    const tryPlay = (): void => {
      if (!wantPlay) {
        el.pause()
        getDeckEl(pr === 0 ? 1 : 0)?.pause()
        return
      }
      const p = el.play()
      if (p !== undefined) {
        void p
          .then(() => setPlaybackErr(null))
          .catch(fail)
      }
    }

    if (!fileUrl) {
      el.pause()
      el.removeAttribute('src')
      el.load()
      const other = getDeckEl(pr === 0 ? 1 : 0)
      if (other) {
        other.pause()
        other.removeAttribute('src')
        other.load()
      }
      return
    }

    const sameResource =
      normUrl(el.src) === normUrl(fileUrl) || normUrl(el.currentSrc) === normUrl(fileUrl)
    if (!sameResource) {
      earlyAdvanceRef.current = false
      el.src = fileUrl
      el.load()
      const onReady = (): void => {
        el.removeEventListener('canplay', onReady)
        tryPlay()
      }
      el.addEventListener('canplay', onReady, { once: true })
      return () => {
        el.removeEventListener('canplay', onReady)
      }
    }

    tryPlay()
    return undefined
  }, [fileUrl, state?.isPlaying, primaryDeck, getDeckEl, normUrl])

  useEffect(() => {
    const pr = primaryDeck
    const inactive = getDeckEl(pr === 0 ? 1 : 0)
    if (!inactive) return
    if (!nextFileUrl) {
      inactive.removeAttribute('src')
      inactive.load()
      return
    }
    if (normUrl(inactive.src) !== normUrl(nextFileUrl) && inactive.src !== nextFileUrl) {
      inactive.src = nextFileUrl
      inactive.load()
    }
  }, [nextFileUrl, primaryDeck, getDeckEl, normUrl])

  useEffect(() => {
    if (state?.isPlaying) return
    crossfadeSessionRef.current += 1
    if (crossfadeRafRef.current != null) {
      cancelAnimationFrame(crossfadeRafRef.current)
      crossfadeRafRef.current = null
    }
    crossfadeRunningRef.current = false
    const a = deck0Ref.current
    const b = deck1Ref.current
    a?.pause()
    b?.pause()
    if (a) a.volume = 1
    if (b) b.volume = 1
  }, [state?.isPlaying])

  const handleDeckTimeUpdate = (deck: 0 | 1): void => {
    if (deck !== primaryDeckRef.current) return
    const el = getDeckEl(deck)
    if (!el || !state?.isPlaying) return
    if (crossfadeRunningRef.current) return

    const cf = crossfadeSecondsRef.current
    if (cf <= 0) {
      if (!nextFileUrl || !Number.isFinite(el.duration) || el.duration <= 0) return
      if (earlyAdvanceRef.current) return
      const remaining = el.duration - el.currentTime
      if (remaining <= 0.35 && remaining > 0) {
        earlyAdvanceRef.current = true
        void (async () => {
          await window.api.onTrackEnded()
          await refresh()
        })()
      }
      return
    }

    if (crossfadeRunningRef.current) return
    if (!nextFileUrl || !Number.isFinite(el.duration) || el.duration <= 0) return
    const remaining = el.duration - el.currentTime
    if (remaining > cf || remaining <= 0) return

    const inactive = getDeckEl(deck === 0 ? 1 : 0)
    if (!inactive) return
    const hasNext =
      normUrl(inactive.src) === normUrl(nextFileUrl) || inactive.src === nextFileUrl || normUrl(inactive.currentSrc) === normUrl(nextFileUrl)
    if (!hasNext) return

    crossfadeRunningRef.current = true
    const session = ++crossfadeSessionRef.current
    inactive.volume = 0
    const playNext = inactive.play()
    if (playNext !== undefined) {
      void playNext.catch(() => {
        crossfadeRunningRef.current = false
      })
    }

    const activeEl = el
    const fadeMs = Math.max(200, cf * 1000)
    const start = performance.now()

    const step = (now: number): void => {
      if (session !== crossfadeSessionRef.current) return
      const t = (now - start) / fadeMs
      if (t >= 1) {
        crossfadeRafRef.current = null
        activeEl.volume = 0
        inactive.volume = 1
        const oldPrimary = primaryDeckRef.current
        void (async () => {
          await window.api.onTrackEnded()
          await refresh()
          const endedEl = oldPrimary === 0 ? deck0Ref.current : deck1Ref.current
          endedEl?.pause()
          endedEl?.removeAttribute('src')
          endedEl?.load()
          if (endedEl) endedEl.volume = 1
          setPrimaryDeck(oldPrimary === 0 ? 1 : 0)
          crossfadeRunningRef.current = false
        })()
        return
      }
      activeEl.volume = Math.max(0, 1 - t)
      inactive.volume = Math.min(1, t)
      crossfadeRafRef.current = requestAnimationFrame(step)
    }
    crossfadeRafRef.current = requestAnimationFrame(step)
  }

  const currentTrack: QueueTrack | null =
    state && state.currentIndex != null ? state.tracks[state.currentIndex] ?? null : null

  const durationByPath = useMemo(() => {
    const map = new Map<string, number>()
    for (const t of state?.tracks ?? []) {
      if (t.meta?.durationSeconds) map.set(t.path, t.meta.durationSeconds)
    }
    return map
  }, [state?.tracks])

  const playlistDuration = useCallback(
    (s: ScheduleEntry): number | undefined => {
      const paths = s.targetPaths?.length ? s.targetPaths : s.targetPath ? [s.targetPath] : []
      let total = 0
      for (const p of paths) {
        const d = durationByPath.get(p)
        if (!d) return undefined
        total += d
      }
      return total
    },
    [durationByPath]
  )

  const mixes = useMemo(
    () => schedules.filter((s) => (s.targetPaths?.length ?? 0) > 1),
    [schedules]
  )

  const future = useMemo(
    () =>
      schedules
        .filter((s) => s.enabled)
        .slice()
        .sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute)),
    [schedules]
  )

  const Nav = (): JSX.Element => (
    <nav className="top-tabs">
      {[
        ['home', 'Home'],
        ['now', 'Now Playing'],
        ['schedules', 'Schedules'],
        ['genres', 'Genres'],
        ['mixes', 'Mixes'],
        ['songs', 'Songs'],
        ['history', 'History'],
        ['future', 'Future'],
        ['integrations', 'Integrations'],
        ['remote', 'Remote']
      ].map(([id, label]) => (
        <button
          key={id}
          type="button"
          className={page === id ? 'active' : ''}
          onClick={() => setPage(id as typeof page)}
        >
          {label}
        </button>
      ))}
    </nav>
  )

  return (
    <div className="app app-shell">
      <header className="brand-bar">
        <div className="brand">KOFISI MUSIC PLAYER</div>
        <div className="brand-meta">Desktop automation · Remote control · Local media</div>
      </header>
      <Nav />

      <header className="path-row station-strip">
        <span>Watch folder</span>
        <code>{watchFolder || '(not set)'}</code>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => {
            void (async () => {
              const p = await window.api.pickFolder()
              if (!p) return
              await window.api.setWatchFolder(p)
              setWatchFolder(p)
            })()
          }}
        >
          Change…
        </button>
        <label className="crossfade-control">
          <span>Crossfade (s)</span>
          <input
            type="number"
            min={0}
            max={60}
            step={1}
            value={crossfadeSeconds}
            onChange={(e) => {
              const v = Math.round(Number(e.target.value))
              if (!Number.isFinite(v)) return
              setCrossfadeSeconds(Math.min(60, Math.max(0, v)))
            }}
            onBlur={() => {
              void (async () => {
                const s = await window.api.setCrossfadeSeconds(crossfadeSeconds)
                const cf = s.crossfadeSeconds
                setCrossfadeSeconds(typeof cf === 'number' && Number.isFinite(cf) ? cf : 4)
              })()
            }}
          />
        </label>
      </header>

      {page === 'remote' && <RemoteApiBar />}

      {page === 'home' && (
        <section className="home-page">
          <div className="home-hero">
            <div>
              <p className="eyebrow">Broadcast dashboard</p>
              <h1>Build weeks of music, see what plays next, and keep the sound moving.</h1>
              <p>
                Import folders, drag songs or mixes into the schedule, and the calendar uses analyzed durations to
                show start and end times.
              </p>
              <div className="hero-actions">
                <button type="button" className="btn btn-primary" onClick={() => setPage('schedules')}>
                  Open Schedule Calendar
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    void (async () => {
                      await window.api.importFolder()
                      await refresh()
                    })()
                  }}
                >
                  Import Folder
                </button>
              </div>
            </div>
            <div className="hero-now">
              <span>Now playing</span>
              <strong>{currentTrack?.title ?? 'Nothing playing yet'}</strong>
              <small>{currentTrack?.meta ? formatDuration(currentTrack.meta.durationSeconds) : 'Ready for media'}</small>
            </div>
          </div>

          <div className="home-grid">
            <article className="home-panel wide">
              <div className="schedules-head">
                <h2>Curated Mixes</h2>
                <button type="button" className="btn btn-ghost" onClick={() => setPage('mixes')}>
                  View all
                </button>
              </div>
              <div className="cover-row">
                {mixes.slice(0, 5).map((m, idx) => (
                  <div key={m.id} className="cover-card">
                    <div className={`cover-art cover-${idx % 5}`}>{m.label.slice(0, 2).toUpperCase()}</div>
                    <strong>{m.label}</strong>
                    <span>{m.targetPaths?.length ?? 0} tracks</span>
                  </div>
                ))}
                {mixes.length === 0 &&
                  (media.length > 0 ? media : state?.tracks ?? []).slice(0, 5).map((t, idx) => (
                    <div key={'path' in t ? t.path : t.id} className="cover-card">
                      <div className={`cover-art cover-${idx % 5}`}>{idx + 1}</div>
                      <strong>{t.title}</strong>
                      <span>
                        {'durationSeconds' in t && t.durationSeconds
                          ? formatDuration(t.durationSeconds)
                          : 'meta' in t && t.meta
                            ? formatDuration(t.meta.durationSeconds)
                            : 'Analyzed soon'}
                      </span>
                    </div>
                  ))}
              </div>
            </article>

            <article className="home-panel">
              <h2>Upcoming</h2>
              <ul className="compact-list">
                {future.slice(0, 6).map((s) => (
                  <li key={s.id}>
                    <strong>{s.label}</strong>
                    <span>{nextRunDate(s).toLocaleString()}</span>
                  </li>
                ))}
                {future.length === 0 && <li>No scheduled items yet.</li>}
              </ul>
            </article>

            <article className="home-panel">
              <h2>Library</h2>
              <div className="stat-stack">
                <div>
                  <strong>{state?.tracks.length ?? 0}</strong>
                  <span>items in queue</span>
                </div>
                <div>
                  <strong>{media.length}</strong>
                  <span>media library items</span>
                </div>
                <div>
                  <strong>{mixes.length}</strong>
                  <span>saved mixes/playlists</span>
                </div>
                <div>
                  <strong>{history.length}</strong>
                  <span>history entries</span>
                </div>
              </div>
            </article>
          </div>
        </section>
      )}

      {page === 'now' && (
        <>
          <div className="toolbar">
            <button
              type="button"
              className="btn"
              onClick={() => {
                void (async () => {
                  const files = await window.api.pickFiles()
                  if (files.length) await window.api.addFiles(files)
                  await refresh()
                })()
              }}
            >
              Add files…
            </button>
        <button
          type="button"
          className="btn btn-danger"
          onClick={() => {
            void (async () => {
              await window.api.overridePlayNowPick()
              await refresh()
            })()
          }}
        >
          PLAY NOW (override)
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => {
            void (async () => {
              await window.api.clear()
              await refresh()
            })()
          }}
        >
          Clear queue
        </button>
          </div>

          <div className="layout">
        <section className="panel now">
          <h2>Now playing</h2>
          {currentTrack ? (
            <>
              <div className="queue-title">{currentTrack.title}</div>
              <div className="queue-meta">{currentTrack.path}</div>
              {currentTrack.meta && (
                <div className="queue-meta">
                  Duration {formatDuration(currentTrack.meta.durationSeconds)} ·{' '}
                  {currentTrack.meta.codec ?? '?'} ·{' '}
                  {currentTrack.meta.bitrate != null
                    ? `${Math.round(currentTrack.meta.bitrate / 1000)} kbps`
                    : '? kbps'}
                </div>
              )}
              {currentTrack.metaError && (
                <div className="warn-banner">ffprobe: {currentTrack.metaError}</div>
              )}
            </>
          ) : (
            <div className="queue-meta">Nothing cued. Add files or use the watch folder.</div>
          )}

          <p className="hint">Playback stays live in the bottom player while you browse schedules, mixes, songs, history, or remote.</p>
          {playbackErr && <p className="warn-banner">Playback: {playbackErr}</p>}

          <div className="transport">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                void (async () => {
                  await window.api.play()
                  await refresh()
                })()
              }}
            >
              Play
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                void (async () => {
                  await window.api.pause()
                  await refresh()
                })()
              }}
            >
              Pause
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                void (async () => {
                  await window.api.stop()
                  await refresh()
                })()
              }}
            >
              Stop
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                void (async () => {
                  await window.api.previous()
                  await refresh()
                })()
              }}
            >
              Previous
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                void (async () => {
                  await window.api.next()
                  await refresh()
                })()
              }}
            >
              Next
            </button>
          </div>

          <p className="hint">
            Emergency hotkey: <kbd>Ctrl+Shift+O</kbd> (pick file and PLAY NOW). Duration detection uses the bundled
            ffprobe when available; override with <code>FFPROBE_PATH</code> if you prefer your own FFmpeg build.
          </p>
        </section>

        <section className="panel">
          <h2>Queue</h2>
          {!state || state.tracks.length === 0 ? (
            <p className="queue-meta">Queue is empty.</p>
          ) : (
            <ul className="queue-list">
              {state.tracks.map((t, i) => (
                <li key={t.id} className={`queue-item ${state.currentIndex === i ? 'current' : ''}`}>
                  <div className="queue-item-main">
                    <button
                      type="button"
                      className="btn btn-link queue-play-this"
                      title="Play this track now"
                      onClick={() => {
                        void (async () => {
                          await window.api.playIndex(i)
                          await refresh()
                        })()
                      }}
                    >
                      {t.title}
                    </button>
                    <div className="queue-meta" title={t.metaError}>
                      {t.meta ? formatDuration(t.meta.durationSeconds) : '—'}
                      {t.metaError ? (
                        <>
                          {' · '}
                          <span className="queue-err">ffprobe: {t.metaError}</span>
                        </>
                      ) : null}
                    </div>
                  </div>
                  <div className="queue-item-actions">
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        void (async () => {
                          await window.api.playIndex(i)
                          await refresh()
                        })()
                      }}
                    >
                      Play
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => void window.api.remove(i).then(refresh)}
                    >
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
          </div>
        </>
      )}

      {page === 'schedules' && <ScheduleBoard queue={state} onRefresh={refresh} />}
      {page === 'genres' && <Genres onRefresh={refresh} />}

      {page === 'mixes' && (
        <section className="panel page-card">
          <h2>Mixes</h2>
          <p className="hint">
            Calendar-based multi-track rows appear below. Saved SQLite playlists are separate — use them as reusable
            libraries for the queue or schedules.
          </p>
          <PlaylistsPanel onQueueChanged={refresh} />
          <h3 className="mixes-subhead">Schedule mixes</h3>
          <p className="hint">Saved playlist blocks from the calendar. Drag these on Schedules.</p>
          <div className="cards-grid">
            {mixes.map((m) => (
              <article key={m.id} className="library-card">
                <strong>{m.label}</strong>
                <span>{m.targetPaths?.length ?? 0} tracks</span>
                <small>
                  {m.hour}:{String(m.minute).padStart(2, '0')} · {m.enabled ? 'enabled' : 'off'}
                </small>
              </article>
            ))}
            {mixes.length === 0 && <p className="queue-meta">No schedule mixes yet. Create one on Schedules.</p>}
          </div>
        </section>
      )}

      {page === 'songs' && (
        <section className="panel page-card">
          <div className="schedules-head">
            <h2>Songs / Media Library</h2>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                void (async () => {
                  const files = await window.api.pickFiles()
                  if (files.length) await window.api.addFiles(files)
                  await refresh()
                })()
              }}
            >
              Add audio / video
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                void (async () => {
                  await window.api.importFolder()
                  await refresh()
                })()
              }}
            >
              Import folder
            </button>
          </div>
          <ul className="song-table">
            {media.map((t) => (
              <li key={t.path} className={t.missing ? 'missing-row' : ''}>
                <span>{t.title}</span>
                <small>
                  {t.durationSeconds ? formatDuration(t.durationSeconds) : '—'} · played {t.playCount}x
                  {t.lastPlayedAt ? ` · last ${new Date(t.lastPlayedAt).toLocaleString()}` : ''}
                  {t.missing ? ' · missing/broken' : ''}
                </small>
                <button
                  type="button"
                  className="btn"
                  disabled={t.missing}
                  onClick={() => {
                    void (async () => {
                      await window.api.overridePlayNow(t.path)
                      await refresh()
                    })()
                  }}
                >
                  Play
                </button>
              </li>
            ))}
            {media.length === 0 && <li>No media imported yet.</li>}
          </ul>
        </section>
      )}

      {page === 'history' && (
        <section className="panel page-card">
          <h2>History</h2>
          <p className="hint">What already played or ended, from SQLite playback history.</p>
          <ul className="song-table">
            {history.map((h) => (
              <li key={h.id}>
                <span>{h.path?.split(/[\\/]/).pop() ?? h.event}</span>
                <small>{new Date(h.ts).toLocaleString()}</small>
                <code>{h.event}</code>
              </li>
            ))}
          </ul>
        </section>
      )}

      {page === 'future' && (
        <section className="panel page-card">
          <h2>Future</h2>
          <p className="hint">What the scheduler is expected to run next.</p>
          <ul className="song-table">
            {future.map((s) => (
              <li key={s.id}>
                <span>{s.label}</span>
                <small>
                  Next: {nextRunDate(s).toLocaleString()}
                  {playlistDuration(s) != null
                    ? ` · Ends ${new Date(nextRunDate(s).getTime() + playlistDuration(s)! * 1000).toLocaleTimeString()}`
                    : ' · End unknown until media is analyzed'}
                </small>
                <code>{s.targetPaths?.length ?? (s.targetPath ? 1 : 0)} item(s)</code>
              </li>
            ))}
          </ul>
        </section>
      )}
      {page === 'integrations' && <Integrations />}
      <div className="bottom-player">
        <div className="bottom-now">
          <strong>{currentTrack?.title ?? 'Nothing playing'}</strong>
          <span>{currentTrack?.meta ? formatDuration(currentTrack.meta.durationSeconds) : currentTrack ? 'Analyzing...' : 'Add media to begin'}</span>
        </div>
        <div className="crossfade-stack">
          <video
            ref={deck0Ref}
            className="bottom-media crossfade-deck"
            style={{ zIndex: primaryDeck === 0 ? 2 : 1 }}
            controls={primaryDeck === 0}
            preload="auto"
            playsInline
            onPlay={() => setPlaybackErr(null)}
            onTimeUpdate={() => handleDeckTimeUpdate(0)}
            onError={() => {
              if (primaryDeckRef.current !== 0) return
              const el = deck0Ref.current
              const code = el?.error?.code
              const msg = el?.error?.message ?? 'media error'
              const full = code != null ? `${msg} (code ${code})` : msg
              setPlaybackErr(full)
              void (async () => {
                await window.api.onMediaError(full)
                await refresh()
              })()
            }}
            onEnded={() => {
              if (primaryDeckRef.current !== 0) return
              if (crossfadeRunningRef.current) return
              void (async () => {
                await window.api.onTrackEnded()
                await refresh()
              })()
            }}
          />
          <video
            ref={deck1Ref}
            className="bottom-media crossfade-deck"
            style={{ zIndex: primaryDeck === 1 ? 2 : 1 }}
            controls={primaryDeck === 1}
            preload="auto"
            playsInline
            onPlay={() => setPlaybackErr(null)}
            onTimeUpdate={() => handleDeckTimeUpdate(1)}
            onError={() => {
              if (primaryDeckRef.current !== 1) return
              const el = deck1Ref.current
              const code = el?.error?.code
              const msg = el?.error?.message ?? 'media error'
              const full = code != null ? `${msg} (code ${code})` : msg
              setPlaybackErr(full)
              void (async () => {
                await window.api.onMediaError(full)
                await refresh()
              })()
            }}
            onEnded={() => {
              if (primaryDeckRef.current !== 1) return
              if (crossfadeRunningRef.current) return
              void (async () => {
                await window.api.onTrackEnded()
                await refresh()
              })()
            }}
          />
        </div>
      </div>
    </div>
  )
}
