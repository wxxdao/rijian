import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createApi } from '../lib/api.js'
import { createMail } from '../lib/mail.js'
import { createMicrosoftMail } from '../lib/microsoft-mail.js'

test('mail setup keeps credentials local, and rejects multiline subjects', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'daily-book-mail-config-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const mail = createMail({ directory })
  assert.equal((await mail.status()).ready, false)
  await assert.rejects(mail.send({ to: 'recipient@example.test', subject: 'Subject\r\nBcc: x', body: '正文' }), { status: 400 })
  await assert.rejects(mail.send({ to: 'recipient@example.test', subject: 'Subject', body: '正文' }), { status: 503 })
  if (process.platform !== 'win32') {
    await writeFile(join(directory, 'smtp.json'), '{}', { mode: 0o644 })
    assert.match((await mail.status()).message, /600/)
  }
})

test('SMTP settings save atomically and responses omit the authorization code', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'daily-book-mail-settings-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const api = createApi({ mail: createMail({ directory }) })
  const path = '/mail/settings'
  const get = () => api({ method: 'GET', path })
  const put = input => api({ method: 'PUT', path, body: async () => input })
  const settings = { host: 'smtp.example.test', port: 587, security: 'starttls', from: 'writer@example.test', username: 'writer@example.test' }
  const password = 'fixture-code'
  assert.deepEqual(await (await get()).json(), { settings: null })
  assert.equal((await put(settings)).status, 400)
  assert.deepEqual(await (await put({ ...settings, password })).json(), { settings })
  assert.deepEqual(await (await get()).json(), { settings })
  assert.equal((await put({ ...settings, host: 'smtp.other.test' })).status, 400)
  assert.equal((await put(settings)).status, 200)
  const file = join(directory, 'smtp.json')
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { ...settings, password })
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600)
})

test('QQ mail explicitly selects AUTH LOGIN and other providers keep negotiation', { skip: process.platform === 'win32' }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'daily-book-mail-auth-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const curlCommand = join(directory, 'curl-fixture')
  await writeFile(curlCommand, `#!/bin/sh
cat >/dev/null
case "$*" in
  *smtps://smtp.qq.com:465*'--login-options AUTH=LOGIN'*) exit 0 ;;
  *smtps://smtp.example.test:465*) case "$*" in *AUTH=LOGIN*) exit 67 ;; *) exit 0 ;; esac ;;
  *) exit 67 ;;
esac
`, { mode: 0o700 })
  const mail = createMail({ directory, curlCommand })
  for (const host of ['smtp.qq.com', 'smtp.example.test']) {
    await mail.saveSettings({ host, port: 465, security: 'tls', from: 'writer@example.test', username: 'writer@example.test', password: 'fixture-code' })
    assert.equal((await mail.send({ to: 'writer@example.test', subject: '测试', body: '正文' })).accepted, true)
  }
})

test('custom SMTP and IMAP can keep separate secrets and changing endpoints requires a new secret', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'daily-book-custom-mail-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const mail = createMail({ directory })
  const smtp = { host: 'smtp.example.test', port: 587, security: 'starttls',
    from: 'writer@example.test', username: 'smtp-user', password: 'smtp-fixture' }
  const imap = { host: 'INBOX.EXAMPLE.TEST', port: 143, security: 'starttls',
    username: 'imap-user', reuseSmtpPassword: false, password: 'imap-fixture' }
  const { settings } = await mail.saveSettings({ ...smtp, inboxEnabled: true, imap })
  assert.equal(Object.hasOwn(settings, 'password'), false)
  assert.equal(Object.hasOwn(settings.imap, 'password'), false)
  assert.equal(settings.imap.hasPassword, true)
  assert.deepEqual(await mail.inboxAccount(), { host: 'inbox.example.test', port: 143, security: 'starttls',
    username: 'imap-user', password: 'imap-fixture', from: smtp.from })
  await mail.saveSettings(settings)
  await assert.rejects(mail.saveSettings({ ...settings, imap: { ...settings.imap, host: 'different.example.test' } }), { status: 400 })
  await mail.saveSettings({ ...settings, imap: { ...settings.imap, reuseSmtpPassword: true } })
  assert.equal((await mail.inboxAccount()).password, 'smtp-fixture')
  await mail.saveSettings({ ...(await mail.settings()).settings, inboxEnabled: false })
  assert.equal(await mail.inboxAccount(), null)
})

