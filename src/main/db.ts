import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import BetterSqlite3 from 'better-sqlite3'
import type {
  AppSettings,
  GenreRule,
  MediaItem,
  PlaybackHistoryEntry,
  PlaylistTrackRow,
  QueueState,
  QueueTrack,
  SavedPlaylist,
  ScheduleEntry,
  TrackId
} from '../shared/types'

type SqliteDatabase = InstanceType<typeof BetterSqlite3>

let db: SqliteDatabase | null = null

export function getDb(): SqliteDatabase {
  if (!db) throw new Error('Database not open')
  return db
}

function initSchema(d: SqliteDatabase): void {
  d.exec(`
    CREATE TABLE IF NOT EXISTS kv (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS queue_tracks (
      sort_order INTEGER NOT NULL PRIMARY KEY,
      id TEXT NOT NULL,
      path TEXT NOT NULL,
      title TEXT NOT NULL,
      added_at REAL NOT NULL,
      meta_json TEXT,
      meta_error TEXT
    );

    CREATE TABLE IF NOT EXISTS queue_playback (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      current_index INTEGER,
      is_playing INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS media_items (
      path TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'unknown',
      duration_seconds REAL,
      codec TEXT,
      bitrate INTEGER,
      format_name TEXT,
      sample_rate INTEGER,
      missing INTEGER NOT NULL DEFAULT 0,
      last_seen_at TEXT NOT NULL,
      last_played_at TEXT,
      play_count INTEGER NOT NULL DEFAULT 0,
      error TEXT
    );

    CREATE TABLE IF NOT EXISTS schedules (
      sort_order INTEGER NOT NULL PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
      payload TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS playback_history (
      id TEXT PRIMARY KEY NOT NULL,
      ts TEXT NOT NULL,
      event TEXT NOT NULL,
      path TEXT,
      extra_json TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_history_ts ON playback_history (ts DESC);
    CREATE INDEX IF NOT EXISTS idx_media_title ON media_items (title);
    CREATE INDEX IF NOT EXISTS idx_media_last_played ON media_items (last_played_at);

    CREATE TABLE IF NOT EXISTS playlists (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS playlist_tracks (
      playlist_id TEXT NOT NULL,
      sort_order INTEGER NOT NULL,
      path TEXT NOT NULL,
      title TEXT NOT NULL,
      PRIMARY KEY (playlist_id, sort_order),
      FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_playlist_tracks_path ON playlist_tracks (path);
  `)
  const row = d.prepare('SELECT 1 FROM queue_playback WHERE singleton = 1').get()
  if (!row) {
    d.prepare('INSERT INTO queue_playback (singleton, current_index, is_playing) VALUES (1, NULL, 0)').run()
  }
}

function isValidSchedule(x: unknown): x is ScheduleEntry {
  if (!x || typeof x !== 'object') return false
  const o = x as Record<string, unknown>
  if (typeof o.id !== 'string' || typeof o.label !== 'string') return false
  if (typeof o.enabled !== 'boolean') return false
  if (typeof o.hour !== 'number' || typeof o.minute !== 'number') return false
  if (!Array.isArray(o.daysOfWeek)) return false
  if (typeof o.targetPath !== 'string') return false
  if (
    o.action !== 'play_now' &&
    o.action !== 'enqueue_next' &&
    o.action !== 'play_now_playlist' &&
    o.action !== 'enqueue_playlist'
  ) {
    return false
  }
  if (o.targetPaths != null) {
    if (!Array.isArray(o.targetPaths)) return false
    if (!o.targetPaths.every((p) => typeof p === 'string')) return false
  }
  if (o.durationSeconds != null && typeof o.durationSeconds !== 'number') return false
  return o.daysOfWeek.every((d) => typeof d === 'number' && d >= 0 && d <= 6)
}

