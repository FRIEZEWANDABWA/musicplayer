import { randomBytes, randomUUID } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import { existsSync } from 'node:fs'
import { mkdir, readdir } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, nativeTheme } from 'electron'

/** Lets media playback work after async IPC; Chromium otherwise treats it as autoplay and blocks. */
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
import chokidar from 'chokidar'
import type { GenreRule, QueueState, QueueTrack, ScheduleEntry } from '../shared/types'
import { probeTrackMetaSafe } from './ffprobe'
import { initLogger, log } from './logger'
import { PlaybackQueue } from './queue'
import { ScheduleController } from './scheduleController'
import {
  appendPlaybackHistory,
  appendPlaylistPaths,
  closeDatabase,
  createPlaylist,
  defaultGenreRules,
  deletePlaylist,
  getDb,
  getPlaylistPathsOrdered,
  getPlaylistTracks,
  loadGenreRulesFromDb,
  loadMediaLibrary,
  loadPlaybackHistory,
  loadQueueState,
  loadSchedulesFromDb,
  loadSettingsFromDb,
  listPlaylists,
  openDatabase,
  persistQueueState,
  markMediaPlayed,
  markMediaUnavailable,
  removePlaylistTrack,
  renamePlaylist,
  reorderPlaylistTrack,
  saveSchedulesList,
  saveGenreRulesToDb,
  saveSettingsToDb,
  upsertMediaItem
} from './db'
import { startRemoteServer, stopRemoteServer, type RemotePlaybackBridge } from './remoteServer'

let mainWindow: BrowserWindow | null = null
const queue = new PlaybackQueue()
let watcher: chokidar.FSWatcher | null = null
let scheduleCtl: ScheduleController | null = null
let genreTimer: NodeJS.Timeout | null = null
let lastGenreSlotKey: string | null = null
let automationPausedByUser = false

const MEDIA_EXT = new Set([
  '.mp3',
  '.wav',
  '.flac',
  '.m4a',
  '.aac',
  '.ogg',
  '.opus',
  '.webm',
  '.aiff',
  '.aif',
  '.mp4',
  '.mkv',
  '.mov',
  '.avi',
  '.wmv',
  '.m4v'
])

const MEDIA_FILTER_EXTENSIONS = [
  'mp3',
  'wav',
  'flac',
  'm4a',
  'aac',
  'ogg',
  'opus',
  'webm',
  'aiff',
  'aif',
  'mp4',
  'mkv',
  'mov',
  'avi',
  'wmv',
  'm4v'
]

function isMediaFile(path: string): boolean {
  return MEDIA_EXT.has(extname(path).toLowerCase())
}

function broadcastState(state: QueueState): void {
  mainWindow?.webContents.send('playback:state', state)
}

function syncQueueDb(): void {
  try {
    persistQueueState(getDb(), queue.getState())
  } catch (e) {
    void log('error', 'db.persist_queue', { message: e instanceof Error ? e.message : String(e) })
  }
}

function ensureRemoteApiDefaults(): void {
  const s = loadSettingsFromDb(getDb())
  let changed = false
  const p = s.remotePort
  if (typeof p !== 'number' || !Number.isInteger(p) || p < 1024 || p > 65535) {
    s.remotePort = 3840
    changed = true
  }
  if (!s.remoteToken || s.remoteToken.length < 24) {
    s.remoteToken = randomBytes(24).toString('hex')
    changed = true
  }
  if (typeof s.remoteApiEnabled !== 'boolean') {
    s.remoteApiEnabled = true
    changed = true
  }
  if (changed) saveSettingsToDb(getDb(), s)
}

function primaryLanIPv4(): string | null {
  const nets = networkInterfaces()
  for (const name of Object.keys(nets)) {
    const addrs = nets[name]
    if (!addrs) continue
    for (const a of addrs) {
      if (a.family === 'IPv4' && !a.internal) return a.address
    }
  }
  return null
}

/** Built admin lives in `out/admin` (relative to main bundle or project cwd). */
function resolveAdminStaticRoot(): string | null {
  const candidates = [join(__dirname, '../admin'), join(process.cwd(), 'out', 'admin')]
  for (const dir of candidates) {
    if (existsSync(join(dir, 'index.html'))) return dir
  }
  return null
}

