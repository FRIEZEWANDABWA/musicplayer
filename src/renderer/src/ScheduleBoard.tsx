import { useCallback, useEffect, useMemo, useState } from 'react'
import type { QueueState, QueueTrack, ScheduleAction, ScheduleEntry } from '../../shared/types'

const DAYS = [
  { bit: 1, label: 'Monday' },
  { bit: 2, label: 'Tuesday' },
  { bit: 3, label: 'Wednesday' },
  { bit: 4, label: 'Thursday' },
  { bit: 5, label: 'Friday' },
  { bit: 6, label: 'Saturday' },
  { bit: 0, label: 'Sunday' }
]

const HOURS = Array.from({ length: 24 }, (_, i) => (i + 5) % 24)

function pad(n: number): string {
  return n.toString().padStart(2, '0')
}

function actionLabel(action: ScheduleAction): string {
  if (action === 'play_now_playlist') return 'Playlist'
  if (action === 'enqueue_playlist') return 'Queue playlist'
  if (action === 'enqueue_next') return 'Queue next'
  return 'Play now'
}

function titleFromPath(path: string): string {
  return path.split(/[\\/]/).pop() || path
}

function formatDuration(sec: number | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return 'end unknown'
  const mins = Math.round(sec / 60)
  if (mins < 60) return `${mins}m`
  return `${Math.floor(mins / 60)}h ${mins % 60}m`
}