function migrateLegacyJson(userData: string, d: SqliteDatabase): void {
  const schedulesCount = d.prepare('SELECT COUNT(*) as c FROM schedules').get() as { c: number }
  if (schedulesCount.c === 0) {
    const legacy = join(userData, 'schedules.json')
    if (existsSync(legacy)) {
      try {
        const parsed = JSON.parse(readFileSync(legacy, 'utf8')) as unknown
        if (Array.isArray(parsed)) {
          const list = parsed.filter(isValidSchedule)
          saveSchedulesList(d, list)
        }
        unlinkSync(legacy)
      } catch {
        /* keep legacy file if parse fails */
      }
    }
  }

  const settingsRow = d.prepare(`SELECT 1 FROM kv WHERE key = 'app_settings'`).get()
  if (!settingsRow) {
    const legacy = join(userData, 'settings.json')
    if (existsSync(legacy)) {
      try {
        const parsed = JSON.parse(readFileSync(legacy, 'utf8')) as Partial<AppSettings>
        const s: AppSettings = {
          ...defaultSettings(),
          ...parsed,
          watchFolder:
            typeof parsed.watchFolder === 'string' && parsed.watchFolder.length > 0
              ? parsed.watchFolder
              : DEFAULT_WATCH
        }
        saveSettingsToDb(d, s)
        unlinkSync(legacy)
      } catch {
        /* ignore */
      }
    }
  }
}

export function openDatabase(userData: string): void {
  if (db) return
  mkdirSync(userData, { recursive: true })
  const path = join(userData, 'broadcast.db')
  const d = new BetterSqlite3(path)
  d.pragma('journal_mode = WAL')
  d.pragma('foreign_keys = ON')
  initSchema(d)
  migrateLegacyJson(userData, d)
  db = d
}

export function closeDatabase(): void {
  if (db) {
    try {
      db.close()
    } catch {
      /* ignore */
    }
    db = null
  }
}

/** --- Settings --- */

const DEFAULT_WATCH = 'D:\\DJ_Mixes\\'

export function defaultSettings(): AppSettings {
  return {
    watchFolder: DEFAULT_WATCH,
    remoteApiEnabled: true,
    remotePort: 3840,
    remoteToken: '',
    crossfadeSeconds: 4
  }
}

export function loadSettingsFromDb(d: SqliteDatabase): AppSettings {
  const row = d.prepare('SELECT value FROM kv WHERE key = ?').get('app_settings') as { value: string } | undefined
  if (!row) return defaultSettings()
  try {
    const parsed = JSON.parse(row.value) as Partial<AppSettings>
    const port = parsed.remotePort
    const cf = parsed.crossfadeSeconds
    const crossfadeSeconds =
      typeof cf === 'number' && Number.isFinite(cf) && cf >= 0 && cf <= 60 ? Math.round(cf) : 4
    return {
      watchFolder:
        typeof parsed.watchFolder === 'string' && parsed.watchFolder.length > 0
          ? parsed.watchFolder
          : DEFAULT_WATCH,
      remoteApiEnabled:
        typeof parsed.remoteApiEnabled === 'boolean' ? parsed.remoteApiEnabled : true,
      remotePort:
        typeof port === 'number' && Number.isInteger(port) && port >= 1024 && port <= 65535
          ? port
          : 3840,
      remoteToken: typeof parsed.remoteToken === 'string' ? parsed.remoteToken : '',
      crossfadeSeconds
    }
  } catch {
    return defaultSettings()
  }
}

export function saveSettingsToDb(d: SqliteDatabase, settings: AppSettings): void {
  d.prepare('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)').run(
    'app_settings',
    JSON.stringify(settings)
  )
}

/** --- Genre time rules --- */

export function defaultGenreRules(): GenreRule[] {
  return [
    { id: 'rnb', enabled: true, name: 'RnB', folder: '', startHour: 5, startMinute: 0, endHour: 10, endMinute: 0 },
    { id: 'pop', enabled: true, name: 'Pop', folder: '', startHour: 11, startMinute: 0, endHour: 14, endMinute: 0 },
    {
      id: 'amapiano',
      enabled: true,
      name: 'Amapiano',
      folder: '',
      startHour: 14,
      startMinute: 0,
      endHour: 17,
      endMinute: 0
    },
    {
      id: 'apartment-house',
      enabled: true,
      name: 'Apartment House',
      folder: '',
      startHour: 17,
      startMinute: 0,
      endHour: 5,
      endMinute: 0
    },
    {
      id: 'afrobeat',
      enabled: true,
      name: 'Afrobeat',
      folder: '',
      startHour: 10,
      startMinute: 0,
      endHour: 11,
      endMinute: 0
    },
    { id: 'chill', enabled: true, name: 'Chill', folder: '', startHour: 0, startMinute: 0, endHour: 5, endMinute: 0 }
  ]
}

