import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import test from 'node:test'
import { base, createApi } from '../lib/api.js'
import { createInbox } from '../lib/inbox.js'
import { emptyState } from '../lib/state.js'

// Optional browser test. Intercept every request, including fonts, and never
// connect to the user's DSH profile, mailbox, or model.
test('editor serializes saves, preserves host topics, and stops on a second writer', {
  skip: !process.env.DAILY_BOOK_PLAYWRIGHT, timeout: 45_000
}, async t => {
  const { chromium } = createRequire(import.meta.url)(process.env.DAILY_BOOK_PLAYWRIGHT)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  let db = emptyState()
  db.settings.onboarded = true
  db.settings.penName = '林知秋'
  const store = {
    read: async () => db,
    update: async change => (db = change(db)),
    probe: async () => true
  }
  const date = '2026-12-25'
  const key = 'personal:' + date
  const api = createApi({
    store, frontendDir: resolve('frontend'),
    scheduler: { currentDate: () => date, tick() {} },
    ai: { ready: async () => true },
    inbox: createInbox({ store, mail: { inboxAccount: async () => null } })
  })
  const errors = []
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  let saves = 0
  const context = await browser.newContext({ viewport: { width: 390, height: 800 } })
  await context.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.hostname !== 'rijian.test') return route.abort()
    const path = url.pathname.slice(base.length)
    if (request.method() === 'PUT') {
      assert.ok(request.headers()['if-match'])
      if (++saves === 1) {
        started.resolve()
        await release.promise
      }
    }
    if (path.endsWith('/generate')) errors.push('unexpected model call ' + path)
    const response = await api({
      method: request.method(), path, headers: request.headers(), body: () => request.postDataJSON()
    })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers),
      body: Buffer.from(await response.arrayBuffer()) })
  })
  const open = async () => {
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(5000)
    await page.clock.setFixedTime(new Date(date + 'T12:00:00'))
    await page.goto('https://rijian.test' + base + '/app')
    await page.locator('.tiptap').waitFor()
    return page
  }
  const first = await open()
  const second = await open()
  const flush = page => page.evaluate(() => window.__RIJIAN_FLUSH__())
  const seal = first.locator('.pen-seal span')
  assert.equal(await seal.textContent(), db.settings.penName)
  for (const width of [1280, 320, 390]) {
    await first.setViewportSize({ width, height: 800 })
    assert.ok(await seal.evaluate(el => el.scrollWidth <= el.clientWidth), `pen name clipped at ${width}px`)
  }
  const nav = await first.locator('.nav-tabs').boundingBox()
  const buttons = await first.locator('.header-actions').boundingBox()
  assert.ok(nav.y >= buttons.y + buttons.height)
  await first.locator('.doc-outline-reopen').click()
  await first.locator('.doc-outline-item').nth(1).click()
  await first.locator('.doc-outline-reopen').waitFor()
  await first.getByText('回到今天', { exact: true }).first().click()
  await first.locator('#day-' + date + '.active-day').waitFor()
  await first.locator('.tiptap').fill('第一行')
  const waitForSave = flush(first)
  await started.promise
  await first.locator('.tiptap').fill('第二行')
  assert.equal(saves, 1)
  release.resolve()
  assert.equal(await waitForSave, true)
  assert.equal(db.entries[0].body, '第二行')
  assert.equal(saves, 2)
  db.prompts[key] = { date, scopeKey: 'personal', text: '冬天的颜色', source: 'schedule', history: [] }
  await first.evaluate(() => window.dispatchEvent(new Event('focus')))
  await first.getByText('冬天的颜色').waitFor()
  await first.locator('.tiptap').fill('雪白')
  assert.equal(await flush(first), true)
  assert.equal(db.entries[0].body, '雪白')
  assert.equal(db.prompts[key].text, '冬天的颜色')
  await second.locator('.tiptap').fill('冲突的手稿')
  assert.equal(await flush(second), false)
  await second.getByText('导出副本', { exact: true }).waitFor()
  assert.equal(db.entries[0].body, '雪白')
  await first.getByRole('button', { name: '案头', exact: true }).click()
  const privacy = first.getByRole('switch', { name: '出题时参考近期独写' })
  assert.equal(await privacy.getAttribute('aria-checked'), 'false')
  await privacy.click()
  assert.equal(await flush(first), true)
  assert.equal(db.settings.schedule.useRecentWriting, true)
  const penName = first.getByPlaceholder('墨客', { exact: true })
  await penName.fill('山间一朵云')
  assert.equal(await seal.textContent(), '山间一朵云')
  assert.ok(await seal.evaluate(el => el.scrollWidth <= el.clientWidth))
  const longName = '山间一朵云'.repeat(10)
  await penName.fill(longName)
  await first.getByRole('button', { name: '落笔', exact: true }).click()
  await first.locator('.tiptap').waitFor()
  await first.locator('.pen-seal').hover()
  assert.ok((await first.getByRole('tooltip').innerText()).includes(longName))
  assert.ok(await seal.evaluate(el => el.getBoundingClientRect().right <= window.innerWidth))
  assert.deepEqual(errors, [])
})
