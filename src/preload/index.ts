import { contextBridge, ipcRenderer, shell } from 'electron'
import type {
  AppSettings,
  GenreFolderItem,
  GenreRule,
  MediaItem,
  PlaybackHistoryEntry,
  PlaylistTrackRow,
  QueueState,
  SavedPlaylist,
  ScheduleEntry
} from '../shared/types'

const api = {
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
  setWatchFolder: (folder: string): Promise<AppSettings> =>
    ipcRenderer.invoke('settings:setWatchFolder', folder),
  setCrossfadeSeconds: (seconds: number): Promise<AppSettings> =>
    ipcRenderer.invoke('settings:setCrossfade', seconds),
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke('dialog:pickFolder'),
  pickFiles: (): Promise<string[]> => ipcRenderer.invoke('dialog:pickFiles'),
  importFolder: (): Promise<QueueState> => ipcRenderer.invoke('dialog:importFolder'),
  mediaList: (limit?: number): Promise<MediaItem[]> => ipcRenderer.invoke('media:list', limit),
  getQueueState: (): Promise<QueueState> => ipcRenderer.invoke('queue:getState'),
  historyList: (limit?: number): Promise<PlaybackHistoryEntry[]> => ipcRenderer.invoke('history:list', limit),
  getCurrentFileUrl: (): Promise<string | null> => ipcRenderer.invoke('queue:getCurrentFileUrl'),
  getFileUrlForIndex: (index: number): Promise<string | null> => ipcRenderer.invoke('queue:getFileUrlForIndex', index),
  addFiles: (paths: string[]): Promise<QueueState> => ipcRenderer.invoke('queue:addFiles', paths),
  remove: (index: number): Promise<QueueState> => ipcRenderer.invoke('queue:remove', index),
  reorder: (from: number, to: number): Promise<QueueState> =>
    ipcRenderer.invoke('queue:reorder', from, to),
  clear: (): Promise<QueueState> => ipcRenderer.invoke('queue:clear'),
  play: (): Promise<QueueState> => ipcRenderer.invoke('playback:play'),
  playIndex: (index: number): Promise<QueueState> => ipcRenderer.invoke('playback:playIndex', index),
  pause: (): Promise<QueueState> => ipcRenderer.invoke('playback:pause'),
  stop: (): Promise<QueueState> => ipcRenderer.invoke('playback:stop'),
  next: (): Promise<QueueState> => ipcRenderer.invoke('playback:next'),
  previous: (): Promise<QueueState> => ipcRenderer.invoke('playback:previous'),
  onTrackEnded: (): Promise<QueueState> => ipcRenderer.invoke('playback:ended'),
  onMediaError: (message: string): Promise<QueueState> => ipcRenderer.invoke('playback:mediaError', message),
  overridePlayNow: (filePath: string): Promise<QueueState> =>
    ipcRenderer.invoke('override:playNow', filePath),
  overridePlayNowPick: (): Promise<QueueState> => ipcRenderer.invoke('override:playNowPick'),
  onState: (fn: (s: QueueState) => void): (() => void) => {
    const l = (_: Electron.IpcRendererEvent, s: QueueState): void => fn(s)
    ipcRenderer.on('playback:state', l)
    return () => ipcRenderer.removeListener('playback:state', l)
  },
  onFileUrl: (fn: (url: string | null) => void): (() => void) => {
    const l = (_: Electron.IpcRendererEvent, url: string | null): void => fn(url)
    ipcRenderer.on('playback:file-url', l)
    return () => ipcRenderer.removeListener('playback:file-url', l)
  },
  schedulesList: (): Promise<ScheduleEntry[]> => ipcRenderer.invoke('schedules:list'),
  schedulesAdd: (): Promise<ScheduleEntry[]> => ipcRenderer.invoke('schedules:add'),
  schedulesUpdate: (entry: ScheduleEntry): Promise<ScheduleEntry[]> =>
    ipcRenderer.invoke('schedules:update', entry),
  schedulesRemove: (id: string): Promise<ScheduleEntry[]> => ipcRenderer.invoke('schedules:remove', id),
  schedulesPickTarget: (id: string): Promise<ScheduleEntry[]> =>
    ipcRenderer.invoke('schedules:pickTarget', id),
  onSchedulesChanged: (fn: (list: ScheduleEntry[]) => void): (() => void) => {
    const l = (_: Electron.IpcRendererEvent, list: ScheduleEntry[]): void => fn(list)
    ipcRenderer.on('schedules:changed', l)
    return () => ipcRenderer.removeListener('schedules:changed', l)
  },
  remoteGetStatus: (): Promise<{
    enabled: boolean
    port: number
    token: string
    localUrl: string
    lanUrl: string | null
  }> => ipcRenderer.invoke('remote:getStatus'),
  setRemoteSettings: (patch: {
    remotePort?: number
    remoteApiEnabled?: boolean
  }): Promise<AppSettings> => ipcRenderer.invoke('settings:setRemote', patch),
  genresList: (): Promise<GenreRule[]> => ipcRenderer.invoke('genres:list'),
  genresResetDefaults: (): Promise<GenreRule[]> => ipcRenderer.invoke('genres:resetDefaults'),
  genresAdd: (): Promise<GenreRule[]> => ipcRenderer.invoke('genres:add'),
  genresRemove: (id: string): Promise<GenreRule[]> => ipcRenderer.invoke('genres:remove', id),
  genresUpdate: (rule: GenreRule): Promise<GenreRule[]> => ipcRenderer.invoke('genres:update', rule),
  genresPickFolder: (id: string): Promise<GenreRule[]> => ipcRenderer.invoke('genres:pickFolder', id),
  genresContents: (id: string): Promise<GenreFolderItem[]> => ipcRenderer.invoke('genres:contents', id),
  genresRunNow: (id: string): Promise<QueueState> => ipcRenderer.invoke('genres:runNow', id),
  openExternal: (url: string): Promise<void> => shell.openExternal(url),
  playlistsList: (): Promise<SavedPlaylist[]> => ipcRenderer.invoke('playlists:list'),
  playlistsCreate: (name?: string): Promise<SavedPlaylist[]> =>
    ipcRenderer.invoke('playlists:create', name),
  playlistsRename: (id: string, name: string): Promise<SavedPlaylist[]> =>
    ipcRenderer.invoke('playlists:rename', id, name),
  playlistsDelete: (id: string): Promise<SavedPlaylist[]> => ipcRenderer.invoke('playlists:delete', id),
  playlistsGetTracks: (id: string): Promise<PlaylistTrackRow[]> =>
    ipcRenderer.invoke('playlists:getTracks', id),
  playlistsAddFiles: (id: string, paths: string[]): Promise<PlaylistTrackRow[]> =>
    ipcRenderer.invoke('playlists:addFiles', id, paths),
  playlistsPickFiles: (id: string): Promise<PlaylistTrackRow[]> =>
    ipcRenderer.invoke('playlists:pickFiles', id),
  playlistsRemoveTrack: (id: string, sortOrder: number): Promise<PlaylistTrackRow[]> =>
    ipcRenderer.invoke('playlists:removeTrack', id, sortOrder),
  playlistsReorder: (id: string, from: number, to: number): Promise<PlaylistTrackRow[]> =>
    ipcRenderer.invoke('playlists:reorder', id, from, to),
  playlistsPlayNow: (id: string): Promise<QueueState> => ipcRenderer.invoke('playlists:playNow', id),
  playlistsEnqueue: (id: string): Promise<QueueState> => ipcRenderer.invoke('playlists:enqueue', id)
}

contextBridge.exposeInMainWorld('api', api)