function cleanGenreRule(rule: GenreRule): GenreRule {
  const clampHour = (n: number): number => Math.min(23, Math.max(0, Math.floor(Number(n)) || 0))
  const clampMinute = (n: number): number => Math.min(59, Math.max(0, Math.floor(Number(n)) || 0))
  return {
    id: typeof rule.id === 'string' && rule.id ? rule.id : randomUUID(),
    enabled: Boolean(rule.enabled),
    name: typeof rule.name === 'string' && rule.name.trim() ? rule.name.trim().slice(0, 80) : 'Genre',
    folder: typeof rule.folder === 'string' ? rule.folder : '',
    startHour: clampHour(rule.startHour),
    startMinute: clampMinute(rule.startMinute),
    endHour: clampHour(rule.endHour),
    endMinute: clampMinute(rule.endMinute)
  }
}

export function loadGenreRulesFromDb(d: SqliteDatabase): GenreRule[] {
  const row = d.prepare('SELECT value FROM kv WHERE key = ?').get('genre_rules') as { value: string } | undefined
  if (!row) return defaultGenreRules()
  try {
    const parsed = JSON.parse(row.value) as unknown
    if (!Array.isArray(parsed)) return defaultGenreRules()
    return parsed.map((x) => cleanGenreRule(x as GenreRule))
  } catch {
    return defaultGenreRules()
  }
}

export function saveGenreRulesToDb(d: SqliteDatabase, rules: GenreRule[]): void {
  const cleaned = rules.map(cleanGenreRule)
  d.prepare('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)').run('genre_rules', JSON.stringify(cleaned))
}

/** --- Schedules --- */

export function loadSchedulesFromDb(d: SqliteDatabase): ScheduleEntry[] {
  const rows = d.prepare('SELECT payload FROM schedules ORDER BY sort_order').all() as { payload: string }[]
  const out: ScheduleEntry[] = []
  for (const r of rows) {
    try {
      const x = JSON.parse(r.payload) as unknown
      if (isValidSchedule(x)) out.push(x)
    } catch {
      /* skip */
    }
  }
  return out
}

export function saveSchedulesList(d: SqliteDatabase, list: ScheduleEntry[]): void {
  const tx = d.transaction(() => {
    d.prepare('DELETE FROM schedules').run()
    const ins = d.prepare('INSERT INTO schedules (sort_order, id, payload) VALUES (?, ?, ?)')
    for (let i = 0; i < list.length; i++) {
      ins.run(i, list[i].id, JSON.stringify(list[i]))
    }
  })
  tx()
}

/** --- Queue --- */

/** --- Media Library --- */

