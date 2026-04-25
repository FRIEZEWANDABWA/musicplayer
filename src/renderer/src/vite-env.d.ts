/// <reference types="vite/client" />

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
} from '../../shared/types'

interface BroadcastApi {
  getSettings(): Promise<AppSettings>
  setWatchFolder(folder: string): Promise<AppSettings>
  setCrossfadeSeconds(seconds: number): Promise<AppSettings>
  pickFolder(): Promise<string | null>
  pickFiles(): Promise<string[]>
  importFolder(): Promise<QueueState>
  mediaList(limit?: number): Promise<MediaItem[]>
  getQueueState(): Promise<QueueState>
  historyList(limit?: number): Promise<PlaybackHistoryEntry[]>
  getCurrentFileUrl(): Promise<string | null>
  getFileUrlForIndex(index: number): Promise<string | null>
  addFiles(paths: string[]): Promise<QueueState>
  remove(index: number): Promise<QueueState>
  reorder(from: number, to: number): Promise<QueueState>
  clear(): Promise<QueueState>
  play(): Promise<QueueState>
  playIndex(index: number): Promise<QueueState>
  pause(): Promise<QueueState>
  stop(): Promise<QueueState>
  next(): Promise<QueueState>
  previous(): Promise<QueueState>
  onTrackEnded(): Promise<QueueState>
  onMediaError(message: string): Promise<QueueState>
  overridePlayNow(filePath: string): Promise<QueueState>
  overridePlayNowPick(): Promise<QueueState>
  onState(fn: (s: QueueState) => void): () => void
  onFileUrl(fn: (url: string | null) => void): () => void
  schedulesList(): Promise<ScheduleEntry[]>
  schedulesAdd(): Promise<ScheduleEntry[]>
  schedulesUpdate(entry: ScheduleEntry): Promise<ScheduleEntry[]>
  schedulesRemove(id: string): Promise<ScheduleEntry[]>
  schedulesPickTarget(id: string): Promise<ScheduleEntry[]>
  onSchedulesChanged(fn: (list: ScheduleEntry[]) => void): () => void
  remoteGetStatus(): Promise<{
    enabled: boolean
    port: number
    token: string
    localUrl: string
    lanUrl: string | null
  }>
  setRemoteSettings(patch: { remotePort?: number; remoteApiEnabled?: boolean }): Promise<AppSettings>
  genresList(): Promise<GenreRule[]>
  genresResetDefaults(): Promise<GenreRule[]>
  genresAdd(): Promise<GenreRule[]>
  genresRemove(id: string): Promise<GenreRule[]>
  genresUpdate(rule: GenreRule): Promise<GenreRule[]>
  genresPickFolder(id: string): Promise<GenreRule[]>
  genresContents(id: string): Promise<GenreFolderItem[]>
  genresRunNow(id: string): Promise<QueueState>
  openExternal(url: string): Promise<void>
  playlistsList(): Promise<SavedPlaylist[]>
  playlistsCreate(name?: string): Promise<SavedPlaylist[]>
  playlistsRename(id: string, name: string): Promise<SavedPlaylist[]>
  playlistsDelete(id: string): Promise<SavedPlaylist[]>
  playlistsGetTracks(id: string): Promise<PlaylistTrackRow[]>
  playlistsAddFiles(id: string, paths: string[]): Promise<PlaylistTrackRow[]>
  playlistsPickFiles(id: string): Promise<PlaylistTrackRow[]>
  playlistsRemoveTrack(id: string, sortOrder: number): Promise<PlaylistTrackRow[]>
  playlistsReorder(id: string, from: number, to: number): Promise<PlaylistTrackRow[]>
  playlistsPlayNow(id: string): Promise<QueueState>
  playlistsEnqueue(id: string): Promise<QueueState>
}

declare global {
  interface Window {
    api: BroadcastApi
  }
}

export {}