function bootRemoteServer(ctl: ScheduleController): void {
  stopRemoteServer()
  const s = loadSettingsFromDb(getDb())
  if (!s.remoteApiEnabled) return

  const bridge: RemotePlaybackBridge = {
    getQueue: () => queue.getState(),
    addFiles: async (paths) => {
      await addFilesToQueue(paths)
      return queue.getState()
    },
    removeAt: (index) => {
      queue.removeAt(index)
      broadcastState(queue.getState())
      syncQueueDb()
      return queue.getState()
    },
    reorder: (from, to) => {
      queue.reorder(from, to)
      broadcastState(queue.getState())
      syncQueueDb()
      return queue.getState()
    },
    clear: () => {
      queue.clear()
      broadcastState(queue.getState())
      syncQueueDb()
      return queue.getState()
    },
    play: () => {
      automationPausedByUser = false
      queue.play()
      broadcastState(queue.getState())
      mainWindow?.webContents.send('playback:file-url', currentFileUrl())
      syncQueueDb()
      const path = queue.getState().currentIndex != null ? queue.getState().tracks[queue.getState().currentIndex]?.path : null
      if (path) markMediaPlayed(getDb(), path)
      return queue.getState()
    },
    playIndex: (index) => {
      const st = queue.getState()
      if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= st.tracks.length) {
        return st
      }
      const path = st.tracks[index]?.path
      automationPausedByUser = false
      queue.playIndex(index)
      broadcastState(queue.getState())
      mainWindow?.webContents.send('playback:file-url', currentFileUrl())
      syncQueueDb()
      if (path) {
        markMediaPlayed(getDb(), path)
        try {
          appendPlaybackHistory(getDb(), 'playback.play_index', path, { index, source: 'remote' })
        } catch {
          /* ignore */
        }
      }
      return queue.getState()
    },
    pause: () => {
      automationPausedByUser = true
      queue.pause()
      broadcastState(queue.getState())
      syncQueueDb()
      return queue.getState()
    },
    stop: () => {
      automationPausedByUser = true
      queue.stop()
      broadcastState(queue.getState())
      mainWindow?.webContents.send('playback:file-url', null)
      syncQueueDb()
      return queue.getState()
    },
    next: () => {
      automationPausedByUser = false
      queue.next()
      broadcastState(queue.getState())
      mainWindow?.webContents.send('playback:file-url', currentFileUrl())
      syncQueueDb()
      return queue.getState()
    },
    previous: () => {
      automationPausedByUser = false
      queue.previous()
      broadcastState(queue.getState())
      mainWindow?.webContents.send('playback:file-url', currentFileUrl())
      syncQueueDb()
      return queue.getState()
    },
    playNowPath: async (filePath) => {
      await playNowPath(filePath)
    },
    getSchedules: () => ctl.getList(),
    addSchedule: () => {
      const entry: ScheduleEntry = {
        id: randomUUID(),
        enabled: false,
        label: 'New scheduled item',
        hour: 8,
        minute: 0,
        daysOfWeek: [],
        targetPath: '',
        targetPaths: [],
        action: 'play_now'
      }
      const next = [...ctl.getList(), entry]
      void persistSchedules(next)
      return ctl.getList()
    },
    updateSchedule: (entry) => {
      const list = ctl.getList()
      const idx = list.findIndex((x) => x.id === entry.id)
      if (idx < 0) return list
      const next = [...list]
      next[idx] = clampSchedule(entry)
      void persistSchedules(next)
      return ctl.getList()
    },
    removeSchedule: (id) => {
      const next = ctl.getList().filter((x) => x.id !== id)
      void persistSchedules(next)
      return ctl.getList()
    }
  }

  const adminDir = resolveAdminStaticRoot()
  startRemoteServer({
    getToken: () => loadSettingsFromDb(getDb()).remoteToken ?? '',
    isEnabled: () => Boolean(loadSettingsFromDb(getDb()).remoteApiEnabled),
    getPort: () => loadSettingsFromDb(getDb()).remotePort ?? 3840,
    adminStaticDir: adminDir,
    bridge
  })
}

function currentFileUrl(): string | null {
  const s = queue.getState()
  if (s.currentIndex == null) return null
  const t = s.tracks[s.currentIndex]
  if (!t) return null
  return pathToFileURL(t.path).href
}

function fileUrlForIndex(index: number): string | null {
  const s = queue.getState()
  if (!Number.isInteger(index) || index < 0 || index >= s.tracks.length) return null
  return pathToFileURL(s.tracks[index].path).href
}

async function addFilesToQueue(paths: string[]): Promise<void> {
  const audioPaths = paths.filter((p) => isMediaFile(p))
  if (audioPaths.length === 0) return
  const entries: Array<{ path: string; meta?: QueueTrack['meta']; metaError?: string }> = []
  for (const p of audioPaths) {
    const r = await probeTrackMetaSafe(p)
    upsertMediaItem(getDb(), {
      path: p,
      title: basename(p),
      meta: r.meta,
      error: r.error,
      missing: !existsSync(p)
    })
    entries.push({
      path: p,
      meta: r.meta,
      metaError: r.error
    })
  }
  queue.enqueue(entries)
  await log('info', 'library.files_added', { count: audioPaths.length })
  broadcastState(queue.getState())
  syncQueueDb()
}

