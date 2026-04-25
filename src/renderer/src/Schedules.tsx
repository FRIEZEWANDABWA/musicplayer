import { useCallback, useEffect, useState } from 'react'
import type { ScheduleAction, ScheduleEntry } from '../../shared/types'

const DAYS: { bit: number; label: string }[] = [
  { bit: 0, label: 'Sun' },
  { bit: 1, label: 'Mon' },
  { bit: 2, label: 'Tue' },
  { bit: 3, label: 'Wed' },
  { bit: 4, label: 'Thu' },
  { bit: 5, label: 'Fri' },
  { bit: 6, label: 'Sat' }
]

function formatDays(days: number[]): string {
  if (days.length === 0) return 'Every day'
  return days
    .slice()
    .sort((a, b) => a - b)
    .map((d) => DAYS.find((x) => x.bit === d)?.label ?? d)
    .join(', ')
}

function toggleDay(days: number[], d: number): number[] {
  const set = new Set(days)
  if (set.has(d)) set.delete(d)
  else set.add(d)
  return [...set].sort((a, b) => a - b)
}

function toScheduleAction(value: string): ScheduleAction {
  if (
    value === 'enqueue_next' ||
    value === 'play_now_playlist' ||
    value === 'enqueue_playlist'
  ) {
    return value
  }
  return 'play_now'
}

