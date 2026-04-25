import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import cors from 'cors'
import express from 'express'
import type { QueueState, ScheduleEntry } from '../shared/types'
import { log } from './logger'
import { remoteLandingPageHtml } from './remoteFallback'

export interface RemotePlaybackBridge {
  getQueue(): QueueState
  addFiles(paths: string[]): Promise<QueueState>
  removeAt(index: number): QueueState
  reorder(from: number, to: number): QueueState
  clear(): QueueState
  play(): QueueState
  playIndex(index: number): QueueState
  pause(): QueueState
  stop(): QueueState
  next(): QueueState
  previous(): QueueState
  playNowPath(path: string): Promise<void>
  getSchedules(): ScheduleEntry[]
  addSchedule(): ScheduleEntry[]
  updateSchedule(entry: ScheduleEntry): ScheduleEntry[]
  removeSchedule(id: string): ScheduleEntry[]
}

export interface RemoteServerOptions {
  getToken: () => string
  isEnabled: () => boolean
  getPort: () => number
  /** Built admin SPA (e.g. `out/admin`). Omit if missing. */
  adminStaticDir: string | null
  bridge: RemotePlaybackBridge
}

let httpServer: Server | null = null

function authMiddleware(getToken: () => string) {
  return (req: express.Request, res: express.Response, next: express.NextFunction): void => {
    const expected = `Bearer ${getToken()}`
    const auth = req.headers.authorization
    if (auth !== expected) {
      res.status(401).json({ error: 'unauthorized' })
      return
    }
    void log('debug', 'remote.api', { method: req.method, path: req.path })
    next()
  }
}

export function startRemoteServer(opts: RemoteServerOptions): void {
  stopRemoteServer()
  if (!opts.isEnabled()) {
    void log('info', 'remote.server_skipped', { reason: 'disabled' })
    return
  }
  const port = opts.getPort()
  const app = express()
  app.disable('x-powered-by')
  app.use(cors({ origin: true }))
  app.use(express.json({ limit: '1mb' }))

  app.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'broadcast-automation-platform' })
  })

  app.get('/api/meta', (_req, res) => {
    res.json({
      remoteApiEnabled: opts.isEnabled(),
      port
    })
  })

  const api = express.Router()
  api.use(authMiddleware(opts.getToken))

  api.get('/queue', (_req, res) => {
    res.json(opts.bridge.getQueue())
  })

  api.post('/queue/add', async (req, res) => {
    const paths = (req.body as { paths?: unknown }).paths
    if (!Array.isArray(paths) || !paths.every((p) => typeof p === 'string')) {
      res.status(400).json({ error: 'paths must be string[]' })
      return
    }
    const state = await opts.bridge.addFiles(paths as string[])
    res.json(state)
  })

  api.post('/queue/remove', (req, res) => {
    const index = (req.body as { index?: unknown }).index
    if (typeof index !== 'number' || !Number.isInteger(index)) {
      res.status(400).json({ error: 'index required' })
      return
    }
    res.json(opts.bridge.removeAt(index))
  })

  api.post('/queue/reorder', (req, res) => {
    const from = (req.body as { from?: unknown }).from
    const to = (req.body as { to?: unknown }).to
    if (typeof from !== 'number' || typeof to !== 'number') {
      res.status(400).json({ error: 'from and to required' })
      return
    }
    res.json(opts.bridge.reorder(from, to))
  })

  api.post('/queue/clear', (_req, res) => {
    res.json(opts.bridge.clear())
  })

  api.post('/playback/play', (_req, res) => {
    res.json(opts.bridge.play())
  })
  api.post('/playback/play-index', (req, res) => {
    const index = (req.body as { index?: unknown }).index
    if (typeof index !== 'number' || !Number.isInteger(index)) {
      res.status(400).json({ error: 'index required' })
      return
    }
    res.json(opts.bridge.playIndex(index))
  })
  api.post('/playback/pause', (_req, res) => {
    res.json(opts.bridge.pause())
  })
  api.post('/playback/stop', (_req, res) => {
    res.json(opts.bridge.stop())
  })
  api.post('/playback/next', (_req, res) => {
    res.json(opts.bridge.next())
  })
  api.post('/playback/previous', (_req, res) => {
    res.json(opts.bridge.previous())
  })

  api.post('/override/play-now', async (req, res) => {
    const path = (req.body as { path?: unknown }).path
    if (typeof path !== 'string' || !path.length) {
      res.status(400).json({ error: 'path required' })
      return
    }
    await opts.bridge.playNowPath(path)
    res.json(opts.bridge.getQueue())
  })

  api.get('/schedules', (_req, res) => {
    res.json(opts.bridge.getSchedules())
  })
  api.post('/schedules', (_req, res) => {
    res.json(opts.bridge.addSchedule())
  })
  api.put('/schedules/:id', (req, res) => {
    const body = req.body as ScheduleEntry
    if (!body || body.id !== req.params.id) {
      res.status(400).json({ error: 'body.id must match URL' })
      return
    }
    res.json(opts.bridge.updateSchedule(body))
  })
  api.delete('/schedules/:id', (req, res) => {
    res.json(opts.bridge.removeSchedule(req.params.id))
  })

  app.use('/api', api)

  const adminIndex =
    opts.adminStaticDir && existsSync(join(opts.adminStaticDir, 'index.html'))
      ? resolve(join(opts.adminStaticDir, 'index.html'))
      : null

  if (adminIndex) {
    app.use(express.static(opts.adminStaticDir!))
    app.use((req, res, next) => {
      if (req.path.startsWith('/api') || req.path === '/health') {
        next()
        return
      }
      res.sendFile(adminIndex, (err) => {
        if (err) next(err)
      })
    })
    void log('info', 'remote.admin_static', { dir: opts.adminStaticDir, index: adminIndex })
  } else {
    app.get('/', (_req, res) => {
      res.type('html').send(remoteLandingPageHtml(port))
    })
    void log('warn', 'remote.admin_missing', {
      hint: 'Run: npx vite build --config vite.admin.config.ts'
    })
  }

  const server = createServer(app)
  server.on('error', (err) => {
    void log('error', 'remote.server_error', { message: err.message })
  })
  server.listen(port, '0.0.0.0', () => {
    void log('info', 'remote.server_listen', {
      port,
      adminSpa: Boolean(adminIndex),
      tryUrl: `http://127.0.0.1:${port}/health`
    })
  })
  httpServer = server
}

export function stopRemoteServer(): void {
  if (httpServer) {
    httpServer.close()
    httpServer = null
    void log('info', 'remote.server_stopped', {})
  }
}