async function collectMediaFiles(folder: string): Promise<string[]> {
  const out: string[] = []
  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full)
      } else if (entry.isFile() && isMediaFile(full)) {
        out.push(full)
      }
    }
  }
  await walk(folder)
  out.sort((a, b) => a.localeCompare(b))
  return out
}

async function playNowPath(filePath: string): Promise<void> {
  if (!isMediaFile(filePath)) {
    await log('warn', 'override.rejected_not_audio', { filePath })
    return
  }
  if (!existsSync(filePath)) {
    await log('warn', 'playback.skip_missing_file', { filePath })
    markMediaUnavailable(getDb(), filePath, 'File is missing')
    return
  }
  const { meta, error } = await probeTrackMetaSafe(filePath)
  upsertMediaItem(getDb(), {
    path: filePath,
    title: basename(filePath),
    meta,
    error,
    missing: false
  })
  automationPausedByUser = false
  queue.playNow({
    path: filePath,
    title: basename(filePath),
    meta,
    metaError: error
  })
  broadcastState(queue.getState())
  mainWindow?.webContents.send('playback:file-url', currentFileUrl())
  syncQueueDb()
  markMediaPlayed(getDb(), filePath)
  try {
    appendPlaybackHistory(getDb(), 'playback.play_now', filePath)
  } catch {
    /* ignore */
  }
}

async function enqueueNextPath(filePath: string): Promise<void> {
  if (!isMediaFile(filePath)) {
    await log('warn', 'schedule.enqueue_skip_not_audio', { filePath })
    return
  }
  const { meta, error } = await probeTrackMetaSafe(filePath)
  queue.insertAfterCurrent([{ path: filePath, meta, metaError: error }])
  broadcastState(queue.getState())
  mainWindow?.webContents.send('playback:file-url', currentFileUrl())
  syncQueueDb()
}

async function probePlaylistEntries(
  paths: string[]
): Promise<Array<{ path: string; meta?: QueueTrack['meta']; metaError?: string }>> {
  const entries: Array<{ path: string; meta?: QueueTrack['meta']; metaError?: string }> = []
  for (const p of paths) {
    if (!isMediaFile(p)) {
      await log('warn', 'playlist.skip_not_audio', { path: p })
      continue
    }
    if (!existsSync(p)) {
      await log('warn', 'playlist.skip_missing_file', { path: p })
      markMediaUnavailable(getDb(), p, 'File is missing')
      continue
    }
    const { meta, error } = await probeTrackMetaSafe(p)
    upsertMediaItem(getDb(), {
      path: p,
      title: basename(p),
      meta,
      error,
      missing: false
    })
    entries.push({ path: p, meta, metaError: error })
  }
  return entries
}

async function playPlaylist(paths: string[], mode: 'play_now' | 'enqueue'): Promise<void> {
  const entries = await probePlaylistEntries(paths)
  if (entries.length === 0) return

  if (mode === 'play_now') {
    const [first, ...rest] = entries
    queue.playNow({
      path: first.path,
      title: basename(first.path),
      meta: first.meta,
      metaError: first.metaError
    })
    if (rest.length > 0) {
      queue.insertAfterCurrent(rest)
    }
  } else {
    queue.insertAfterCurrent(entries)
  }

  await log('info', 'playlist.scheduled_fire', { mode, count: entries.length })
  broadcastState(queue.getState())
  mainWindow?.webContents.send('playback:file-url', currentFileUrl())
  syncQueueDb()
}

function minutesOf(hour: number, minute: number): number {
  return hour * 60 + minute
}

function isNowInRule(rule: GenreRule, now = new Date()): boolean {
  if (!rule.enabled || !rule.folder) return false
  const current = minutesOf(now.getHours(), now.getMinutes())
  const start = minutesOf(rule.startHour, rule.startMinute)
  const end = minutesOf(rule.endHour, rule.endMinute)
  if (start === end) return true
  if (start < end) return current >= start && current < end
  return current >= start || current < end
}

function activeGenreRule(now = new Date()): GenreRule | null {
  return loadGenreRulesFromDb(getDb()).find((rule) => isNowInRule(rule, now)) ?? null
}