test('Outlook device authorization persists only private refresh credentials and renews them after restarting', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'daily-book-outlook-mail-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  let time = Date.now()
  let devicePolls = 0
  let refreshes = 0
  const microsoftAuth = createMicrosoftMail(async (url, request) => {
    assert.equal(new URL(url).hostname, 'login.microsoftonline.com')
    const params = request.body
    if (url.endsWith('/devicecode')) {
      assert.match(params.get('scope'), /IMAP.AccessAsUser.All/)
      assert.match(params.get('scope'), /SMTP.Send/)
      return Response.json({ user_code: 'TESTCODE', device_code: 'private-device-fixture', expires_in: 900, interval: 5 })
    }
    if (params.get('grant_type') === 'refresh_token') {
      refreshes++
      assert.equal(params.get('refresh_token'), 'private-refresh-fixture')
      return Response.json({ access_token: 'new-access-fixture', refresh_token: 'rotated-fixture', expires_in: 900 })
    }
    assert.equal(params.get('device_code'), 'private-device-fixture')
    return Response.json(++devicePolls === 1 ? { error: 'authorization_pending' } :
      { access_token: 'private-access-fixture', refresh_token: 'private-refresh-fixture', expires_in: 900 })
  }, () => time)
  const clientId = '4bff37c8-ca92-49d1-a18f-013971bec364'
  const auth = { directory, outlookClientId: clientId, microsoftAuth }
  const mail = createMail(auth)
  const start = await mail.microsoft({ action: 'start', from: 'writer@example.test' })
  assert.equal(start.code, 'TESTCODE')
  assert.equal(Object.hasOwn(start, 'deviceCode'), false)
  assert.deepEqual(await mail.microsoft({ action: 'poll', id: start.id }), { interval: 5 })
  time += 5000
  assert.deepEqual(await mail.microsoft({ action: 'poll', id: start.id }), { interval: 5 })
  time += 5000
  const result = await mail.microsoft({ action: 'poll', id: start.id })
  assert.equal(result.settings.microsoftClientId, clientId)
  assert.doesNotMatch(JSON.stringify(result), /private-/)
  const saved = await readFile(join(directory, 'smtp.json'), 'utf8')
  assert.match(saved, /private-refresh-fixture/)
  assert.doesNotMatch(saved, /private-access-fixture/)
  if (process.platform !== 'win32') assert.equal((await stat(join(directory, 'smtp.json'))).mode & 0o777, 0o600)
  const restarted = createMail(auth)
  assert.equal((await restarted.inboxAccount()).accessToken, undefined)
  const available = await Promise.all([restarted.inboxAccount({ authenticate: true }), restarted.inboxAccount({ authenticate: true })])
  assert.ok(available.every(account => account.accessToken === 'new-access-fixture' && account.host === 'outlook.office365.com'))
  assert.equal(refreshes, 1)
  assert.match(await readFile(join(directory, 'smtp.json'), 'utf8'), /rotated-fixture/)
})

test('built-in mail posts a full Unicode message to SMTP and surfaces server rejection',
  { skip: !process.env.DAILY_BOOK_SMTP_TEST }, async t => {
    const messages = []
    let reject = false
    const server = createServer(socket => {
      socket.setEncoding('utf8')
      socket.write('220 daily-book-test ESMTP\r\n')
      let partial = ''
      let incoming = null
      let envelope = ''
      socket.on('data', chunk => {
        partial += chunk
        const lines = partial.split('\r\n')
        partial = lines.pop()
        for (const line of lines) {
          if (incoming) {
            if (line === '.') {
              messages.push({ envelope, text: incoming.join('\r\n') })
              incoming = null
              socket.write('250 queued\r\n')
            } else incoming.push(line)
          } else if (/^(EHLO|HELO)\s/i.test(line)) {
            socket.write('250 daily-book-test\r\n')
          } else if (line === 'NOOP') {
            socket.write('250 connection ready\r\n')
          } else if (/^MAIL FROM:/i.test(line)) {
            socket.write('250 sender accepted\r\n')
          } else if (/^RCPT TO:/i.test(line)) {
            envelope = line
            socket.write(reject ? '550 unknown mailbox\r\n' : '250 recipient accepted\r\n')
          } else if (line === 'DATA') {
            incoming = []
            socket.write('354 enter message\r\n')
          } else if (line === 'QUIT') {
            socket.end('221 bye\r\n')
          } else socket.write('502 unsupported command\r\n')
        }
      })
    })
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    t.after(() => new Promise(resolve => server.close(resolve)))
    const directory = await mkdtemp(join(tmpdir(), 'daily-book-mail-smtp-'))
    t.after(() => rm(directory, { recursive: true, force: true }))
    await writeFile(join(directory, 'smtp.json'), JSON.stringify({
      host: '127.0.0.1', port: server.address().port, security: 'loopback-test', from: 'sender@example.test'
    }), { mode: 0o600 })
    const mail = createMail({ directory, allowLoopback: true })
    await mail.checkSmtp()
    assert.equal(messages.length, 0)
    const api = createApi({ mail })
    const status = await api({ method: 'GET', path: '/mail/status' })
    assert.deepEqual(await status.json(), { ready: true })
    const input = {
      to: 'recipient@example.test',
      subject: '每日书测试 · 含中文、空格和 ☕'.repeat(4),
      collab: { date: '2026-12-04', notebook: '尺素', prompt: { text: '改题后的中文题引'.repeat(8), revision: 2 } },
      body: '第一段 & ☕\n\n' + '这是完整的共写手稿。'.repeat(350) + '\n正文结束。'
    }
    const sent = await api({ method: 'POST', path: '/mail/send', body: async () => input })
    assert.equal(sent.status, 200)
    const receipt = await sent.json()
    assert.equal(receipt.accepted, true)
    assert.equal(messages.length, 1)
    assert.match(messages[0].envelope, /<recipient@example\.test>/)
    assert.ok(messages[0].text.includes('Message-ID: ' + receipt.messageId))
    const [headers, content] = messages[0].text.split('\r\n\r\n')
    assert.match(headers, /^X-Daily-Book: 1\r?$/m)
    assert.match(headers, /^X-Daily-Book-Date: 2026-12-04\r?$/m)
    const prompt = /^X-Daily-Book-Prompt: (.+)$/m.exec(headers.replaceAll('\r\n ', ''))[1]
    assert.deepEqual(JSON.parse(Buffer.from(prompt, 'base64url')), input.collab.prompt)
    const decoded = Array.from(headers.matchAll(/=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=/g),
      match => Buffer.from(match[1], 'base64').toString('utf8')).join('')
    assert.equal(decoded, input.subject)
    assert.equal(Buffer.from(content, 'base64').toString('utf8'), input.body.replaceAll('\n', '\r\n'))
    reject = true
    const rejected = await api({ method: 'POST', path: '/mail/send', body: async () => input })
    assert.equal(rejected.status, 502)
    assert.equal(messages.length, 1)
  })