export function Schedules(): JSX.Element {
  const [list, setList] = useState<ScheduleEntry[]>([])
  const [bulkLabel, setBulkLabel] = useState('Weekly show')
  const [bulkHour, setBulkHour] = useState(8)
  const [bulkMinute, setBulkMinute] = useState(0)
  const [bulkDays, setBulkDays] = useState<number[]>([1, 2, 3, 4, 5])
  const [bulkPaths, setBulkPaths] = useState('')

  const refresh = useCallback(async () => {
    const s = await window.api.schedulesList()
    setList(s)
  }, [])

  useEffect(() => {
    void refresh()
    const off = window.api.onSchedulesChanged((l) => setList(l))
    return off
  }, [refresh])

  const pushUpdate = async (entry: ScheduleEntry): Promise<void> => {
    const next = await window.api.schedulesUpdate(entry)
    setList(next)
  }

  const bulkPathList = bulkPaths
    .split(/\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean)

  const createWeeklyPlaylist = async (): Promise<void> => {
    if (bulkPathList.length === 0) return
    const added = await window.api.schedulesAdd()
    const entry = added[added.length - 1]
    if (!entry) return
    const playlist: ScheduleEntry = {
      ...entry,
      enabled: true,
      label: bulkLabel.trim() || 'Weekly playlist',
      hour: bulkHour,
      minute: bulkMinute,
      daysOfWeek: bulkDays,
      targetPath: bulkPathList[0],
      targetPaths: bulkPathList,
      action: 'play_now_playlist'
    }
    const next = await window.api.schedulesUpdate(playlist)
    setList(next)
  }

  return (
    <section className="panel schedules-panel">
      <div className="schedules-head">
        <h2>Phase 2 — Schedules</h2>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            void (async () => {
              const next = await window.api.schedulesAdd()
              setList(next)
            })()
          }}
        >
          Add schedule
        </button>
      </div>
      <p className="hint schedules-intro">
        Local machine time. Empty weekdays = every day. <strong>Play now</strong> interrupts like override;{' '}
        <strong>Enqueue next</strong> inserts after the current track (or starts if idle).
      </p>
      <div className="weekly-builder">
        <div>
          <h3>Weekly Playlist Builder</h3>
          <p className="hint">
            Built for long shows: pick or paste hundreds of audio paths, choose weekdays and a start time, then save
            as one reusable playlist block.
          </p>
        </div>
        <div className="schedule-grid">
          <label className="field field-span">
            <span>Playlist name</span>
            <input value={bulkLabel} onChange={(e) => setBulkLabel(e.target.value)} />
          </label>
          <div className="schedule-toolbar field-span">
            <label className="field field-tight">
              <span>Start time</span>
              <span className="time-inputs">
                <input
                  type="number"
                  min={0}
                  max={23}
                  value={bulkHour}
                  onChange={(e) => setBulkHour(Number(e.target.value))}
                />
                <span>:</span>
                <input
                  type="number"
                  min={0}
                  max={59}
                  value={bulkMinute}
                  onChange={(e) => setBulkMinute(Number(e.target.value))}
                />
              </span>
            </label>
            <button
              type="button"
              className="btn"
              onClick={() => {
                void (async () => {
                  const files = await window.api.pickFiles()
                  if (files.length > 0) {
                    setBulkPaths((cur) => [cur.trim(), ...files].filter(Boolean).join('\n'))
                  }
                })()
              }}
            >
              Pick many files…
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={bulkPathList.length === 0}
              onClick={() => void createWeeklyPlaylist()}
            >
              Save weekly playlist ({bulkPathList.length})
            </button>
          </div>
          <div className="field field-span">
            <span>Days</span>
            <div className="day-toggles">
              {DAYS.map(({ bit, label }) => (
                <label key={bit} className="day-chip">
                  <input
                    type="checkbox"
                    checked={bulkDays.includes(bit)}
                    onChange={() => setBulkDays((d) => toggleDay(d, bit))}
                  />
                  {label}
                </label>
              ))}
            </div>
            <span className="queue-meta">{formatDays(bulkDays)}</span>
          </div>
          <label className="field field-span">
            <span>Audio paths (one per line)</span>
            <textarea
              rows={8}
              className="bulk-paths"
              value={bulkPaths}
              onChange={(e) => setBulkPaths(e.target.value)}
              placeholder={'C:\\Music\\morning-001.mp3\nC:\\Music\\morning-002.mp3\n...'}
            />
          </label>
        </div>
      </div>
      {list.length === 0 ? (
        <p className="queue-meta">No schedules yet. Add one and pick an audio file.</p>
      ) : (
        <ul className="schedule-list">
          {list.map((s) => (
            <li key={s.id} className="schedule-row">
              <div className="schedule-grid">
                <label className="field field-span">
                  <span>Label</span>
                  <input
                    type="text"
                    value={s.label}
                    onChange={(e) => void pushUpdate({ ...s, label: e.target.value })}
                  />
                </label>
                <div className="schedule-toolbar field-span">
                  <label className="field-inline">
                    <input
                      type="checkbox"
                      checked={s.enabled}
                      onChange={(e) => void pushUpdate({ ...s, enabled: e.target.checked })}
                    />
                    <span>Enabled</span>
                  </label>
                  <label className="field field-tight">
                    <span>Time (local)</span>
                    <span className="time-inputs">
                      <input
                        type="number"
                        min={0}
                        max={23}
                        value={s.hour}
                        onChange={(e) => void pushUpdate({ ...s, hour: Number(e.target.value) })}
                      />
                      <span>:</span>
                      <input
                        type="number"
                        min={0}
                        max={59}
                        value={s.minute}
                        onChange={(e) => void pushUpdate({ ...s, minute: Number(e.target.value) })}
                      />
                    </span>
                  </label>
                  <label className="field field-tight">
                    <span>Action</span>
                    <select
                      value={s.action}
                      onChange={(e) =>
                        void pushUpdate({
                          ...s,
                          action: toScheduleAction(e.target.value)
                        })
                      }
                    >
                      <option value="play_now">Play now (interrupt)</option>
                      <option value="enqueue_next">Enqueue after current</option>
                      <option value="play_now_playlist">Play playlist now</option>
                      <option value="enqueue_playlist">Enqueue playlist</option>
                    </select>
                  </label>
                </div>
                <div className="field field-span">
                  <span>Days</span>
                  <div className="day-toggles">
                    {DAYS.map(({ bit, label }) => (
                      <label key={bit} className="day-chip">
                        <input
                          type="checkbox"
                          checked={s.daysOfWeek.includes(bit)}
                          onChange={() => void pushUpdate({ ...s, daysOfWeek: toggleDay(s.daysOfWeek, bit) })}
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                  <span className="queue-meta">{formatDays(s.daysOfWeek)}</span>
                </div>
                <div className="field field-span">
                  <span>{s.targetPaths && s.targetPaths.length > 1 ? 'Playlist' : 'Target'}</span>
                  <div className="target-row">
                    <code className="target-path">
                      {s.targetPaths && s.targetPaths.length > 1
                        ? `${s.targetPaths.length} tracks — first: ${s.targetPaths[0]}`
                        : s.targetPath || '(pick a file)'}
                    </code>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        void (async () => {
                          const next = await window.api.schedulesPickTarget(s.id)
                          setList(next)
                        })()
                      }}
                    >
                      Pick file…
                    </button>
                  </div>
                  {s.enabled && !s.targetPath ? (
                    <p className="warn-inline">Enable only after choosing a file, or the slot will not run.</p>
                  ) : null}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-ghost schedule-remove"
                onClick={() => {
                  void (async () => {
                    const next = await window.api.schedulesRemove(s.id)
                    setList(next)
                  })()
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