function kindFromPath(path: string): MediaItem['kind'] {
  const ext = path.split('.').pop()?.toLowerCase()
  if (!ext) return 'unknown'
  if (['mp4', 'mkv', 'mov', 'avi', 'wmv', 'm4v', 'webm'].includes(ext)) return 'video'
  if (['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'opus', 'aiff', 'aif'].includes(ext)) return 'audio'
  return 'unknown'
}

export function upsertMediaItem(
  d: SqliteDatabase,
  input: {
    path: string
    title: string
    meta?: QueueTrack['meta']
    error?: string
    missing?: boolean
  }
): void {
  d.prepare(
    `INSERT INTO media_items (
      path, title, kind, duration_seconds, codec, bitrate, format_name, sample_rate,
      missing, last_seen_at, error
    ) VALUES (
      @path, @title, @kind, @duration_seconds, @codec, @bitrate, @format_name, @sample_rate,
      @missing, @last_seen_at, @error
    )
    ON CONFLICT(path) DO UPDATE SET
      title = excluded.title,
      kind = excluded.kind,
      duration_seconds = COALESCE(excluded.duration_seconds, media_items.duration_seconds),
      codec = COALESCE(excluded.codec, media_items.codec),
      bitrate = COALESCE(excluded.bitrate, media_items.bitrate),
      format_name = COALESCE(excluded.format_name, media_items.format_name),
      sample_rate = COALESCE(excluded.sample_rate, media_items.sample_rate),
      missing = excluded.missing,
      last_seen_at = excluded.last_seen_at,
      error = excluded.error`
  ).run({
    path: input.path,
    title: input.title,
    kind: kindFromPath(input.path),
    duration_seconds: input.meta?.durationSeconds ?? null,
    codec: input.meta?.codec ?? null,
    bitrate: input.meta?.bitrate ?? null,
    format_name: input.meta?.formatName ?? null,
    sample_rate: input.meta?.sampleRate ?? null,
    missing: input.missing ? 1 : 0,
    last_seen_at: new Date().toISOString(),
    error: input.error ?? null
  })
}

export function markMediaPlayed(d: SqliteDatabase, path: string): void {
  d.prepare(
    `UPDATE media_items
     SET last_played_at = ?, play_count = play_count + 1, missing = 0, error = NULL
     WHERE path = ?`
  ).run(new Date().toISOString(), path)
}

export function markMediaUnavailable(d: SqliteDatabase, path: string, error: string): void {
  d.prepare(
    `INSERT INTO media_items (path, title, kind, missing, last_seen_at, error)
     VALUES (?, ?, ?, 1, ?, ?)
     ON CONFLICT(path) DO UPDATE SET
       missing = 1,
       error = excluded.error,
       last_seen_at = excluded.last_seen_at`
  ).run(path, path.split(/[\\/]/).pop() || path, kindFromPath(path), new Date().toISOString(), error)
}

export function loadMediaLibrary(d: SqliteDatabase, limit = 1000): MediaItem[] {
  const rows = d
    .prepare(
      `SELECT path, title, kind, duration_seconds, codec, bitrate, format_name, sample_rate,
              missing, last_seen_at, last_played_at, play_count, error
       FROM media_items
       ORDER BY title COLLATE NOCASE ASC
       LIMIT ?`
    )
    .all(Math.max(1, Math.min(5000, limit))) as {
    path: string
    title: string
    kind: MediaItem['kind']
    duration_seconds: number | null
    codec: string | null
    bitrate: number | null
    format_name: string | null
    sample_rate: number | null
    missing: number
    last_seen_at: string
    last_played_at: string | null
    play_count: number
    error: string | null
  }[]
  return rows.map((r) => ({
    path: r.path,
    title: r.title,
    kind: r.kind,
    durationSeconds: r.duration_seconds ?? undefined,
    codec: r.codec ?? undefined,
    bitrate: r.bitrate ?? undefined,
    formatName: r.format_name ?? undefined,
    sampleRate: r.sample_rate ?? undefined,
    missing: Boolean(r.missing),
    lastSeenAt: r.last_seen_at,
    lastPlayedAt: r.last_played_at ?? undefined,
    playCount: r.play_count,
    error: r.error ?? undefined
  }))
}

export function persistQueueState(d: SqliteDatabase, state: QueueState): void {
  const tx = d.transaction(() => {
    d.prepare('DELETE FROM queue_tracks').run()
    const ins = d.prepare(
      `INSERT INTO queue_tracks (sort_order, id, path, title, added_at, meta_json, meta_error)
       VALUES (@sort_order, @id, @path, @title, @added_at, @meta_json, @meta_error)`
    )
    for (let i = 0; i < state.tracks.length; i++) {
      const t = state.tracks[i]
      ins.run({
        sort_order: i,
        id: t.id,
        path: t.path,
        title: t.title,
        added_at: t.addedAt,
        meta_json: t.meta ? JSON.stringify(t.meta) : null,
        meta_error: t.metaError ?? null
      })
    }
    d.prepare(
      'UPDATE queue_playback SET current_index = ?, is_playing = ? WHERE singleton = 1'
    ).run(state.currentIndex, state.isPlaying ? 1 : 0)
  })
  tx()
}

export function loadQueueState(d: SqliteDatabase): QueueState {
  const rows = d
    .prepare(
      `SELECT id, path, title, added_at, meta_json, meta_error
       FROM queue_tracks ORDER BY sort_order`
    )
    .all() as {
    id: string
    path: string
    title: string
    added_at: number
    meta_json: string | null
    meta_error: string | null
  }[]
  const pb = d
    .prepare('SELECT current_index, is_playing FROM queue_playback WHERE singleton = 1')
    .get() as { current_index: number | null; is_playing: number } | undefined

  const tracks: QueueTrack[] = rows.map((r) => {
    let meta: QueueTrack['meta'] | undefined
    if (r.meta_json) {
      try {
        meta = JSON.parse(r.meta_json) as QueueTrack['meta']
      } catch {
        meta = undefined
      }
    }
    return {
      id: r.id as TrackId,
      path: r.path,
      title: r.title,
      addedAt: r.added_at,
      meta,
      metaError: r.meta_error ?? undefined
    }
  })

  if (tracks.length === 0) {
    return { tracks: [], currentIndex: null, isPlaying: false }
  }

  let currentIndex = pb?.current_index ?? null
  const isPlaying = Boolean(pb?.is_playing)
  if (currentIndex != null && (currentIndex < 0 || currentIndex >= tracks.length)) {
    currentIndex = tracks.length > 0 ? 0 : null
  }
  const playing = currentIndex != null && isPlaying

  return { tracks, currentIndex, isPlaying: playing }
}

/** --- Playback history (SQLite; JSONL file logs remain for debug) --- */

export function appendPlaybackHistory(
  d: SqliteDatabase,
  event: string,
  path?: string | null,
  extra?: Record<string, unknown>
): void {
  d.prepare(
    `INSERT INTO playback_history (id, ts, event, path, extra_json) VALUES (?, ?, ?, ?, ?)`
  ).run(
    randomUUID(),
    new Date().toISOString(),
    event,
    path ?? null,
    extra ? JSON.stringify(extra) : null
  )
}

export function loadPlaybackHistory(d: SqliteDatabase, limit = 200): PlaybackHistoryEntry[] {
  const rows = d
    .prepare(
      `SELECT id, ts, event, path, extra_json
       FROM playback_history
       ORDER BY ts DESC
       LIMIT ?`
    )
    .all(Math.max(1, Math.min(1000, limit))) as {
    id: string
    ts: string
    event: string
    path: string | null
    extra_json: string | null
  }[]
  return rows.map((r) => {
    let extra: PlaybackHistoryEntry['extra'] | undefined
    if (r.extra_json) {
      try {
        extra = JSON.parse(r.extra_json) as Record<string, unknown>
      } catch {
        extra = undefined
      }
    }
    return {
      id: r.id,
      ts: r.ts,
      event: r.event,
      path: r.path ?? undefined,
      extra
    }
  })
}

/** --- Saved playlists (first-class, not only schedule JSON) --- */

export function listPlaylists(d: SqliteDatabase): SavedPlaylist[] {
  const rows = d
    .prepare(
      `SELECT p.id, p.name, p.created_at, p.updated_at,
              (SELECT COUNT(*) FROM playlist_tracks t WHERE t.playlist_id = p.id) AS track_count
       FROM playlists p
       ORDER BY p.updated_at DESC`
    )
    .all() as {
    id: string
    name: string
    created_at: string
    updated_at: string
    track_count: number
  }[]
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    trackCount: Number(r.track_count) || 0
  }))
}

