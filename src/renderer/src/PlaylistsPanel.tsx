import { useCallback, useEffect, useState } from 'react'
import type { PlaylistTrackRow, SavedPlaylist } from '../../shared/types'

type Props = { onQueueChanged: () => Promise<void> | void }

export function PlaylistsPanel({ onQueueChanged }: Props): JSX.Element {
  const [list, setList] = useState<SavedPlaylist[]>([])
  const [openId, setOpenId] = useState<string | null>(null)
  const [tracks, setTracks] = useState<PlaylistTrackRow[]>([])
  const [renameDraft, setRenameDraft] = useState<Record<string, string>>({})

  const loadList = useCallback(async () => {
    setList(await window.api.playlistsList())
  }, [])

  useEffect(() => {
    void loadList()
  }, [loadList])

  useEffect(() => {
    if (!openId) {
      setTracks([])
      return
    }
    void (async () => {
      setTracks(await window.api.playlistsGetTracks(openId))
    })()
  }, [openId])

  return (
    <div className="playlists-panel">
      <div className="schedules-head">
        <h3>Saved playlists</h3>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            void (async () => {
              await window.api.playlistsCreate()
              await loadList()
            })()
          }}
        >
          New playlist
        </button>
      </div>
      <p className="hint">
        Playlists live in SQLite (`playlists` / `playlist_tracks`). Use them for week blocks, then drag calendar
        entries or play the whole list into the queue.
      </p>
      <ul className="playlist-library-list">
        {list.map((p) => (
          <li key={p.id} className={openId === p.id ? 'open' : ''}>
            <div className="playlist-row">
              <button type="button" className="btn btn-link playlist-title-btn" onClick={() => setOpenId(openId === p.id ? null : p.id)}>
                <strong>{p.name}</strong>
                <span>{p.trackCount} tracks</span>
              </button>
              <div className="playlist-row-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    void (async () => {
                      await window.api.playlistsPlayNow(p.id)
                      await onQueueChanged()
                    })()
                  }}
                >
                  Play now
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    void (async () => {
                      await window.api.playlistsEnqueue(p.id)
                      await onQueueChanged()
                    })()
                  }}
                >
                  Enqueue
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    void (async () => {
                      await window.api.playlistsPickFiles(p.id)
                      if (openId === p.id) setTracks(await window.api.playlistsGetTracks(p.id))
                      await loadList()
                    })()
                  }}
                >
                  Add files…
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    void (async () => {
                      if (!confirm(`Delete playlist “${p.name}”?`)) return
                      await window.api.playlistsDelete(p.id)
                      if (openId === p.id) setOpenId(null)
                      await loadList()
                    })()
                  }}
                >
                  Delete
                </button>
              </div>
            </div>
            {openId === p.id && (
              <div className="playlist-detail">
                <label className="playlist-rename">
                  <span>Name</span>
                  <input
                    type="text"
                    value={renameDraft[p.id] ?? p.name}
                    onChange={(e) => setRenameDraft((d) => ({ ...d, [p.id]: e.target.value }))}
                    onBlur={() => {
                      const v = (renameDraft[p.id] ?? p.name).trim()
                      if (!v || v === p.name) return
                      void (async () => {
                        await window.api.playlistsRename(p.id, v)
                        await loadList()
                      })()
                    }}
                  />
                </label>
                <ul className="playlist-tracks">
                  {tracks.map((t, idx) => (
                    <li key={`${t.sortOrder}-${t.path}`}>
                      <span className="playlist-track-title">{t.title}</span>
                      <div className="playlist-track-actions">
                        <button
                          type="button"
                          className="btn btn-ghost"
                          disabled={idx === 0}
                          onClick={() => {
                            void (async () => {
                              setTracks(await window.api.playlistsReorder(p.id, idx, idx - 1))
                              await loadList()
                            })()
                          }}
                        >
                          Up
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          disabled={idx >= tracks.length - 1}
                          onClick={() => {
                            void (async () => {
                              setTracks(await window.api.playlistsReorder(p.id, idx, idx + 1))
                              await loadList()
                            })()
                          }}
                        >
                          Down
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => {
                            void (async () => {
                              setTracks(await window.api.playlistsRemoveTrack(p.id, t.sortOrder))
                              await loadList()
                            })()
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    </li>
                  ))}
                  {tracks.length === 0 && <li className="queue-meta">No tracks yet — use “Add files…”.</li>}
                </ul>
              </div>
            )}
          </li>
        ))}
        {list.length === 0 && <li className="queue-meta">No saved playlists yet.</li>}
      </ul>
    </div>
  )
}
