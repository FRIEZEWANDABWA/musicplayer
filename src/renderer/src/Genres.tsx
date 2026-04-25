import { useCallback, useEffect, useState } from 'react'
import type { GenreFolderItem, GenreRule } from '../../shared/types'

function pad(n: number): string {
  return n.toString().padStart(2, '0')
}

function label(rule: GenreRule): string {
  return `${pad(rule.startHour)}:${pad(rule.startMinute)} - ${pad(rule.endHour)}:${pad(rule.endMinute)}`
}

export function Genres({ onRefresh }: { onRefresh: () => Promise<void> }): JSX.Element {
  const [rules, setRules] = useState<GenreRule[]>([])
  const [openId, setOpenId] = useState<string | null>(null)
  const [items, setItems] = useState<Record<string, GenreFolderItem[]>>({})

  const load = useCallback(async () => {
    setRules(await window.api.genresList())
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const update = async (rule: GenreRule): Promise<void> => {
    setRules(await window.api.genresUpdate(rule))
  }

  const openGenre = async (id: string): Promise<void> => {
    setOpenId((cur) => (cur === id ? null : id))
    setItems((cur) => cur)
    const list = await window.api.genresContents(id)
    setItems((cur) => ({ ...cur, [id]: list }))
  }

  return (
    <section className="panel page-card">
      <div className="schedules-head">
        <div>
          <h2>Genres / Time Rules</h2>
          <p className="hint">
            Use this for radio-style automation: map a genre to a folder and time range. During that range, the app
            randomly picks from that folder and continues when the previous track ends.
          </p>
        </div>
        <button
          type="button"
          className="btn"
          onClick={() => {
            void (async () => setRules(await window.api.genresResetDefaults()))()
          }}
        >
          Reset default genres
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            void (async () => setRules(await window.api.genresAdd()))()
          }}
        >
          Add genre
        </button>
      </div>
      <div className="genre-grid">
        {rules.map((rule) => (
          <article key={rule.id} className="genre-card">
            <div className="genre-card-head">
              <label className="field-inline">
                <input
                  type="checkbox"
                  checked={rule.enabled}
                  onChange={(e) => void update({ ...rule, enabled: e.target.checked })}
                />
                Enabled
              </label>
              <span>{label(rule)}</span>
            </div>
            <label className="field">
              <span>Genre</span>
              <input value={rule.name} onChange={(e) => void update({ ...rule, name: e.target.value })} />
            </label>
            <div className="time-pair">
              <label className="field">
                <span>Start</span>
                <span className="time-inputs">
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={rule.startHour}
                    onChange={(e) => void update({ ...rule, startHour: Number(e.target.value) })}
                  />
                  <span>:</span>
                  <input
                    type="number"
                    min={0}
                    max={59}
                    value={rule.startMinute}
                    onChange={(e) => void update({ ...rule, startMinute: Number(e.target.value) })}
                  />
                </span>
              </label>
              <label className="field">
                <span>End</span>
                <span className="time-inputs">
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={rule.endHour}
                    onChange={(e) => void update({ ...rule, endHour: Number(e.target.value) })}
                  />
                  <span>:</span>
                  <input
                    type="number"
                    min={0}
                    max={59}
                    value={rule.endMinute}
                    onChange={(e) => void update({ ...rule, endMinute: Number(e.target.value) })}
                  />
                </span>
              </label>
            </div>
            <div className="folder-row">
              <code>{rule.folder || 'No folder selected'}</code>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void (async () => {
                    setRules(await window.api.genresPickFolder(rule.id))
                  })()
                }}
              >
                Folder
              </button>
            </div>
            <div className="genre-actions">
              <button type="button" className="btn" onClick={() => void openGenre(rule.id)}>
                {openId === rule.id ? 'Hide folder' : 'Open genre'}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!rule.folder}
                onClick={() => {
                  void (async () => {
                    await window.api.genresRunNow(rule.id)
                    await onRefresh()
                  })()
                }}
              >
                Random play now
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  void (async () => setRules(await window.api.genresRemove(rule.id)))()
                }}
              >
                Delete
              </button>
            </div>
            {openId === rule.id && (
              <div className="genre-folder-list">
                {(items[rule.id] ?? []).length === 0 ? (
                  <p className="muted-copy">No media found in this folder yet.</p>
                ) : (
                  <>
                    <p className="muted-copy">
                      {(items[rule.id] ?? []).filter((item) => item.played).length} played /{' '}
                      {(items[rule.id] ?? []).length} total. Random mode tries unplayed items first.
                    </p>
                    <ul>
                      {(items[rule.id] ?? []).map((item) => (
                        <li key={item.path} className={item.played ? 'played' : ''}>
                          <span>{item.title}</span>
                          <small>{item.played ? 'played' : 'not played yet'}</small>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  )
}