export function createPlaylist(d: SqliteDatabase, name: string): string {
  const id = randomUUID()
  const now = new Date().toISOString()
  const label = typeof name === 'string' && name.trim() ? name.trim().slice(0, 120) : 'New playlist'
  d.prepare(`INSERT INTO playlists (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)`).run(
    id,
    label,
    now,
    now
  )
  return id
}

export function renamePlaylist(d: SqliteDatabase, id: string, name: string): void {
  const label = typeof name === 'string' && name.trim() ? name.trim().slice(0, 120) : 'Playlist'
  d.prepare(`UPDATE playlists SET name = ?, updated_at = ? WHERE id = ?`).run(
    label,
    new Date().toISOString(),
    id
  )
}

export function deletePlaylist(d: SqliteDatabase, id: string): void {
  d.prepare(`DELETE FROM playlists WHERE id = ?`).run(id)
}

export function getPlaylistTracks(d: SqliteDatabase, playlistId: string): PlaylistTrackRow[] {
  const rows = d
    .prepare(
      `SELECT sort_order, path, title FROM playlist_tracks WHERE playlist_id = ? ORDER BY sort_order ASC`
    )
    .all(playlistId) as { sort_order: number; path: string; title: string }[]
  return rows.map((r) => ({
    sortOrder: r.sort_order,
    path: r.path,
    title: r.title
  }))
}

