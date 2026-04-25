import { appendFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { LogLevel, LogRecord } from '../shared/types'

let logDir = ''

export function initLogger(dir: string): void {
  logDir = join(dir, 'logs')
}

function line(record: LogRecord): string {
  return `${JSON.stringify(record)}\n`
}

export async function log(
  level: LogLevel,
  event: string,
  data?: Record<string, unknown>
): Promise<void> {
  const record: LogRecord = {
    ts: new Date().toISOString(),
    level,
    event,
    data
  }
  if (typeof process !== 'undefined' && process.stdout) {
    process.stdout.write(line(record))
  }
  if (!logDir) return
  try {
    await mkdir(logDir, { recursive: true })
    const file = join(logDir, 'app.jsonl')
    await appendFile(file, line(record), 'utf8')
  } catch {
    // avoid throwing from logger
  }
}
