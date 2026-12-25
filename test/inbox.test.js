import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createInbox } from '../lib/inbox.js'
import { createMail } from '../lib/mail.js'
import { createStore, mergeClientState, unwrapLegacyLetter, validState } from '../lib/state.js'

test('co-writing inbox is opt-in and preserves the saved SMTP secret', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'daily-book-inbox-settings-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const mail = createMail({ directory: dir })
  const config = { from: 'writer@example.test', username: 'writer@example.test', host: 'smtp.qq.com', port: 465, security: 'tls' }
  await mail.saveSettings({ ...config, password: 'fixture-code' })
  assert.equal(await mail.inboxAccount(), null)
  assert.equal((await mail.inboxAccount({ allowDisabled: true })).host, 'imap.qq.com')
  const saved = await mail.saveSettings({ ...config, inboxEnabled: true })
  assert.equal(saved.settings.inboxEnabled, true)
  assert.equal(Object.hasOwn(saved.settings, 'password'), false)
  assert.equal((await mail.inboxAccount()).host, 'imap.qq.com')
})

test('legacy co-writing emails show only the author text and keep unwrapped letters intact', () => {
  const body = '第一页\n\n第二页\n—— 我自己的落款'
  const legacy = '墨客，展信佳：\n\n【第六日 · 十二月六日 · 星期日】\n题签：第一行\n第二行\n\n' +
    body + '\n\n期待读到你的这一页，直接回复此邮件即可。\n\n—— 测试船长'
  assert.equal(unwrapLegacyLetter(legacy), body)
  assert.equal(unwrapLegacyLetter(body), body)
  assert.equal(unwrapLegacyLetter('我写了自己的问候\n\n—— 墨客'), '我写了自己的问候\n\n—— 墨客')
})

test('manual collection works with automatic collection off, and the next poll reflects backend scheduling', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'daily-book-inbox-clock-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const account = { from: 'me@example.test', host: 'imap.example.test' }
  let automatic = false
  const inbox = createInbox({
    store: createStore(dir),
    mail: { inboxAccount: async ({ allowDisabled } = {}) => automatic || allowDisabled ? account : null },
    clientFactory: async () => Object.assign(new EventEmitter(), {
      connect: async () => {}, close() {},
      search: async () => [],
      getMailboxLock: async () => ({ release() {} })
    })
  })
  t.after(() => inbox.close())
  assert.equal((await inbox.sync()).enabled, false)
  assert.equal((await inbox.sync({ manual: true })).enabled, true)
  assert.deepEqual((await inbox.contents()).status, { enabled: false, checking: false, nextSyncAt: null })
  automatic = true
  inbox.start()
  await inbox.sync()
  const { status } = await inbox.contents()
  assert.equal(status.enabled, true)
  assert.equal(status.checking, false)
  assert.ok(status.nextSyncAt > Date.now() + 58_000)
})

test('matching letters are fetched read-only, deduplicated and retained across stale draft saves', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'daily-book-inbox-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = createStore(dir)
  const account = { from: 'me@example.test', host: 'imap.example.test' }
  const date = '2026-12-04'
  const book = { id: 'book', name: '尺素', theme: '', createdAt: date, archived: false,
    partner: { type: 'human', email: 'peer@example.test', name: '同砚', monogram: '同' } }
  const stale = await store.update(state => ({ ...state, notebooks: [book] }))
  const prompt = { text: '今日共写题引', revision: 3 }
  const headers = Buffer.from([
    'X-Daily-Book-Prompt: ' + Buffer.from(JSON.stringify(prompt)).toString('base64url').match(/.{1,20}/g).join('\r\n '),
    'X-Daily-Book: 1', 'X-Daily-Book-Date: ' + date,
    'X-Daily-Book-Notebook: ' + Buffer.from(book.name).toString('base64url'),
    'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', ''
  ].join('\r\n'))
  const source = Buffer.concat([headers, Buffer.from('\r\n' + Buffer.from('共写正文\r\n第二行').toString('base64'))])
  const requested = []
  const client = Object.assign(new EventEmitter(), {
    connect: async () => {},
    close: () => {},
    getMailboxLock: async (mailbox, options) => {
      assert.deepEqual([mailbox, options], ['INBOX', { readOnly: true }])
      return { release() {} }
    },
    search: async query => {
      assert.deepEqual(Object.keys(query), ['since'])
      return [1, 2]
    },
    fetchAll: async uids => uids.map(uid => ({ uid, headers, size: source.length, envelope: {
      from: [{ address: uid === 1 ? book.partner.email : 'other@example.test' }],
      to: [{ address: account.from }], messageId: '<letter@example.test>', subject: '题签'
    } })),
    fetchOne: async uid => {
      requested.push(uid)
      return { source }
    }
  })
  const inbox = createInbox({ store, mail: { inboxAccount: async () => account }, clientFactory: async () => client })
  assert.deepEqual(await inbox.sync(), { enabled: true, imported: 1, invitations: 0, confirmations: 0 })
  assert.deepEqual(await inbox.sync(), { enabled: true, imported: 0, invitations: 0, confirmations: 0 })
  assert.deepEqual(requested, [1])
  const [entry] = await inbox.entries()
  assert.deepEqual(entry.sharedPrompt, prompt)
  assert.equal(entry.date, date)
  assert.equal(entry.notebookId, book.id)
  assert.equal(entry.body, '共写正文\n第二行')
  assert.equal(entry.countsTowardMine, false)
  const saved = await store.update(before => mergeClientState(before, stale))
  assert.ok(validState(saved))
  assert.deepEqual(saved.entries, [entry])
})

