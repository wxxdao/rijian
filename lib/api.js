import { createUpdateCheck } from './updates.js'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { HttpError, dateKey, mergeClientState, monthKey, recentWritingContext, record, stateTag, string, validNotebook, validSchedule, validState } from './state.js'
import { scheduleNote } from './schedule.js'

export const base = '/plugins/daily-book'
const maxBody = 16 * 1024 * 1024
const types = {
  '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ico': 'image/x-icon'
}

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }
  })
}

function check(ok, error, status = 400) {
  if (!ok) throw new HttpError(status, error)
}

const short = value => string(value) && value.length <= 4000

export async function readJson(request, headers) {
  check(/^application\/json(?:\s*;|$)/i.test(headers['content-type'] ?? ''), '请提交 JSON', 415)
  check(!(Number(headers['content-length']) > maxBody), '请求过大', 413)
  const chunks = []
  let length = 0
  // Drain oversized streams before sending a JSON error; never buffer more than the limit.
  for await (const chunk of request) {
    length += Buffer.byteLength(chunk)
    if (length <= maxBody) chunks.push(Buffer.from(chunk))
  }
  check(length <= maxBody, '请求过大', 413)
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw new HttpError(400, 'JSON 格式错误') }
}

function only(method, expected) {
  check(method === expected, '请求方法不支持', 405)
}