async function playRandomFromGenre(rule: GenreRule, reason: string): Promise<boolean> {
  if (!rule.folder) return false
  const files = await collectMediaFiles(rule.folder)
  if (files.length === 0) {
    await log('warn', 'genre.empty_folder', { id: rule.id, name: rule.name, folder: rule.folder })
    return false
  }
  const playedRows = getDb()
    .prepare(
      `SELECT path FROM playback_history
       WHERE event = 'genre.random_pick' AND extra_json LIKE ?
       ORDER BY ts DESC`
    )
    .all(`%"genre":"${rule.name}"%`) as { path: string | null }[]
  const played = new Set(playedRows.map((r) => r.path).filter(Boolean) as string[])
  const candidates = files.filter((f) => !played.has(f))
  const pool = candidates.length > 0 ? candidates : files
  const path = pool[Math.floor(Math.random() * pool.length)]
  await log('info', 'genre.random_pick', { id: rule.id, name: rule.name, path, reason })
  automationPausedByUser = false
  await playNowPath(path)
  try {
    appendPlaybackHistory(getDb(), 'genre.random_pick', path, { genre: rule.name, reason })
  } catch {
    /* ignore */
  }
  return true
}

async function maybeStartActiveGenre(reason: string): Promise<void> {
  if (automationPausedByUser) return
  const rule = activeGenreRule()
  if (!rule) return
  await playRandomFromGenre(rule, reason)
}

function startGenreAutomation(): void {
  if (genreTimer) clearInterval(genreTimer)
  genreTimer = setInterval(() => {
    void (async () => {
      const rule = activeGenreRule()
      if (!rule) {
        lastGenreSlotKey = null
        return
      }
      const state = queue.getState()
      if (automationPausedByUser) return
      if (state.isPlaying) return
      const key = `${rule.id}:${rule.startHour}:${rule.startMinute}:${rule.endHour}:${rule.endMinute}`
      if (lastGenreSlotKey === key && state.currentIndex != null) return
      lastGenreSlotKey = key
      await playRandomFromGenre(rule, 'time-window-start')
    })()
  }, 30_000)
}

function clampSchedule(e: ScheduleEntry): ScheduleEntry {
  const hour = Math.min(23, Math.max(0, Math.floor(Number(e.hour)) || 0))
  const minute = Math.min(59, Math.max(0, Math.floor(Number(e.minute)) || 0))
  const days = [
    ...new Set(
      (e.daysOfWeek ?? [])
        .map((d) => Math.floor(Number(d)))
        .filter((d) => d >= 0 && d <= 6)
    )
  ].sort((a, b) => a - b)
  return {
    ...e,
    hour,
    minute,
    daysOfWeek: days,
    label: typeof e.label === 'string' && e.label.trim() ? e.label.trim().slice(0, 120) : 'Untitled',
    targetPath: typeof e.targetPath === 'string' ? e.targetPath : '',
    targetPaths: Array.isArray(e.targetPaths)
      ? e.targetPaths.filter((p) => typeof p === 'string' && p.trim()).map((p) => p.trim())
      : undefined,
    durationSeconds:
      typeof e.durationSeconds === 'number' && Number.isFinite(e.durationSeconds) && e.durationSeconds > 0
        ? e.durationSeconds
        : undefined,
    action:
      e.action === 'enqueue_next' ||
      e.action === 'play_now_playlist' ||
      e.action === 'enqueue_playlist'
        ? e.action
        : 'play_now',
    enabled: Boolean(e.enabled)
  }
}

async function enrichScheduleDuration(entry: ScheduleEntry): Promise<ScheduleEntry> {
  const s = clampSchedule(entry)
  const paths = s.targetPaths?.length ? s.targetPaths : s.targetPath ? [s.targetPath] : []
  if (paths.length === 0) return { ...s, durationSeconds: undefined }
  let total = 0
  for (const p of paths) {
    if (!isMediaFile(p)) return s
    const { meta } = await probeTrackMetaSafe(p)
    if (!meta?.durationSeconds) return s
    total += meta.durationSeconds
  }
  return { ...s, durationSeconds: total }
}

async function persistSchedules(list: ScheduleEntry[]): Promise<void> {
  const next: ScheduleEntry[] = []
  for (const item of list) {
    next.push(await enrichScheduleDuration(item))
  }
  saveSchedulesList(getDb(), next)
  scheduleCtl?.setList(next)
  mainWindow?.webContents.send('schedules:changed', scheduleCtl?.getList() ?? next)
}

async function restartWatcher(folder: string): Promise<void> {
  if (watcher) {
    await watcher.close()
    watcher = null
  }
  try {
    await mkdir(folder, { recursive: true })
  } catch {
    /* ignore */
  }
  watcher = chokidar.watch(folder, {
    ignoreInitial: false,
    awaitWriteFinish: { stabilityThreshold: 2000, pollInterval: 200 }
  })
  watcher.on('add', (path) => {
    void (async () => {
      if (!isMediaFile(path)) return
      if (queue.hasPath(path)) return
      await addFilesToQueue([path])
    })()
  })
  await log('info', 'watcher.started', { folder })
}