function touchPlaylist(d: SqliteDatabase, playlistId: string): void {
  d.prepare(`UPDATE playlists SET updated_at = ? WHERE id = ?`).run(new Date().toISOString(), playlistId)
}

export function appendPlaylistPaths(d: SqliteDatabase, playlistId: string, paths: string[]): void {
  if (paths.length === 0) return
  const maxRow = d
    .prepare(`SELECT MAX(sort_order) as m FROM playlist_tracks WHERE playlist_id = ?`)
    .get(playlistId) as { m: number | null } | undefined
  let order = (maxRow?.m ?? -1) + 1
  const ins = d.prepare(
    `INSERT INTO playlist_tracks (playlist_id, sort_order, path, title) VALUES (?, ?, ?, ?)`
  )
  const tx = d.transaction(() => {
    for (const p of paths) {
      const title = p.split(/[\\/]/).pop() || p
      ins.run(playlistId, order, p, title)
      order += 1
    }
    touchPlaylist(d, playlistId)
  })
  tx()
}

export function removePlaylistTrack(d: SqliteDatabase, playlistId: string, sortOrder: number): void {
  d.prepare(`DELETE FROM playlist_tracks WHERE playlist_id = ? AND sort_order = ?`).run(
    playlistId,
    sortOrder
  )
  const rows = d
    .prepare(`SELECT path, title FROM playlist_tracks WHERE playlist_id = ? ORDER BY sort_order ASC`)
    .all(playlistId) as { path: string; title: string }[]
  d.prepare(`DELETE FROM playlist_tracks WHERE playlist_id = ?`).run(playlistId)
  const ins = d.prepare(
    `INSERT INTO playlist_tracks (playlist_id, sort_order, path, title) VALUES (?, ?, ?, ?)`
  )
  const tx = d.transaction(() => {
    for (let i = 0; i < rows.length; i++) {
      ins.run(playlistId, i, rows[i].path, rows[i].title)
    }
    touchPlaylist(d, playlistId)
  })
  tx()
}

export function reorderPlaylistTrack(
  d: SqliteDatabase,
  playlistId: string,
  fromIndex: number,
  toIndex: number
): void {
  const tracks = getPlaylistTracks(d, playlistId)
  if (fromIndex < 0 || fromIndex >= tracks.length || toIndex < 0 || toIndex >= tracks.length) return
  const ordered = tracks.map((t) => ({ path: t.path, title: t.title }))
  const [item] = ordered.splice(fromIndex, 1)
  ordered.splice(toIndex, 0, item)
  d.prepare(`DELETE FROM playlist_tracks WHERE playlist_id = ?`).run(playlistId)
  const ins = d.prepare(
    `INSERT INTO playlist_tracks (playlist_id, sort_order, path, title) VALUES (?, ?, ?, ?)`
  )
  const tx = d.transaction(() => {
    for (let i = 0; i < ordered.length; i++) {
      ins.run(playlistId, i, ordered[i].path, ordered[i].title)
    }
    touchPlaylist(d, playlistId)
  })
  tx()
}

export function getPlaylistPathsOrdered(d: SqliteDatabase, playlistId: string): string[] {
  return getPlaylistTracks(d, playlistId).map((t) => t.path)
}
