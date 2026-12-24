import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Writable } from 'node:stream'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import * as plugin from '../lib/index.js'
import { createAi } from '../lib/ai.js'
import { createScheduler } from '../lib/schedule.js'
import { createStore, emptyState } from '../lib/state.js'

async function temporary(t) {
  const directory = await mkdtemp(join(tmpdir(), 'daily-book-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

const configPaused = {
  ...emptyState().settings.schedule,
  monthlyAutoDraft: false,
  dailyAutoPrompt: false
}

function facilities() {
  const routes = new Map()
  return {
    routes,
    connection: {
      admit(request) {
        const owner = request.headers.authorization
        return owner ? { peer: { principal: { kind: owner } } } : { rejection: 401 }
      }
    },
    webServer: {
      register(route) {
        routes.set(route.path, route)
        return () => routes.delete(route.path)
      }
    }
  }
}

async function request(routes, suffix, { method = 'GET', data, headers = {}, owner = 'owner', peer } = {}) {
  const path = '/plugins/daily-book' + suffix
  const match = routes.get(path) ?? Array.from(routes.values()).find(route =>
    route.kind === 'prefix' && path.startsWith(route.path + '/'))
  assert.ok(match, 'route for ' + suffix)
  const req = new PassThrough()
  req.method = method
  req.url = path
  req.headers = { 'content-type': 'application/json', authorization: owner, ...headers }
  req.end(data === undefined ? undefined : JSON.stringify(data))
  const chunks = []
  const res = new Writable({ write(chunk, _, done) { chunks.push(chunk); done() } })
  res.writeHead = (status, headers) => Object.assign(res, { status, headers })
  const finished = once(res, 'finish')
  if (peer === undefined) await match.handler(req, res)
  else await match.handler(req, res, peer)
  await finished
  const raw = Buffer.concat(chunks).toString('utf8')
  const json = res.headers?.['content-type']?.startsWith('application/json') ? JSON.parse(raw) : null
  return { status: res.status, headers: res.headers, raw, json }
}

test('DSH 0.3 routes use the authenticated peer without re-admitting HTTP requests', async t => {
  const temp = await temporary(t)
  const services = facilities()
  services.connection.admit = () => assert.fail('DSH already authenticated this request')
  const disposers = []
  t.after(async () => { for (const dispose of disposers.reverse()) await dispose() })
  await mkdir(join(temp, 'assets'))
  await writeFile(join(temp, 'index.html'), '<html><head></head></html>')
  await writeFile(join(temp, 'assets', 'app.js'), 'export {}')
  plugin.apply({
    get: name => services[name],
    effect(fn) { disposers.push(fn()) }
  }, { frontendDir: temp, dataDir: join(temp, 'data') })
  const peer = { principal: { kind: 'owner' } }
  for (const path of ['/app', '/assets/app.js', '/state']) {
    assert.equal((await request(services.routes, path, { peer, owner: null })).status, 200)
    for (const denied of [null, {}, { principal: { kind: 'remote' } }]) {
      assert.equal((await request(services.routes, path, { peer: denied })).status, 403)
    }
  }
  assert.equal((await request(services.routes, '/state', {
    method: 'PUT', peer: { principal: { kind: 'remote' } }, data: {}
  })).status, 403)
  for (const route of services.routes.values()) assert.equal(route.auth, 'required')
})

test('Host routes enforce owner access, return a durable DB, and detect explicit conflicts', async t => {
  const temp = await temporary(t)
  const frontendDir = join(temp, 'frontend')
  await mkdir(join(frontendDir, 'assets'), { recursive: true })
  await writeFile(join(frontendDir, 'index.html'), '<html><head><script type="module" src="/assets/main.js"></script></head></html>')
  await writeFile(join(frontendDir, 'assets', 'main.js'), 'export {}')
  const dataDir = join(temp, 'data')
  const services = facilities()
  const disposers = []
  t.after(async () => { for (const dispose of disposers.reverse()) await dispose() })
  plugin.apply({
    get: name => services[name],
    effect(fn) { disposers.push(fn()) }
  }, { frontendDir, dataDir, timeZone: 'Asia/Shanghai' })
  const get = (path, options) => request(services.routes, path, options)
  assert.equal((await get('/state', { owner: null })).status, 401)
  assert.equal((await get('/state', { owner: 'remote' })).status, 403)
  const loaded = await get('/state')
  assert.deepEqual(loaded.json.entries, [])
  assert.equal(loaded.json.settings.onboarded, false)
  const health = await get('/health')
  assert.deepEqual(health.json, { ok: true, aiReady: false, storageReady: true, scheduleSynced: true, mode: 'dsh-host' })
  const paused = await get('/schedule/sync', { method: 'POST', data: configPaused })
  assert.equal(paused.json.nextRunNote, '定时任务已暂停')
  const before = await get('/state')
  const draft = { ...before.json, settings: { ...before.json.settings, title: '生活手稿' } }
  const saved = await get('/state', { method: 'PUT', data: draft, headers: { 'if-match': before.headers.etag } })
  assert.equal(saved.status, 200)
  assert.deepEqual(JSON.parse(await readFile(join(dataDir, 'state.json'), 'utf8')), draft)
  assert.equal((await get('/state', { method: 'PUT', data: draft, headers: { 'if-match': before.headers.etag } })).status, 412)
  assert.equal((await get('/state', { method: 'PUT', data: {} })).status, 400)
  const palette = { id: 'custom', name: '松影', frame: '#ebe8dd', paper: '#faf7ee', ink: '#2a251f', accent: '#456951' }
  for (const theme of ['pine', 'celadon', 'autumn', 'custom']) {
    const themed = {
      ...draft,
      savedPrompts: [{ id: 'prompt-1', text: '写一封短笺。', source: 'manual', createdAt: '2026-12-03T06:00:00Z' }],
      settings: { ...draft.settings, theme, customPalette: palette, savedPalettes: [palette] }
    }
    assert.equal((await get('/state', { method: 'PUT', data: themed })).status, 200)
    assert.deepEqual((await get('/state')).json, themed)
  }
  const legacy = emptyState()
  delete legacy.settings.navLabels.themes
  delete legacy.savedPrompts
  assert.equal((await get('/state', { method: 'PUT', data: legacy })).status, 200)
  const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+pXOYAAAAASUVORK5CYII='
  assert.equal((await get('/images', { method: 'POST', owner: null, data: { data: image } })).status, 401)
  assert.equal((await get('/images', { method: 'POST', data: { data: 'YWJj' } })).status, 400)
  const uploaded = await get('/images', { method: 'POST', data: { data: image } })
  assert.equal(uploaded.status, 201)
  assert.match(uploaded.json.url, /^\/plugins\/daily-book\/images\/[a-f0-9]{64}\.png$/)
  const imagePath = uploaded.json.url.slice('/plugins/daily-book'.length)
  assert.equal((await get(imagePath, { owner: 'remote' })).status, 403)
  assert.equal((await get(imagePath)).headers['content-type'], 'image/png')
  assert.deepEqual(await readFile(join(dataDir, 'images', imagePath.split('/').at(-1))), Buffer.from(image, 'base64'))
  assert.equal((await get('/month-themes/2026-12/generate', { method: 'POST', data: { month: '2026-12', stylePreference: '' } })).status, 503)
  assert.equal((await get('/prompts/2026-02-29/generate', {
    method: 'POST', data: { date: '2026-02-29', monthTheme: '', stylePreference: '', avoid: [] }
  })).status, 400)

  const doc = await get('/app')
  assert.match(doc.raw, /__DSH_PLUGIN_BASE__="\/plugins\/daily-book"/)
  assert.match(doc.raw, /src="\/plugins\/daily-book\/assets\/main.js"/)
  assert.equal((await get('/assets/main.js')).raw, 'export {}')
  assert.equal(services.routes.has('/plugins/daily-book/client.js'), false)
  await writeFile(join(dataDir, 'state.json'), 'corrupt')
  assert.equal((await get('/state', { method: 'PUT', data: draft })).status, 500)
  assert.equal((await readFile(join(dataDir, 'state.json'), 'utf8')), 'corrupt')
})

test('Scheduled personal topics commit once and survive a stale UI save', async t => {
  const store = createStore(await temporary(t))
  const calls = []
  const now = () => new Date('2026-12-01T00:30:00Z')
  const ai = {
    month: async () => { calls.push('month'); return '冬日来信' },
    daily: async input => { calls.push(input.monthTheme); return '写一扇冬日里的窗。' }
  }
  const scheduler = createScheduler({ store, ai, now, timeZone: 'Asia/Shanghai' })
  t.after(() => scheduler.close())
  const stale = await store.read()
  await Promise.all([scheduler.tick(), scheduler.tick()])
  await scheduler.tick()
  assert.deepEqual(calls, ['month', '冬日来信'])
  const { mergeClientState } = await import('../lib/state.js')
  await store.update(current => mergeClientState(current, stale))
  assert.equal((await store.read()).prompts['personal:2026-12-01'].text, '写一扇冬日里的窗。')
  assert.equal((await store.read()).monthThemes['personal:2026-12'].source, 'schedule')
})

test('A manual topic written during generation wins', async t => {
  const store = createStore(await temporary(t))
  await store.update(db => ({
    ...db, settings: { ...db.settings, schedule: { ...db.settings.schedule, monthlyAutoDraft: false } }
  }))
  const started = Promise.withResolvers()
  const generated = Promise.withResolvers()
  const ai = { daily: () => { started.resolve(); return generated.promise } }
  const scheduler = createScheduler({ store, ai, now: () => new Date('2026-12-01T00:30:00Z'), timeZone: 'Asia/Shanghai' })
  const tick = scheduler.tick()
  await started.promise
  const topic = { scopeKey: 'personal', date: '2026-12-01', text: '自己的题', source: 'manual', history: [] }
  const key = 'personal:2026-12-01'
  await store.update(db => ({ ...db, prompts: { [key]: topic } }))
  generated.resolve('不覆盖用户的题')
  await tick
  assert.deepEqual((await store.read()).prompts[key], topic)
  await scheduler.close()
})

test('DSH model streams are validated and same-prompt never sends the draft', async () => {
  const requests = []
  const outputs = ['六个字以上的错误题目', '「冬日来信」', '旧题。', '写一杯冷掉的茶。', '最近有哪杯茶让你印象深刻？', '展信佳。']
  const llm = {
    async *stream(request) {
      requests.push(request)
      yield { type: 'text-delta', text: outputs.shift() }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  const ai = createAi({ llm, agentDefaultModel: { currentSelection: () => ({ provider: 'test', model: 'test' }) } })
  assert.equal(await ai.month({ month: '2026-12' }), '冬日来信')
  assert.equal(await ai.daily({ avoid: ['旧题！'] }), '最近有哪杯茶让你印象深刻？')
  assert.equal(await ai.reply({
    notebook: { partner: { name: '同砚', persona: '' }, theme: '' },
    mode: 'same-prompt', myContent: 'PRIVATE BODY', promptText: '茶', penName: '墨客'
  }), '展信佳。')
  assert.doesNotMatch(requests.at(-1).messages[0].content[0].text, /PRIVATE BODY/)
})

test('Plugin activates with bundled Cordis and releases routes on disposal', { skip: !process.env.DSH_CORDIS_MODULE }, async t => {
  const { Context } = await import(pathToFileURL(process.env.DSH_CORDIS_MODULE))
  const context = new Context()
  const services = facilities()
  await context.plugin({
    name: 'daily-book-isolated-host',
    apply(ctx) {
      ctx.provide('connection', services.connection)
      ctx.provide('webServer', services.webServer)
    }
  })
  const temp = await temporary(t)
  const config = { dataDir: join(temp, 'data'), workspaceDir: join(temp, 'workspace'), timeZone: 'Asia/Shanghai' }
  const pluginFiber = context.plugin(plugin, config)
  await pluginFiber
  assert.ok(services.routes.has('/plugins/daily-book/state'))
  assert.equal((await request(services.routes, '/state')).status, 200)

  const groups = new Map()
  let registered = Promise.withResolvers()
  await context.plugin({
    name: 'daily-book-workspace-test',
    apply(ctx) {
      ctx.provide('workspaceRegistry', {
        async create(path, title) {
          assert.ok((await stat(path)).isDirectory())
          if (!groups.has(path)) groups.set(path, { title })
          registered.resolve([path, title])
          return groups.get(path)
        }
      })
    }
  })
  assert.deepEqual(await registered.promise, [config.workspaceDir, '日笺'])
  await pluginFiber.dispose()
  assert.equal(services.routes.size, 0)
  const original = groups.get(config.workspaceDir)
  original.title = '每日书'
  original.setTitle = async title => { original.title = title }
  registered = Promise.withResolvers()
  const reloaded = context.plugin(plugin, config)
  await reloaded
  assert.deepEqual(await registered.promise, [config.workspaceDir, '日笺'])
  assert.equal(groups.size, 1)
  await reloaded.dispose()
  assert.equal(original.title, '日笺')
  original.title = '自定义书房'
  const again = context.plugin(plugin, config)
  await again
  await again.dispose()
  assert.equal(groups.size, 1)
  assert.equal(original.title, '自定义书房')
})

test('manual and scheduled prompts only use opted-in personal excerpts', async t => {
  const { createApi } = await import('../lib/api.js')
  const store = createStore(await temporary(t))
  const now = () => new Date('2026-12-01T00:30:00Z')
  const entry = {
    kind: 'personal', id: 'p:2026-11-30', date: '2026-11-30', title: '', body: '独'.repeat(250),
    author: 'me', wordCount: 250, countsTowardMine: true, isBackfill: false,
    createdAt: now().toISOString(), updatedAt: now().toISOString()
  }
  await store.update(db => ({ ...db, entries: [entry, {
    ...entry, kind: 'collab', id: 'c:book:1', notebookId: 'book', body: '不用于出题'
  }] }))
  const excerpts = []
  const generate = async input => { excerpts.push(input.recentEntries); return '微光' }
  const ai = { daily: generate, month: generate }
  const scheduler = createScheduler({ store, ai, timeZone: 'Asia/Shanghai', now })
  t.after(() => scheduler.close())
  const api = createApi({ store, ai, scheduler })
  const manual = () => api({ method: 'POST', path: '/prompts/2026-12-01/generate',
    body: () => ({ date: '2026-12-01', monthTheme: '', stylePreference: '', avoid: [], useRecentWriting: true }) })
  assert.equal((await manual()).status, 200)
  await scheduler.tick()
  assert.deepEqual(excerpts, [[], [], []])
  await store.update(db => ({ ...db, prompts: {}, monthThemes: {},
    settings: { ...db.settings, schedule: { ...db.settings.schedule, useRecentWriting: true } } }))
  await manual()
  await scheduler.tick()
  const expected = [{ date: entry.date, excerpt: '独'.repeat(220) }]
  assert.deepEqual(excerpts.slice(3), [expected, expected, expected])
})