const __dirname = dirname(fileURLToPath(import.meta.url))

function preloadPath(): string {
  const mjs = join(__dirname, '../preload/index.mjs')
  const js = join(__dirname, '../preload/index.js')
  if (existsSync(mjs)) return mjs
  return js
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 880,
    minWidth: 880,
    minHeight: 560,
    show: false,
    title: 'Kofisi Music Player',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#121212' : '#f4f4f5',
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      sandbox: false,
      nodeIntegration: false,
      webviewTag: true,
      /**
       * Required so `<audio src="file://...">` works when the UI loads from
       * `http://localhost:*` (dev) or `file://` with a different path (prod).
       * Without this, Chromium blocks local media as cross-origin.
       */
      webSecurity: false
    }
  })
  mainWindow.on('closed', () => {
    mainWindow = null
  })
  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
  })
  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function registerIpc(ctl: ScheduleController): void {
  ipcMain.handle('settings:get', async () => {
    return loadSettingsFromDb(getDb())
  })
  ipcMain.handle('settings:setWatchFolder', async (_e, folder: string) => {
    const s = loadSettingsFromDb(getDb())
    s.watchFolder = folder
    saveSettingsToDb(getDb(), s)
    await restartWatcher(folder)
    await log('info', 'settings.watch_folder', { folder })
    return s
  })
  ipcMain.handle('settings:setCrossfade', async (_e, seconds: number) => {
    const s = loadSettingsFromDb(getDb())
    const n = typeof seconds === 'number' && Number.isFinite(seconds) ? Math.round(seconds) : 0
    s.crossfadeSeconds = Math.min(60, Math.max(0, n))
    saveSettingsToDb(getDb(), s)
    return s
  })
  ipcMain.handle(
    'settings:setRemote',
    async (_e, patch: { remotePort?: number; remoteApiEnabled?: boolean }) => {
      const s = loadSettingsFromDb(getDb())
      if (
        typeof patch.remotePort === 'number' &&
        Number.isInteger(patch.remotePort) &&
        patch.remotePort >= 1024 &&
        patch.remotePort <= 65535
      ) {
        s.remotePort = patch.remotePort
      }
      if (typeof patch.remoteApiEnabled === 'boolean') {
        s.remoteApiEnabled = patch.remoteApiEnabled
      }
      saveSettingsToDb(getDb(), s)
      bootRemoteServer(ctl)
      return s
    }
  )
  ipcMain.handle('remote:getStatus', async () => {
    const s = loadSettingsFromDb(getDb())
    const port = s.remotePort ?? 3840
    const lan = primaryLanIPv4()
    return {
      enabled: s.remoteApiEnabled ?? true,
      port,
      token: s.remoteToken ?? '',
      localUrl: `http://127.0.0.1:${port}/`,
      lanUrl: lan ? `http://${lan}:${port}/` : null
    }
  })
  ipcMain.handle('genres:list', async () => loadGenreRulesFromDb(getDb()))
  ipcMain.handle('genres:resetDefaults', async () => {
    const rules = defaultGenreRules()
    saveGenreRulesToDb(getDb(), rules)
    lastGenreSlotKey = null
    return rules
  })
  ipcMain.handle('genres:update', async (_e, rule: GenreRule) => {
    const list = loadGenreRulesFromDb(getDb())
    const idx = list.findIndex((r) => r.id === rule.id)
    const next = [...list]
    if (idx >= 0) next[idx] = rule
    else next.push(rule)
    saveGenreRulesToDb(getDb(), next)
    lastGenreSlotKey = null
    return loadGenreRulesFromDb(getDb())
  })
  ipcMain.handle('genres:add', async () => {
    const next = [
      ...loadGenreRulesFromDb(getDb()),
      {
        id: randomUUID(),
        enabled: true,
        name: 'New Genre',
        folder: '',
        startHour: 0,
        startMinute: 0,
        endHour: 23,
        endMinute: 59
      } satisfies GenreRule
    ]
    saveGenreRulesToDb(getDb(), next)
    return loadGenreRulesFromDb(getDb())
  })
  ipcMain.handle('genres:remove', async (_e, id: string) => {
    const next = loadGenreRulesFromDb(getDb()).filter((r) => r.id !== id)
    saveGenreRulesToDb(getDb(), next)
    return loadGenreRulesFromDb(getDb())
  })
  ipcMain.handle('genres:contents', async (_e, id: string) => {
    const rule = loadGenreRulesFromDb(getDb()).find((r) => r.id === id)
    if (!rule?.folder) return []
    const files = await collectMediaFiles(rule.folder)
    const rows = getDb()
      .prepare(
        `SELECT DISTINCT path FROM playback_history
         WHERE event = 'genre.random_pick' AND extra_json LIKE ?`
      )
      .all(`%"genre":"${rule.name}"%`) as { path: string | null }[]
    const played = new Set(rows.map((r) => r.path).filter(Boolean) as string[])
    return files.map((path) => ({
      path,
      title: basename(path),
      played: played.has(path)
    }))
  })
  ipcMain.handle('genres:pickFolder', async (_e, id: string) => {
    const r = await dialog.showOpenDialog(mainWindow!, {
      properties: ['openDirectory']
    })
    if (r.canceled || r.filePaths.length === 0) return loadGenreRulesFromDb(getDb())
    const list = loadGenreRulesFromDb(getDb())
    const idx = list.findIndex((rule) => rule.id === id)
    if (idx < 0) return list
    const next = [...list]
    next[idx] = { ...next[idx], folder: r.filePaths[0], enabled: true }
    saveGenreRulesToDb(getDb(), next)
    lastGenreSlotKey = null
    return loadGenreRulesFromDb(getDb())
  })
  ipcMain.handle('genres:runNow', async (_e, id: string) => {
    const rule = loadGenreRulesFromDb(getDb()).find((r) => r.id === id)
    automationPausedByUser = false
    if (rule) await playRandomFromGenre(rule, 'manual')
    return queue.getState()
  })
  ipcMain.handle('dialog:pickFolder', async () => {
    const r = await dialog.showOpenDialog(mainWindow!, {
      properties: ['openDirectory', 'createDirectory']
    })
    if (r.canceled || r.filePaths.length === 0) return null
    return r.filePaths[0]
  })
  ipcMain.handle('dialog:pickFiles', async () => {
    const r = await dialog.showOpenDialog(mainWindow!, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio / Video', extensions: MEDIA_FILTER_EXTENSIONS }]
    })
    if (r.canceled) return []
    return r.filePaths
  })
  ipcMain.handle('dialog:importFolder', async () => {
    const r = await dialog.showOpenDialog(mainWindow!, {
      properties: ['openDirectory']
    })
    if (r.canceled || r.filePaths.length === 0) return queue.getState()
    const files = await collectMediaFiles(r.filePaths[0])
    await addFilesToQueue(files)
    await log('info', 'library.folder_imported', { folder: r.filePaths[0], count: files.length })
    return queue.getState()
  })
  ipcMain.handle('media:list', async (_e, limit?: number) => loadMediaLibrary(getDb(), limit ?? 1000))
  ipcMain.handle('queue:getState', async () => queue.getState())
  ipcMain.handle('history:list', async (_e, limit?: number) => loadPlaybackHistory(getDb(), limit ?? 200))
  ipcMain.handle('queue:getCurrentFileUrl', async () => currentFileUrl())
  ipcMain.handle('queue:getFileUrlForIndex', async (_e, index: number) => fileUrlForIndex(index))
  ipcMain.handle('queue:addFiles', async (_e, paths: string[]) => {
    await addFilesToQueue(paths)
    return queue.getState()
  })
  ipcMain.handle('queue:remove', async (_e, index: number) => {
    queue.removeAt(index)
    broadcastState(queue.getState())
    syncQueueDb()
    return queue.getState()
  })
  ipcMain.handle('queue:reorder', async (_e, from: number, to: number) => {
    queue.reorder(from, to)
    broadcastState(queue.getState())
    syncQueueDb()
    return queue.getState()
  })
  ipcMain.handle('queue:clear', async () => {
    queue.clear()
    broadcastState(queue.getState())
    syncQueueDb()
    return queue.getState()
  })
  ipcMain.handle('playback:play', async () => {
    automationPausedByUser = false
    queue.play()
    broadcastState(queue.getState())
    mainWindow?.webContents.send('playback:file-url', currentFileUrl())
    syncQueueDb()
    const state = queue.getState()
    const path = state.currentIndex != null ? state.tracks[state.currentIndex]?.path : null
    if (path) markMediaPlayed(getDb(), path)
    return queue.getState()
  })
  ipcMain.handle('playback:playIndex', async (_e, index: number) => {
    const st = queue.getState()
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= st.tracks.length) {
      return st
    }
    const path = st.tracks[index]?.path
    automationPausedByUser = false
    queue.playIndex(index)
    broadcastState(queue.getState())
    mainWindow?.webContents.send('playback:file-url', currentFileUrl())
    syncQueueDb()
    if (path) {
      markMediaPlayed(getDb(), path)
      try {
        appendPlaybackHistory(getDb(), 'playback.play_index', path, { index })
      } catch {
        /* ignore */
      }
    }
    return queue.getState()
  })
  ipcMain.handle('playback:pause', async () => {
    automationPausedByUser = true
    queue.pause()
    broadcastState(queue.getState())
    syncQueueDb()
    return queue.getState()
  })
  ipcMain.handle('playback:stop', async () => {
    automationPausedByUser = true
    queue.stop()
    broadcastState(queue.getState())
    mainWindow?.webContents.send('playback:file-url', null)
    syncQueueDb()
    return queue.getState()
  })
  ipcMain.handle('playback:next', async () => {
    automationPausedByUser = false
    queue.next()
    broadcastState(queue.getState())
    mainWindow?.webContents.send('playback:file-url', currentFileUrl())
    syncQueueDb()
    return queue.getState()
  })
  ipcMain.handle('playback:previous', async () => {
    automationPausedByUser = false
    queue.previous()
    broadcastState(queue.getState())
    mainWindow?.webContents.send('playback:file-url', currentFileUrl())
    syncQueueDb()
    return queue.getState()
  })
  ipcMain.handle('playback:ended', async () => {
    const before = queue.getState()
    const endedPath =
      before.currentIndex != null ? before.tracks[before.currentIndex]?.path ?? null : null
    const advanced = queue.next()
    broadcastState(queue.getState())
    mainWindow?.webContents.send('playback:file-url', currentFileUrl())
    await log('info', 'playback.track_ended', { advanced })
    syncQueueDb()
    if (endedPath) {
      try {
        appendPlaybackHistory(getDb(), 'playback.track_ended', endedPath, { advanced })
      } catch {
        /* ignore */
      }
    }
    if (!advanced) {
      await maybeStartActiveGenre('track-ended')
    }
    return queue.getState()
  })
  ipcMain.handle('playback:mediaError', async (_e, message: string) => {
    const before = queue.getState()
    const failedPath =
      before.currentIndex != null ? before.tracks[before.currentIndex]?.path ?? null : null
    if (failedPath) {
      markMediaUnavailable(getDb(), failedPath, message || 'Media playback error')
      appendPlaybackHistory(getDb(), 'playback.media_error', failedPath, { message })
    }
    const advanced = queue.removeCurrentAndAdvance()
    broadcastState(queue.getState())
    mainWindow?.webContents.send('playback:file-url', currentFileUrl())
    syncQueueDb()
    if (!advanced) {
      await maybeStartActiveGenre('media-error')
    }
    return queue.getState()
  })
  ipcMain.handle('override:playNow', async (_e, filePath: string) => {
    await playNowPath(filePath)
    return queue.getState()
  })
  ipcMain.handle('override:playNowPick', async () => {
    const r = await dialog.showOpenDialog(mainWindow!, {
      properties: ['openFile'],
      filters: [{ name: 'Audio / Video', extensions: MEDIA_FILTER_EXTENSIONS }]
    })
    if (r.canceled || r.filePaths.length === 0) return queue.getState()
    await playNowPath(r.filePaths[0])
    return queue.getState()
  })
  ipcMain.handle('schedules:list', async () => ctl.getList())
  ipcMain.handle('schedules:add', async () => {
    const entry: ScheduleEntry = {
      id: randomUUID(),
      enabled: false,
      label: 'New scheduled item',
      hour: 8,
      minute: 0,
      daysOfWeek: [],
      targetPath: '',
      targetPaths: [],
      action: 'play_now'
    }
    const next = [...ctl.getList(), entry]
    await persistSchedules(next)
    return ctl.getList()
  })
  ipcMain.handle('schedules:update', async (_e, entry: ScheduleEntry) => {
    const list = ctl.getList()
    const idx = list.findIndex((s) => s.id === entry.id)
    if (idx < 0) return list
    const next = [...list]
    next[idx] = clampSchedule(entry)
    await persistSchedules(next)
    return ctl.getList()
  })
  ipcMain.handle('schedules:remove', async (_e, id: string) => {
    const next = ctl.getList().filter((s) => s.id !== id)
    await persistSchedules(next)
    return ctl.getList()
  })
  ipcMain.handle('schedules:pickTarget', async (_e, scheduleId: string) => {
    const r = await dialog.showOpenDialog(mainWindow!, {
      properties: ['openFile'],
      filters: [{ name: 'Audio / Video', extensions: MEDIA_FILTER_EXTENSIONS }]
    })
    if (r.canceled || r.filePaths.length === 0) return ctl.getList()
    const path = r.filePaths[0]
    const list = ctl.getList()
    const idx = list.findIndex((s) => s.id === scheduleId)
    if (idx < 0) return ctl.getList()
    const next = [...list]
    next[idx] = clampSchedule({ ...next[idx], targetPath: path })
    await persistSchedules(next)
    return ctl.getList()
  })
  ipcMain.handle('playlists:list', async () => listPlaylists(getDb()))
  ipcMain.handle('playlists:create', async (_e, name?: string) => {
    createPlaylist(getDb(), typeof name === 'string' ? name : 'New playlist')
    return listPlaylists(getDb())
  })
  ipcMain.handle('playlists:rename', async (_e, id: string, name: string) => {
    renamePlaylist(getDb(), id, name)
    return listPlaylists(getDb())
  })
  ipcMain.handle('playlists:delete', async (_e, id: string) => {
    deletePlaylist(getDb(), id)
    return listPlaylists(getDb())
  })
  ipcMain.handle('playlists:getTracks', async (_e, id: string) => getPlaylistTracks(getDb(), id))
  ipcMain.handle('playlists:addFiles', async (_e, id: string, paths: string[]) => {
    const media = paths.filter((p) => isMediaFile(p))
    appendPlaylistPaths(getDb(), id, media)
    return getPlaylistTracks(getDb(), id)
  })
  ipcMain.handle('playlists:pickFiles', async (_e, id: string) => {
    const r = await dialog.showOpenDialog(mainWindow!, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio / Video', extensions: MEDIA_FILTER_EXTENSIONS }]
    })
    if (r.canceled || r.filePaths.length === 0) return getPlaylistTracks(getDb(), id)
    const media = r.filePaths.filter((p) => isMediaFile(p))
    appendPlaylistPaths(getDb(), id, media)
    return getPlaylistTracks(getDb(), id)
  })
  ipcMain.handle('playlists:removeTrack', async (_e, id: string, sortOrder: number) => {
    removePlaylistTrack(getDb(), id, sortOrder)
    return getPlaylistTracks(getDb(), id)
  })
  ipcMain.handle('playlists:reorder', async (_e, id: string, from: number, to: number) => {
    reorderPlaylistTrack(getDb(), id, from, to)
    return getPlaylistTracks(getDb(), id)
  })
  ipcMain.handle('playlists:playNow', async (_e, id: string) => {
    const paths = getPlaylistPathsOrdered(getDb(), id)
    await playPlaylist(paths, 'play_now')
    return queue.getState()
  })
  ipcMain.handle('playlists:enqueue', async (_e, id: string) => {
    const paths = getPlaylistPathsOrdered(getDb(), id)
    await playPlaylist(paths, 'enqueue')
    return queue.getState()
  })
}