function addSeconds(hour: number, minute: number, seconds: number | undefined): string {
  if (seconds == null) return 'end unknown'
  const d = new Date()
  d.setHours(hour, minute, 0, 0)
  d.setSeconds(d.getSeconds() + seconds)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function blockHeight(durationSeconds: number | undefined): number {
  const minutes = Math.max(15, Math.ceil((durationSeconds ?? 3600) / 60))
  return Math.min(190, Math.max(38, Math.round(minutes * 0.55)))
}

function minutesLabel(totalMinutes: number): string {
  const mins = Math.max(0, Math.floor(totalMinutes))
  return `${pad(Math.floor(mins / 60) % 24)}:${pad(mins % 60)}`
}

function sourceFromTrack(t: QueueTrack): DragSource {
  return {
    label: t.title,
    paths: [t.path],
    type: 'song'
  }
}

type DragSource = {
  label: string
  paths: string[]
  type: 'mix' | 'song'
}

type Props = {
  queue: QueueState | null
  onRefresh?: () => Promise<void>
}

export function ScheduleBoard({ queue, onRefresh }: Props): JSX.Element {
  const [schedules, setSchedules] = useState<ScheduleEntry[]>([])
  const [selected, setSelected] = useState<ScheduleEntry | null>(null)
  const [bulkPaths, setBulkPaths] = useState('')
  const [bulkName, setBulkName] = useState('New month playlist')

  const loadSchedules = useCallback(async () => {
    setSchedules(await window.api.schedulesList())
  }, [])

  useEffect(() => {
    void loadSchedules()
    const off = window.api.onSchedulesChanged((list) => setSchedules(list))
    return off
  }, [loadSchedules])

  const sources = useMemo(() => {
    const mixSources: DragSource[] = schedules
      .filter((s) => (s.targetPaths?.length ?? 0) > 1)
      .map((s) => ({
        label: s.label,
        paths: s.targetPaths ?? [s.targetPath].filter(Boolean),
        type: 'mix' as const
      }))
    const queueSources = (queue?.tracks ?? []).slice(0, 80).map(sourceFromTrack)
    return [...mixSources, ...queueSources]
  }, [queue?.tracks, schedules])

  const durationByPath = useMemo(() => {
    const map = new Map<string, number>()
    for (const t of queue?.tracks ?? []) {
      if (t.meta?.durationSeconds) map.set(t.path, t.meta.durationSeconds)
    }
    return map
  }, [queue?.tracks])

  const durationFor = useCallback(
    (s: ScheduleEntry): number | undefined => {
      if (s.durationSeconds) return s.durationSeconds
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

  const durationForPaths = useCallback(
    (paths: string[]): number | undefined => {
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

  const autoStartForDrop = useCallback(
    (day: number, hour: number): { hour: number; minute: number; snapped: boolean } => {
      const target = hour * 60
      let start = target
      let snapped = false
      const daySchedules = schedules
        .filter((s) => s.enabled && (s.daysOfWeek.length === 0 || s.daysOfWeek.includes(day)))
        .map((s) => {
          const blockStart = s.hour * 60 + s.minute
          // Unknown durations still reserve one hour so drops don't stack.
          const durationMinutes = Math.max(1, Math.ceil((durationFor(s) ?? 3600) / 60))
          return { start: blockStart, end: blockStart + durationMinutes }
        })
        .sort((a, b) => a.start - b.start)

      for (const block of daySchedules) {
        if (block.end <= start) continue
        if (block.start <= start || (block.start >= target && block.start < target + 60)) {
          start = block.end
          snapped = true
        }
      }
      start = Math.min(start, 23 * 60 + 59)
      return { hour: Math.floor(start / 60), minute: start % 60, snapped }
    },
    [durationFor, schedules]
  )

  const createScheduleFromSource = async (source: DragSource, day: number, hour: number): Promise<void> => {
    const slot = autoStartForDrop(day, hour)
    const added = await window.api.schedulesAdd()
    const entry = added[added.length - 1]
    if (!entry) return
    const many = source.paths.length > 1
    const durationSeconds = durationForPaths(source.paths)
    const next: ScheduleEntry = {
      ...entry,
      enabled: true,
      label: source.label,
      hour: slot.hour,
      minute: slot.minute,
      daysOfWeek: [day],
      targetPath: source.paths[0] ?? '',
      targetPaths: source.paths,
      durationSeconds,
      action: many ? 'play_now_playlist' : 'play_now'
    }
    setSchedules(await window.api.schedulesUpdate(next))
  }

  const addPickedFilesToCell = async (day: number, hour: number): Promise<void> => {
    const files = await window.api.pickFiles()
    if (files.length === 0) return
    await window.api.addFiles(files)
    await onRefresh?.()
    await createScheduleFromSource(
      {
        label: files.length === 1 ? titleFromPath(files[0]) : `${files.length} selected mixes`,
        paths: files,
        type: files.length === 1 ? 'song' : 'mix'
      },
      day,
      hour
    )
  }

  const quickMonth = async (): Promise<void> => {
    const paths = bulkPaths
      .split(/\r?\n/)
      .map((p) => p.trim())
      .filter(Boolean)
    if (paths.length === 0) return
    const added = await window.api.schedulesAdd()
    const entry = added[added.length - 1]
    if (!entry) return
    const next: ScheduleEntry = {
      ...entry,
      enabled: true,
      label: bulkName.trim() || 'Month playlist',
      hour: 0,
      minute: 0,
      daysOfWeek: [],
      targetPath: paths[0],
      targetPaths: paths,
      durationSeconds: durationForPaths(paths),
      action: 'play_now_playlist'
    }
    setSchedules(await window.api.schedulesUpdate(next))
  }

  return (
    <div className="schedule-workspace">
      <aside className="source-pane">
        <div className="pane-head">
          <h2>Mixes & Sources</h2>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              void (async () => {
                const files = await window.api.pickFiles()
                if (files.length > 0) {
                  await window.api.addFiles(files)
                  await onRefresh?.()
                  setBulkPaths((cur) => [cur.trim(), ...files].filter(Boolean).join('\n'))
                }
              })()
            }}
          >
            Import
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              void (async () => {
                await window.api.importFolder()
                await onRefresh?.()
              })()
            }}
          >
            Folder
          </button>
        </div>
        <input className="soft-input" placeholder="Search mixes, songs, sources..." />
        <div className="source-list">
          {sources.length === 0 ? (
            <p className="muted-copy">Add files on the Songs page, or import a playlist below.</p>
          ) : (
            sources.map((src, idx) => (
              <div
                key={`${src.label}-${idx}`}
                className={`source-card source-${src.type}`}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('application/json', JSON.stringify(src))
                  e.dataTransfer.effectAllowed = 'copy'
                }}
              >
                <span className="play-dot">▶</span>
                <div>
                  <strong>{src.label}</strong>
                  <p>{src.paths.length} item{src.paths.length === 1 ? '' : 's'} · drag to calendar</p>
                </div>
              </div>
            ))
          )}
        </div>
        <div className="bulk-card">
          <h3>Whole Month Playlist</h3>
          <p className="muted-copy">Paste 200+ file paths, one per line. This creates a non-stop playlist block.</p>
          <input className="soft-input" value={bulkName} onChange={(e) => setBulkName(e.target.value)} />
          <textarea
            className="bulk-paths"
            rows={7}
            value={bulkPaths}
            onChange={(e) => setBulkPaths(e.target.value)}
            placeholder={'D:\\DJ_Mixes\\song-001.mp3\nD:\\DJ_Mixes\\song-002.mp4\n...'}
          />
          <button className="btn btn-primary" type="button" onClick={() => void quickMonth()}>
            Save Month Non-Stop Playlist
          </button>
        </div>
      </aside>

      <section className="calendar-pane">
        <div className="calendar-title">
          <div>
            <h2>Weekly Schedule Playlist</h2>
            <p>Drag a mix/song into a day and hour. New drops snap to the previous item’s calculated end time.</p>
          </div>
          <button type="button" className="round-play">
            ▶
          </button>
        </div>
        <div className="week-grid">
          <div className="corner-cell">Time</div>
          {DAYS.map((d) => (
            <div key={d.bit} className="day-head">
              {d.label}
            </div>
          ))}
          {HOURS.map((hour) => (
            <div className="time-row" key={hour}>
              <div className="time-cell">{pad(hour)}.00</div>
              {DAYS.map((d) => {
                const blocks = schedules.filter(
                  (s) => s.enabled && s.hour === hour && (s.daysOfWeek.length === 0 || s.daysOfWeek.includes(d.bit))
                )
                return (
                  <div
                    key={`${d.bit}-${hour}`}
                    className="calendar-cell"
                    onDragOver={(e) => {
                      e.preventDefault()
                      e.dataTransfer.dropEffect = 'copy'
                    }}
                    onDrop={(e) => {
                      e.preventDefault()
                      const raw = e.dataTransfer.getData('application/json')
                      if (!raw) return
                      const src = JSON.parse(raw) as DragSource
                      void createScheduleFromSource(src, d.bit, hour)
                    }}
                  >
                    {blocks.length === 0 && <span className="drop-hint">Drop here</span>}
                    <button
                      type="button"
                      className="cell-add"
                      title="Add mix/song here"
                      onClick={(e) => {
                        e.stopPropagation()
                        void addPickedFilesToCell(d.bit, hour)
                      }}
                    >
                      +
                    </button>
                    {blocks.map((b) => (
                      (() => {
                        const duration = durationFor(b)
                        return (
                      <button
                        type="button"
                        key={b.id}
                        style={{ minHeight: `${blockHeight(duration)}px` }}
                        className={`schedule-block ${
                          (b.targetPaths?.length ?? 0) > 1 ? 'block-green' : 'block-pink'
                        }`}
                        onClick={() => setSelected(b)}
                      >
                        <strong>{b.label}</strong>
                        <span>
                          {d.label.slice(0, 3)} {pad(b.hour)}:{pad(b.minute)}-{addSeconds(b.hour, b.minute, duration)}
                        </span>
                        <span>
                          {formatDuration(duration)} · {actionLabel(b.action)}
                        </span>
                        <span>
                          Next drop starts at {minutesLabel(Math.min((b.hour * 60 + b.minute) + Math.ceil((duration ?? 3600) / 60), 23 * 60 + 59))}
                        </span>
                      </button>
                        )
                      })()
                    ))}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </section>

      {selected && (
        <aside className="detail-pane">
          <button className="btn btn-ghost" type="button" onClick={() => setSelected(null)}>
            Close
          </button>
          <h2>{selected.label}</h2>
          <p className="muted-copy">
            {selected.targetPaths?.length ?? (selected.targetPath ? 1 : 0)} item(s) · {actionLabel(selected.action)}
          </p>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => {
              void (async () => {
                setSchedules(await window.api.schedulesRemove(selected.id))
                setSelected(null)
              })()
            }}
          >
            Remove schedule
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              void (async () => {
                const files = await window.api.pickFiles()
                if (files.length === 0) return
                await window.api.addFiles(files)
                await onRefresh?.()
                const next: ScheduleEntry = {
                  ...selected,
                  targetPaths: [...(selected.targetPaths ?? [selected.targetPath]).filter(Boolean), ...files],
                  targetPath: selected.targetPath || files[0],
                  action: 'play_now_playlist'
                }
                setSchedules(await window.api.schedulesUpdate(next))
                setSelected(next)
              })()
            }}
          >
            Add mixes to this block
          </button>
          <ol className="mini-list">
            {(selected.targetPaths ?? [selected.targetPath]).filter(Boolean).slice(0, 60).map((p) => (
              <li key={p}>{titleFromPath(p)}</li>
            ))}
          </ol>
        </aside>
      )}
    </div>
  )
}
