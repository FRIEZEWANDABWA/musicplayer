import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import type { QueueState, QueueTrack, TrackId } from '../shared/types'
import { log } from './logger'

function sortKey(t: QueueTrack): number {
  return t.addedAt
}

export class PlaybackQueue {
  private tracks: QueueTrack[] = []
  private currentIndex: number | null = null
  private isPlaying = false

  getState(): QueueState {
    return {
      tracks: this.tracks.map((t) => ({ ...t })),
      currentIndex: this.currentIndex,
      isPlaying: this.isPlaying
    }
  }

  /** Replace in-memory queue (e.g. restore from SQLite on startup). */
  restoreSnapshot(state: QueueState): void {
    this.tracks = state.tracks.map((t) => ({ ...t }))
    let cur = state.currentIndex
    if (cur != null && (cur < 0 || cur >= this.tracks.length)) {
      cur = this.tracks.length > 0 ? 0 : null
    }
    this.currentIndex = cur
    this.isPlaying =
      Boolean(state.isPlaying) && this.tracks.length > 0 && this.currentIndex != null
  }

  private assertIndex(i: number): void {
    if (i < 0 || i >= this.tracks.length) {
      throw new Error('queue: index out of range')
    }
  }

  enqueue(
    entries: Array<{
      path: string
      meta?: QueueTrack['meta']
      metaError?: string
    }>
  ): void {
    const now = Date.now()
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i]
      const id = randomUUID() as TrackId
      this.tracks.push({
        id,
        path: e.path,
        title: basename(e.path),
        addedAt: now + i,
        meta: e.meta,
        metaError: e.metaError
      })
    }
    void log('info', 'queue.enqueue', { count: entries.length })
  }

  /**
   * Insert after the currently playing item without interrupting it.
   * If nothing is playing, appends and starts at the first inserted track.
   */
  insertAfterCurrent(
    entries: Array<{
      path: string
      meta?: QueueTrack['meta']
      metaError?: string
    }>
  ): void {
    if (entries.length === 0) return
    const now = Date.now()
    const batch: QueueTrack[] = entries.map((e, i) => ({
      id: randomUUID() as TrackId,
      path: e.path,
      title: basename(e.path),
      addedAt: now + i,
      meta: e.meta,
      metaError: e.metaError
    }))
    if (this.currentIndex == null) {
      const start = this.tracks.length
      this.tracks.push(...batch)
      this.currentIndex = start
      this.isPlaying = true
      void log('info', 'queue.insert_after_current.idle', { count: batch.length, start })
      return
    }
    const insertAt = this.currentIndex + 1
    this.tracks.splice(insertAt, 0, ...batch)
    void log('info', 'queue.insert_after_current', { insertAt, count: batch.length })
  }

  /** Emergency / priority: interrupt and play this track immediately. */
  playNow(track: Omit<QueueTrack, 'id' | 'addedAt'> & { id?: TrackId }): number {
    const id = track.id ?? (randomUUID() as TrackId)
    const entry: QueueTrack = {
      id,
      path: track.path,
      title: track.title,
      addedAt: Date.now(),
      meta: track.meta,
      metaError: track.metaError
    }
    const insertAt = this.currentIndex == null ? 0 : this.currentIndex + 1
    this.tracks.splice(insertAt, 0, entry)
    this.currentIndex = insertAt
    this.isPlaying = true
    void log('warn', 'queue.play_now', { path: entry.path, title: entry.title })
    return insertAt
  }

  removeAt(index: number): void {
    this.assertIndex(index)
    const [removed] = this.tracks.splice(index, 1)
    if (this.currentIndex != null) {
      if (index < this.currentIndex) this.currentIndex -= 1
      else if (index === this.currentIndex) {
        if (this.tracks.length === 0) {
          this.currentIndex = null
          this.isPlaying = false
        } else if (this.currentIndex >= this.tracks.length) {
          this.currentIndex = this.tracks.length - 1
        }
      }
    }
    void log('info', 'queue.remove', { index, id: removed?.id })
  }

  reorder(fromIndex: number, toIndex: number): void {
    this.assertIndex(fromIndex)
    this.assertIndex(toIndex)
    if (fromIndex === toIndex) return
    const currentId =
      this.currentIndex != null ? this.tracks[this.currentIndex]?.id ?? null : null
    const [item] = this.tracks.splice(fromIndex, 1)
    this.tracks.splice(toIndex, 0, item)
    if (currentId) {
      const idx = this.tracks.findIndex((t) => t.id === currentId)
      this.currentIndex = idx >= 0 ? idx : null
    }
    void log('info', 'queue.reorder', { fromIndex, toIndex })
  }

  setPlaying(playing: boolean): void {
    this.isPlaying = playing
    void log('debug', 'queue.set_playing', { playing })
  }

  play(): void {
    if (this.tracks.length === 0) return
    if (this.currentIndex == null) this.currentIndex = 0
    this.isPlaying = true
    void log('info', 'queue.play', { currentIndex: this.currentIndex })
  }

  /** Jump to a queue row and start playback (does not reorder). */
  playIndex(index: number): void {
    this.assertIndex(index)
    this.currentIndex = index
    this.isPlaying = true
    void log('info', 'queue.play_index', { index })
  }

  pause(): void {
    this.isPlaying = false
    void log('info', 'queue.pause', { currentIndex: this.currentIndex })
  }

  stop(): void {
    this.isPlaying = false
    this.currentIndex = null
    void log('info', 'queue.stop', {})
  }

  next(): boolean {
    if (this.tracks.length === 0) return false
    const cur = this.currentIndex ?? -1
    const next = cur + 1
    if (next >= this.tracks.length) {
      this.isPlaying = false
      this.currentIndex = null
      void log('info', 'queue.next.end', {})
      return false
    }
    this.currentIndex = next
    this.isPlaying = true
    void log('info', 'queue.next', { currentIndex: this.currentIndex })
    return true
  }

  previous(): boolean {
    if (this.tracks.length === 0) return false
    const cur = this.currentIndex ?? 0
    const prev = cur - 1
    if (prev < 0) return false
    this.currentIndex = prev
    this.isPlaying = true
    void log('info', 'queue.previous', { currentIndex: this.currentIndex })
    return true
  }

  removeCurrentAndAdvance(): boolean {
    if (this.currentIndex == null) return false
    const removedIndex = this.currentIndex
    const [removed] = this.tracks.splice(removedIndex, 1)
    if (this.tracks.length === 0) {
      this.currentIndex = null
      this.isPlaying = false
      void log('warn', 'queue.remove_current.empty', { id: removed?.id })
      return false
    }
    if (removedIndex >= this.tracks.length) {
      this.currentIndex = null
      this.isPlaying = false
      void log('warn', 'queue.remove_current.end', { id: removed?.id })
      return false
    }
    this.currentIndex = removedIndex
    this.isPlaying = true
    void log('warn', 'queue.remove_current.advance', { id: removed?.id, currentIndex: this.currentIndex })
    return true
  }

  clear(): void {
    this.tracks = []
    this.currentIndex = null
    this.isPlaying = false
    void log('info', 'queue.clear', {})
  }

  /** Dedupe by path for folder watcher. */
  hasPath(path: string): boolean {
    return this.tracks.some((t) => t.path === path)
  }

  sortByAdded(): void {
    this.tracks.sort((a, b) => sortKey(a) - sortKey(b))
  }
}