app.whenReady().then(async () => {
  const userData = app.getPath('userData')
  initLogger(userData)
  openDatabase(userData)
  ensureRemoteApiDefaults()
  await log('info', 'app.start', { version: app.getVersion() })
  queue.restoreSnapshot(loadQueueState(getDb()))
  const initialSchedules = loadSchedulesFromDb(getDb())
  scheduleCtl = new ScheduleController(
    async (p) => {
      await playNowPath(p)
    },
    async (p) => {
      await enqueueNextPath(p)
    },
    async (paths, mode) => {
      await playPlaylist(paths, mode)
    }
  )
  scheduleCtl.setList(initialSchedules)
  registerIpc(scheduleCtl)
  createWindow()
  const settings = loadSettingsFromDb(getDb())
  await restartWatcher(settings.watchFolder)
  startGenreAutomation()
  await maybeStartActiveGenre('startup')
  bootRemoteServer(scheduleCtl!)

  const ok = globalShortcut.register('CommandOrControl+Shift+O', () => {
    void (async () => {
      await log('warn', 'override.hotkey', { combo: 'CommandOrControl+Shift+O' })
      if (!mainWindow) return
      const r = await dialog.showOpenDialog(mainWindow, {
        properties: ['openFile'],
        filters: [{ name: 'Audio / Video', extensions: MEDIA_FILTER_EXTENSIONS }]
      })
      if (r.canceled || r.filePaths.length === 0) return
      await playNowPath(r.filePaths[0])
    })()
  })
  if (!ok) {
    await log('warn', 'override.hotkey_register_failed', {})
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  stopRemoteServer()
  if (genreTimer) clearInterval(genreTimer)
  globalShortcut.unregisterAll()
  void watcher?.close()
  void scheduleCtl?.shutdown()
  try {
    syncQueueDb()
  } catch {
    /* ignore */
  }
  closeDatabase()
})
