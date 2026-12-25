import assert from 'node:assert/strict'
import test from 'node:test'
import { createUpdateCheck } from '../lib/updates.js'
import { createApi } from '../lib/api.js'

const sha = 'a'.repeat(40)
test('checks only the pinned manifest, coalesces requests and compares stable versions numerically', async () => {
  let time = 0, count = 0
  const request = async (url, options) => {
    count++
    assert.equal(options.redirect, 'error')
    assert.equal(options.body, undefined)
    if (url === 'https://api.github.com/repos/wxxdao/rijian/commits/main') return new Response(sha)
    assert.equal(url, 'https://api.github.com/repos/wxxdao/rijian/contents/package.json?ref=' + sha)
    return Response.json({ name: 'daily-book', version: '0.2.10', releaseNotes: '新版内容' })
  }
  const lookup = createUpdateCheck({ current: '0.2.9', request, now: () => time })
  const [result] = await Promise.all([lookup(), lookup()])
  assert.deepEqual(result.update, { sha, version: '0.2.10', notes: '新版内容' })
  const api = createApi({ updates: lookup })
  assert.deepEqual(await (await api({ path: '/updates', method: 'GET' })).json(), result)
  assert.equal(count, 2)
  time = 60000
  await api({ path: '/updates', method: 'POST', body: async () => ({}) })
  assert.equal(count, 4)
  assert.equal((await createUpdateCheck({ current: '0.2.11', request })()).update, undefined)
})
test('offline, invalid commits, unrelated packages and prereleases never offer installation', async () => {
  for (const request of [
    async () => { throw Error('offline') },
    async () => new Response('main'),
    ...[{ name: 'other', version: '1.0.0' }, { name: 'daily-book', version: '1.0.0-rc.1' }]
      .map(manifest => async url => url.endsWith('/main') ? new Response(sha) : Response.json(manifest))
  ]) {
    const result = await createUpdateCheck({ request })()
    assert.equal(result.unavailable, true)
    assert.equal(result.update, undefined)
  }
})

test('DSH panel shows the dot, defers a release, flushes before installing and pins Git', {
  skip: !process.env.DAILY_BOOK_PLAYWRIGHT, timeout: 35000
}, async t => {
  const { createRequire } = await import('node:module')
  const { chromium } = createRequire(import.meta.url)(process.env.DAILY_BOOK_PLAYWRIGHT)
  const { build } = await import('../app/node_modules/vite/dist/node/index.js')
  const bundle = await build({
    root: 'app', configFile: false, logLevel: 'silent',
    plugins: [{ name: 'fixture', resolveId: id => id === 'fixture' ? id : null,
      load: id => id === 'fixture' ? `
        import React from 'react'
        import {createRoot} from 'react-dom/client'
        window.__ModuleLoader__ = {load({factory}) {
          const slots = {}
          const manager = {
            listBundles: async () => ({ok:true,value:[{name:'daily-book',update:'git'}]}),
            updateBundle: async (...args) => {
              window.calls.push(args)
              return {ok:true,value:{step:'install',result:{application:'restart-required'}}}
            }
          }
          const ctx = { effect: fn=>fn(), remote:{pluginManager:manager}, inject:(_,fn)=>fn(ctx),
            slots:{ inject:(_,fn)=>fn(),register:({name},el)=>{slots[name]=el} } }
          factory(()=>React).apply(ctx)
          createRoot(document.body).render(React.createElement(React.Fragment,null,
            React.createElement(slots['sidebar.panellist']),React.createElement(slots.main)))
        }}
      ` : null }],
    build: { write: false, rollupOptions: { input: 'fixture' } }
  })
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/updates')) return route.fulfill({ json: {
      current: '0.2.4', update: { version: '0.2.5', notes: '测试更新说明', sha }
    } })
    return route.fulfill({ contentType: 'text/html', body: '<body></body>' })
  })
  await page.goto('https://rijian.test/')
  await page.evaluate(() => { window.calls = [] })
  await page.addScriptTag({ content: bundle.output[0].code })
  await page.addScriptTag({ path: 'lib/client.js' })
  const dot = page.locator('circle[fill="#ce362b"]')
  await dot.waitFor()
  await page.getByText('测试更新说明').waitFor()
  await page.getByText('稍后提醒').click()
  await dot.waitFor({state:'hidden'})
  await page.getByText('新版 0.2.5').click()
  const install = page.getByText('立即更新')
  await page.evaluate(() => { document.querySelector('iframe').contentWindow.__RIJIAN_FLUSH__ = async () => false })
  await install.click()
  await page.getByText(/手稿尚未保存/).waitFor()
  assert.deepEqual(await page.evaluate(() => window.calls), [])
  await page.evaluate(() => { document.querySelector('iframe').contentWindow.__RIJIAN_FLUSH__ = async () => true })
  await install.click()
  await page.getByText(/新版已安装，请重启/).waitFor()
  assert.deepEqual(await page.evaluate(() => window.calls),
    [['daily-book', '0.2.5', { spec: 'git+https://github.com/wxxdao/rijian.git#' + sha }]])
})
