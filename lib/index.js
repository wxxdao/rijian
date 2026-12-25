import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAi, service } from './ai.js'
import { base, createApi, readJson } from './api.js'
import { createScheduler } from './schedule.js'
import { createStore } from './state.js'
import { createMail } from './mail.js'
import { createInbox } from './inbox.js'
import { createInvitations } from './invitations.js'
import { createImages } from './images.js'

export const name = 'daily-book'
export const inject = ['connection', 'webServer']

export function apply(ctx, config = {}) {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  const directory = config.dataDir || join(home, 'data', name)
  const workspaceDir = config.workspaceDir || join(home, 'workspaces', name)
  const frontendDir = config.frontendDir || process.env.DAILY_BOOK_FRONTEND_DIR || fileURLToPath(new URL('../frontend/', import.meta.url))
  const timeZone = config.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone
  const connection = service(ctx, 'connection')
  const webServer = service(ctx, 'webServer')
  const store = createStore(directory)
  const mail = createMail({ directory, configFile: config.smtpConfigFile, outlookClientId: config.outlookClientId })
  const ai = createAi(ctx)
  const scheduler = createScheduler({
    store, ai, timeZone,
    warn: (kind, error) => ctx.logger?.warn('日笺 %s 定时出题失败 (%s)', kind, error.status ?? error.code ?? 'storage')
  })
  const currentMonth = () => scheduler.currentDate().slice(0, 7)
  const inbox = createInbox({ store, mail, currentMonth })
  const invitations = createInvitations({ store, mail, currentMonth })
  const dispatch = createApi({
    store, ai, scheduler, frontendDir, mail, inbox, invitations, images: createImages(directory),
    warn: error => ctx.logger?.warn('日笺请求失败 (%s)', error.code ?? error.name)
  })

  // Conversation registration is optional in backend-only profiles.
  ctx.inject?.(['workspaceRegistry'], scope => {
    scope.effect(() => {
      const registry = service(scope, 'workspaceRegistry')
      const registration = mkdir(workspaceDir, { recursive: true, mode: 0o700 })
        .then(() => registry.create(workspaceDir, '日笺'))
        .then(async workspace => {
          // create() reuses the canonical directory without updating its title.
          if (workspace?.title === '每日书') await workspace.setTitle?.('日笺')
        })
        .catch(error => scope.logger?.warn('日笺对话文件夹创建失败：%s', error.message))
      return async () => { await registration }
    }, 'daily-book: conversation workspace')
  })

  // Desktop forwards this prefix to the same authenticated WebServer used by
  // Connection. Connection.fetch.register is limited to exact /api/... paths.
  async function handler(req, res, peer) {
    // DSH 0.3 authenticates required routes before dispatch. Older WebServers
    // call handler(req, res) and leave admission to the plugin.
    const admission = peer === undefined ? connection.admit(req) : { peer }
    if ('rejection' in admission || admission.peer?.principal?.kind !== 'owner') {
      res.writeHead(admission.rejection ?? 403)
      res.end()
      return
    }
    const abort = new AbortController()
    const onClose = () => { if (!res.writableFinished) abort.abort() }
    res.once('close', onClose)
    try {
      const url = new URL(req.url, 'http://localhost')
      const response = await dispatch({
        method: req.method, path: url.pathname.slice(base.length), headers: req.headers,
        body: () => readJson(req, req.headers), signal: abort.signal
      })
      if (abort.signal.aborted) return
      res.writeHead(response.status, Object.fromEntries(response.headers))
      res.end(Buffer.from(await response.arrayBuffer()))
    } finally { res.off('close', onClose) }
  }
  // Leave /plugins/daily-book/client.js to DSH's bundle registry.
  for (const path of ['', '/app', '/updates', '/state', '/health', '/schedule/sync', '/schedule/today', '/mail/status', '/mail/settings', '/mail/send', '/mail/inbox', '/mail/invitations', '/mail/microsoft', '/mail/connections']) {
    ctx.effect(() => webServer.register({ kind: 'exact', path: base + path, auth: 'required', handler }), 'daily-book: ' + path)
  }
  for (const path of ['/assets', '/images', '/month-themes', '/prompts', '/partners']) {
    ctx.effect(() => webServer.register({ kind: 'prefix', path: base + path, auth: 'required', handler }), 'daily-book: ' + path)
  }

  ctx.effect(() => {
    void scheduler.tick()
    const timer = setInterval(() => { void scheduler.tick() }, 30_000)
    timer.unref()
    return async () => {
      clearInterval(timer)
      await scheduler.close()
    }
  }, 'daily-book: scheduled writing prompts')

  ctx.effect(() => {
    inbox.start()
    return inbox.close
  }, 'daily-book: incoming letters')
}
