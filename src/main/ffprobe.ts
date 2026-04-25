import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { stat } from 'node:fs/promises'
import type { TrackMeta } from '../shared/types'
import { log } from './logger'

const cache = new Map<string, { mtimeMs: number; meta: TrackMeta }>()
const require = createRequire(import.meta.url)

let resolvedFfprobe: string | null = null

/**
 * Resolution order:
 * 1. FFPROBE_PATH (full path to ffprobe.exe — overrides everything)
 * 2. Bundled platform binary from @ffprobe-installer/ffprobe (works when GUI PATH lacks FFmpeg)
 * 3. ffprobe on PATH
 */
export function getFfprobeBinary(): string {
  if (resolvedFfprobe) return resolvedFfprobe
  const manual = process.env.FFPROBE_PATH?.trim()
  if (manual) {
    resolvedFfprobe = manual
    return resolvedFfprobe
  }
  try {
    const p = require('@ffprobe-installer/ffprobe').path as string
    if (typeof p === 'string' && p.length > 0) {
      resolvedFfprobe = p
      void log('info', 'ffprobe.using_bundled', { path: p })
      return resolvedFfprobe
    }
  } catch {
    /* package missing or unsupported platform */
  }
  resolvedFfprobe = 'ffprobe'
  return resolvedFfprobe
}

function ffprobeBinary(): string {
  return getFfprobeBinary()
}

function runFfprobeJson(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const bin = ffprobeBinary()
    const child = spawn(
      bin,
      [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        filePath
      ],
      { windowsHide: true }
    )
    let out = ''
    let err = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (c) => {
      out += c
    })
    child.stderr.on('data', (c) => {
      err += c
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve(out)
      else reject(new Error(err || `ffprobe exited ${code}`))
    })
  })
}

function pickAudioStream(streams: unknown[]): Record<string, unknown> | undefined {
  if (!Array.isArray(streams)) return undefined
  for (const s of streams) {
    if (s && typeof s === 'object' && (s as { codec_type?: string }).codec_type === 'audio') {
      return s as Record<string, unknown>
    }
  }
  return streams[0] as Record<string, unknown> | undefined
}

export async function probeTrackMeta(filePath: string): Promise<TrackMeta> {
  const st = await stat(filePath)
  const key = filePath
  const hit = cache.get(key)
  if (hit && hit.mtimeMs === st.mtimeMs) {
    return hit.meta
  }

  const raw = await runFfprobeJson(filePath)
  const parsed = JSON.parse(raw) as {
    format?: {
      duration?: string
      bit_rate?: string
      format_name?: string
    }
    streams?: unknown[]
  }
  const format = parsed.format
  const duration = format?.duration != null ? Number(format.duration) : NaN
  if (!Number.isFinite(duration) || duration < 0) {
    throw new Error('ffprobe: missing or invalid duration')
  }
  const stream = pickAudioStream(parsed.streams ?? [])
  const sampleRate =
    stream && stream.sample_rate != null ? Number(stream.sample_rate) : undefined
  const codec = stream && typeof stream.codec_name === 'string' ? stream.codec_name : undefined
  const bitrate =
    format?.bit_rate != null
      ? Number(format.bit_rate)
      : stream && stream.bit_rate != null
        ? Number(stream.bit_rate)
        : undefined

  const meta: TrackMeta = {
    durationSeconds: duration,
    codec,
    bitrate: Number.isFinite(bitrate) ? bitrate : undefined,
    formatName: format?.format_name,
    sampleRate: Number.isFinite(sampleRate) ? sampleRate : undefined
  }
  cache.set(key, { mtimeMs: st.mtimeMs, meta })
  await log('debug', 'ffprobe.cached', { path: filePath, durationSeconds: meta.durationSeconds })
  return meta
}

export async function probeTrackMetaSafe(
  filePath: string
): Promise<{ meta?: TrackMeta; error?: string }> {
  try {
    const meta = await probeTrackMeta(filePath)
    return { meta }
  } catch (e) {
    let message = e instanceof Error ? e.message : String(e)
    if (/ENOENT|spawn .*ffprobe|not found/i.test(message)) {
      message = `${message} — Install FFmpeg (https://ffmpeg.org/download.html), add it to your user PATH, or set FFPROBE_PATH to ffprobe.exe. The app also ships a bundled ffprobe when the @ffprobe-installer/ffprobe package is installed.`
    }
    await log('warn', 'ffprobe.failed', { path: filePath, message })
    return { error: message }
  }
}
