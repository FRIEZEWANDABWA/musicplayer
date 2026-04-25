export type TrackId = string

export interface TrackMeta {
  durationSeconds: number
  codec?: string
  bitrate?: number
  formatName?: string
  sampleRate?: number
}

export interface QueueTrack {
  id: TrackId
  path: string
  title: string
  addedAt: number
  meta?: TrackMeta
  metaError?: string
}

export interface QueueState {
  tracks: QueueTrack[]
  currentIndex: number | null
  isPlaying: boolean
}

export interface MediaItem {
  path: string
  title: string
  kind: 'audio' | 'video' | 'unknown'
  durationSeconds?: number
  codec?: string
  bitrate?: number
  formatName?: string
  sampleRate?: number
  missing: boolean
  lastSeenAt: string
  lastPlayedAt?: string
  playCount: number
  error?: string
}

export type LogLevel = 'info' | 'warn' | 'error' | 'debug'

export interface LogRecord {
  ts: string
  level: LogLevel
  event: string
  data?: Record<string, unknown>
}

export interface AppSettings {
  watchFolder: string
  /** HTTP API + static admin (Phase 4). */
  remoteApiEnabled?: boolean
  /** Default 3840. */
  remotePort?: number
  /** Bearer secret; generated on first run if missing. */
  remoteToken?: string
  /**
   * Crossfade overlap between consecutive queue tracks (seconds).
   * 0 disables overlap (gap-reduction still uses preload + early advance when possible).
   */
  crossfadeSeconds?: number
}

/** Row in `playlists` table. */
export interface SavedPlaylist {
  id: string
  name: string
  createdAt: string
  updatedAt: string
  trackCount: number
}

/** Row in `playlist_tracks` table. */
export interface PlaylistTrackRow {
  sortOrder: number
  path: string
  title: string
}

export type ScheduleId = string

export type ScheduleAction = 'play_now' | 'enqueue_next' | 'play_now_playlist' | 'enqueue_playlist'

export interface ScheduleEntry {
  id: ScheduleId
  enabled: boolean
  label: string
  hour: number
  minute: number
  /** 0 = Sunday … 6 = Saturday (`Date.getDay()`). Empty = every day. */
  daysOfWeek: number[]
  targetPath: string
  targetPaths?: string[]
  /** Total known duration of targetPath/targetPaths after ffprobe analysis. */
  durationSeconds?: number
  action: ScheduleAction
}

export interface PlaybackHistoryEntry {
  id: string
  ts: string
  event: string
  path?: string
  extra?: Record<string, unknown>
}

export interface GenreRule {
  id: string
  enabled: boolean
  name: string
  folder: string
  startHour: number
  startMinute: number
  endHour: number
  endMinute: number
}

export interface GenreFolderItem {
  path: string
  title: string
  played: boolean
}
