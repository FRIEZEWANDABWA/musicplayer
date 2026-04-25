import * as sch from 'node-schedule'
import type { ScheduleEntry } from '../shared/types'
import { log } from './logger'

function ruleFor(entry: ScheduleEntry): sch.RecurrenceSpecObjLit {
  const rule: sch.RecurrenceSpecObjLit = {
    hour: entry.hour,
    minute: entry.minute,
    second: 0
  }
  if (entry.daysOfWeek.length > 0) {
    rule.dayOfWeek = [...entry.daysOfWeek]
  }
  return rule
}

export class ScheduleController {
  private list: ScheduleEntry[] = []
  private jobs = new Map<string, sch.Job>()

  constructor(
    private readonly firePlayNow: (path: string) => Promise<void>,
    private readonly fireEnqueueNext: (path: string) => Promise<void>,
    private readonly firePlaylist: (paths: string[], mode: 'play_now' | 'enqueue') => Promise<void>
  ) {}

  getList(): ScheduleEntry[] {
    return this.list.map((s) => ({ ...s }))
  }

  setList(next: ScheduleEntry[]): void {
    this.list = next.map((s) => ({ ...s }))
    this.rescheduleAll()
  }

  private cancelAll(): void {
    for (const id of this.jobs.keys()) {
      sch.cancelJob(id)
    }
    this.jobs.clear()
  }

  private rescheduleAll(): void {
    this.cancelAll()
    for (const s of this.list) {
      if (!s.enabled) continue
      if (this.targetsFor(s).length === 0) continue
      const job = sch.scheduleJob(s.id, ruleFor(s), () => {
        void this.fire(s)
      })
      this.jobs.set(s.id, job)
    }
    void log('info', 'schedule.rescheduled', { jobs: this.jobs.size })
  }

  private async fire(s: ScheduleEntry): Promise<void> {
    await log('info', 'schedule.fire', {
      id: s.id,
      label: s.label,
      action: s.action,
      path: s.targetPath,
      count: this.targetsFor(s).length
    })
    try {
      const targets = this.targetsFor(s)
      if (s.action === 'play_now_playlist') {
        await this.firePlaylist(targets, 'play_now')
      } else if (s.action === 'enqueue_playlist') {
        await this.firePlaylist(targets, 'enqueue')
      } else if (s.action === 'play_now') {
        await this.firePlayNow(targets[0])
      } else {
        await this.fireEnqueueNext(targets[0])
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      await log('error', 'schedule.fire_failed', { id: s.id, message })
    }
  }

  private targetsFor(s: ScheduleEntry): string[] {
    const many = (s.targetPaths ?? []).filter(Boolean)
    if (many.length > 0) return many
    return s.targetPath ? [s.targetPath] : []
  }

  async shutdown(): Promise<void> {
    this.cancelAll()
    await sch.gracefulShutdown()
  }
}