async function frontend(dir, path, method) {
  check(method === 'GET' || method === 'HEAD', '请求方法不支持', 405)
  const page = path === '' || path === '/' || path === '/app'
  if (!page) {
    check(/^\/assets\/[a-zA-Z0-9_.-]+$/.test(path) && Object.hasOwn(types, extname(path)), '资源不存在', 404)
  }
  let content
  try { content = await readFile(join(dir, page ? 'index.html' : path.slice(1))) }
  catch (error) {
    if (error.code === 'ENOENT') throw new HttpError(page ? 503 : 404, page ? '日笺前端尚未构建' : '资源不存在')
    throw error
  }
  if (page) {
    const document = content.toString('utf8').replace(/<(head)(\s[^>]*)?>/i,
      (match) => match + '<script>window.__DSH_PLUGIN_BASE__=' + JSON.stringify(base) + ';</script>')
      .replace(/\b(src|href)=(["'])(?:\.\/|\/)?assets\//g, '$1=$2' + base + '/assets/')
    return new Response(method === 'HEAD' ? null : document, {
      headers: {
        'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
        'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff'
      }
    })
  }
  return new Response(method === 'HEAD' ? null : content, {
    headers: { 'content-type': types[extname(path)], 'x-content-type-options': 'nosniff' }
  })
}

export function createApi({ store, ai, scheduler, frontendDir, mail, inbox, invitations, images, updates = createUpdateCheck(), warn = () => {} }) {
  return async function dispatch({ method, path, headers = {}, body, signal }) {
    try {
      if (path === '/updates') {
        check(method === 'GET' || method === 'POST', '请求方法不支持', 405)
        if (method === 'POST') await body()
        return json(await updates(method === 'POST'), 200, { 'cache-control': 'no-store' })
      }
      if (path === '/images') {
        only(method, 'POST')
        const { id } = await images.save(await body())
        return json({ url: base + '/images/' + id }, 201)
      }
      if (path.startsWith('/images/')) {
        check(method === 'GET' || method === 'HEAD', '请求方法不支持', 405)
        return await images.read(path.slice('/images/'.length), method)
      }
      if (path === '/mail/status') {
        only(method, 'GET')
        return json(await mail.status())
      }
      if (path === '/mail/settings') {
        if (method === 'GET') return json(await mail.settings())
        only(method, 'PUT')
        return json(await mail.saveSettings(await body()))
      }
      if (path === '/mail/microsoft') {
        only(method, 'POST')
        return json(await mail.microsoft(await body()))
      }
      if (path === '/mail/connections') {
        only(method, 'POST')
        await body()
        const report = result => result.status === 'fulfilled' ? { ok: true } :
          { ok: false, message: result.reason instanceof HttpError ? result.reason.message : '连接测试失败' }
        const [smtp, imap] = await Promise.allSettled([mail.checkSmtp(), inbox.checkImap()])
        return json({ smtp: report(smtp), imap: report(imap) })
      }
      if (path === '/mail/send') {
        only(method, 'POST')
        return json(await mail.send(await body()))
      }
      if (path === '/mail/inbox') {
        if (method === 'GET') return json(await inbox.contents(scheduler.currentDate()))
        only(method, 'POST')
        await body()
        return json(await inbox.sync({ manual: true }))
      }
      if (path === '/mail/invitations') {
        if (method === 'GET') return json({ invitations: await invitations.list() })
        if (method === 'DELETE') {
          await invitations.remove(await body())
          return json({ ok: true })
        }
        only(method, 'POST')
        await invitations.submit(await body())
        return json({ ok: true })
      }
      if (path === '/state') {
        if (method === 'GET') {
          const state = await store.read()
          return json(state, 200, { etag: stateTag(state) })
        }
        only(method, 'PUT')
        const input = await body()
        check(validState(input), '日笺数据格式错误')
        let scheduleChanged = false
        const state = await store.update(before => {
          const tag = headers['if-match']
          check(!tag || tag === '*' || tag === stateTag(before), '本地数据已更新，请先重新读取', 412)
          scheduleChanged = JSON.stringify(before.settings.schedule) !== JSON.stringify(input.settings.schedule)
          return mergeClientState(before, input)
        })
        if (scheduleChanged) void scheduler.tick()
        return json({ ok: true }, 200, { etag: stateTag(state) })
      }
      if (path === '/health') {
        only(method, 'GET')
        const [storageReady, aiReady] = await Promise.all([store.probe().catch(() => false), ai.ready()])
        return json({ ok: storageReady, aiReady, storageReady, scheduleSynced: storageReady, mode: 'dsh-host' })
      }
      if (path === '/schedule/sync') {
        only(method, 'POST')
        const config = await body()
        check(validSchedule(config), '定时策略格式错误')
        await store.update(before => {
          const old = before.settings.schedule
          if (Object.keys(config).every(key => config[key] === old[key])) return before
          return { ...before, settings: { ...before.settings, schedule: config } }
        })
        void scheduler.tick()
        return json({ synced: true, nextRunNote: scheduleNote(config) })
      }
      if (path === '/schedule/today') {
        only(method, 'GET')
        const db = await store.read()
        const date = scheduler.currentDate()
        const topic = db.prompts['personal:' + date]
        return json({ date, text: db.settings.schedule.desktopNotify && topic?.source === 'schedule' ? topic.text : null })
      }

      const monthRoute = /^\/month-themes\/([^/]+)\/generate$/.exec(path)
      const dailyRoute = /^\/prompts\/([^/]+)\/generate$/.exec(path)
      const partnerRoute = /^\/partners\/([^/]+)\/ai-reply$/.exec(path)
      if (monthRoute || dailyRoute || partnerRoute) {
        only(method, 'POST')
        const data = await body()
        check(record(data), '生成参数格式错误')
        if (monthRoute) {
          const { month, stylePreference, partnerName } = data
          check(monthKey(month) && month === monthRoute[1] && short(stylePreference) &&
            (partnerName === undefined || short(partnerName)), '月主题参数格式错误')
          const db = await store.read()
          return json({ text: await ai.month({ month, stylePreference, partnerName, recentEntries: recentWritingContext(db, 10) }, signal) })
        }
        if (dailyRoute) {
          const { date, monthTheme, stylePreference, avoid } = data
          check(dateKey(date) && date === dailyRoute[1] && short(monthTheme) && short(stylePreference) &&
            Array.isArray(avoid) && avoid.length <= 300 && avoid.every(item => string(item) && item.length <= 4000),
            '日题参数格式错误')
          const db = await store.read()
          return json({ text: await ai.daily({ date, monthTheme, stylePreference, avoid, recentEntries: recentWritingContext(db, 7) }, signal) })
        }
        const { notebook, mode, promptText, myContent, penName } = data
        check(validNotebook(notebook) && notebook.partner.type === 'ai' &&
          encodeURIComponent(notebook.id) === partnerRoute[1] && short(notebook.partner.persona) &&
          short(notebook.partner.name) && short(notebook.theme) && short(promptText) && short(penName) &&
          (mode === 'same-prompt' || mode === 'respond-to-mine' && string(myContent) && myContent.trim() && myContent.length <= 80_000),
          'AI 同砚参数格式错误')
        return json({ text: await ai.reply({ notebook, mode, promptText, myContent, penName }, signal) })
      }
      return await frontend(frontendDir, path, method)
    } catch (error) {
      if (error instanceof HttpError) return json({ ok: false, error: error.message }, error.status)
      warn(error)
      return json({ ok: false, error: '日笺服务暂不可用，请检查本地数据或稍后重试' }, 500)
    }
  }
}