test('the bundled IMAP client can import an existing invite by date when custom header search is unavailable',
  { skip: !process.env.DAILY_BOOK_SMTP_TEST }, async t => {
    const { ImapFlow } = await import('imapflow')
    const directory = await mkdtemp(join(tmpdir(), 'daily-book-imap-wire-'))
    t.after(() => rm(directory, { recursive: true, force: true }))
    const invitation = { kind: 'invite', id: '18511b61-18cf-470d-a9cd-e52fc407ec64',
      title: '通信集', theme: '黄昏', penName: '夜航船', monogram: '夜' }
    const headers = 'X-Daily-Book: 1\r\nX-Daily-Book-Invitation: ' +
      Buffer.from(JSON.stringify(invitation)).toString('base64url') + '\r\n\r\n'
    const commands = []
    const server = createServer(socket => {
      let partial = ''
      socket.setEncoding('utf8')
      socket.write('* PREAUTH Loopback IMAP ready\r\n')
      socket.on('data', chunk => {
        const lines = (partial + chunk).split('\r\n')
        partial = lines.pop()
        for (const line of lines) {
          const [tag] = line.split(' ')
          const command = line.slice(tag.length + 1)
          commands.push(command)
          let untagged = ''
          let status = 'OK'
          if (/^CAPABILITY$/i.test(command)) untagged = '* CAPABILITY IMAP4rev1 ID\r\n'
          else if (/^ID /i.test(command)) untagged = '* ID ("name" "fixture" "version" "1")\r\n'
          else if (/^LIST /i.test(command)) untagged = '* LIST (\\HasNoChildren) "/" "INBOX"\r\n'
          else if (/^EXAMINE /i.test(command)) {
            untagged = '* 1 EXISTS\r\n* OK [UIDVALIDITY 42] Stable\r\n* OK [UIDNEXT 8] Next\r\n'
            status = 'OK [READ-ONLY]'
          } else if (/^UID SEARCH SINCE /i.test(command) && !/HEADER/i.test(command)) {
            untagged = '* SEARCH 7\r\n'
          } else if (/^UID FETCH 7 /i.test(command)) {
            const from = '((NIL NIL "writer" "example.test"))'
            const to = '((NIL NIL "reader" "example.test"))'
            const envelope = `(NIL "Daily Book" ${from} ${from} ${from} ${to} NIL NIL NIL "<invite@example.test>")`
            untagged = `* 1 FETCH (UID 7 RFC822.SIZE 512 ENVELOPE ${envelope} BODY[HEADER.FIELDS (X-DAILY-BOOK X-DAILY-BOOK-INVITATION)] {${Buffer.byteLength(headers)}}\r\n${headers})\r\n`
          } else status = 'BAD Unsupported command'
          socket.write(untagged + tag + ' ' + status + ' completed\r\n')
        }
      })
    })
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    t.after(() => new Promise(resolve => server.close(resolve)))
    const store = createStore(directory)
    const inbox = createInbox({ store, mail: { inboxAccount: async () => ({ from: 'reader@example.test', host: 'imap.example.test' }) },
      clientFactory: () => new ImapFlow({ host: '127.0.0.1', port: server.address().port, doSTARTTLS: false,
        logger: false, disableAutoIdle: true, socketTimeout: 3000 }) })
    const result = await inbox.sync()
    assert.equal(result.invitations, 1)
    assert.equal((await inbox.sync()).invitations, 0)
    assert.equal((await store.read()).invitationRecords[0].id, invitation.id)
    assert.ok(commands.some(command => /^EXAMINE /i.test(command)))
    assert.equal(commands.filter(command => /^UID FETCH /i.test(command)).length, 1)
  })
