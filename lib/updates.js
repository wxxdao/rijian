import { readFileSync } from 'node:fs'

const installed = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const api = 'https://api.github.com/repos/wxxdao/rijian'
const stable = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/

export function createUpdateCheck({ request = fetch, now = Date.now, current = installed.version } = {}) {
  let cached, expires = 0, pending
  async function check() {
    const signal = AbortSignal.timeout(15000)
    async function get(path, accept) {
      const response = await request(api + path, {
        headers: { Accept: accept, 'User-Agent': 'rijian-update-check' }, signal, redirect: 'error'
      })
      if (!response.ok) throw new Error('GitHub unavailable')
      return response
    }
    const sha = (await (await get('/commits/main', 'application/vnd.github.sha')).text()).trim()
    if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Invalid commit')
    const pkg = await (await get('/contents/package.json?ref=' + sha, 'application/vnd.github.raw+json')).json()
    if (pkg.name !== installed.name || typeof pkg.version !== 'string' || !stable.test(pkg.version)) {
      throw new Error('Invalid release')
    }
    const parts = current.split('.').map(Number)
    const delta = pkg.version.split('.').map((v, i) => Number(v) - parts[i]).find(n => n !== 0)
    if (!(delta > 0)) return { current }
    const notes = typeof pkg.releaseNotes === 'string' ? pkg.releaseNotes.trim().slice(0, 500) : ''
    return { current, update: { version: pkg.version, sha, notes } }
  }
  return function lookup(manual = false) {
    if (pending) return pending
    if (cached && now() < expires && (!manual || now() - cached.checkedAt < 30000)) return Promise.resolve(cached)
    pending = check().catch(() => ({ current, unavailable: true, update: cached?.update }))
      .then(result => {
        cached = { ...result, checkedAt: now() }
        expires = cached.checkedAt + (result.unavailable ? 5 * 60000 : 3600000)
        return cached
      }).finally(() => { pending = undefined })
    return pending
  }
}
