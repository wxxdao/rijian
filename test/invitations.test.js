import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createInbox } from '../lib/inbox.js'
import { createInvitations, receiveInvitation } from '../lib/invitations.js'
import { createStore, mergeClientState } from '../lib/state.js'

test('the recipient chooses a pen name and only the matching confirmation establishes the same book on both hosts', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'daily-book-invitation-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const deliveries = new Map()
  let nextUid = 0
  const currentMonth = () => '2026-12'

  function together(from) {
    const messages = []
    deliveries.set(from, messages)
    const store = createStore(join(directory, from))
    const mail = {
      inboxAccount: async () => ({ from, host: 'imap.example.test' }),
      async send(input, { invitation, expectedFrom }) {
        assert.equal(expectedFrom, from)
        const encoded = Buffer.from(JSON.stringify(invitation)).toString('base64url').match(/.{1,64}/g).join('\r\n ')
        const uid = ++nextUid
        const stripHeaders = from === 'reader@example.test'
        const source = Buffer.from('Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n' +
          Buffer.from(input.body + '\n\nDaily-Book-Invite/1: ' + encoded.replace(/\s/g, '')).toString('base64'))
        deliveries.get(input.to).push({ uid, size: source.length, source,
          ...(stripHeaders ? {} : {
          headers: Buffer.from('X-Daily-Book: 1\r\nX-Daily-Book-Invitation: ' + encoded + '\r\n'),
          }),
          envelope: { from: [{ address: from }], to: [{ address: input.to }],
            messageId: `<${uid}@example.test>`, subject: input.subject }
        })
      }
    }
    const clientFactory = async () => Object.assign(new EventEmitter(), {
      connect: async () => {}, close() {},
      getMailboxLock: async (_, options) => {
        assert.equal(options.readOnly, true)
        return { release() {} }
      },
      search: async filter => {
        assert.equal(Object.hasOwn(filter, 'header'), false)
        return messages.map(message => message.uid)
      },
      fetchAll: async uids => messages.filter(message => uids.includes(message.uid)),
      fetchOne: async uid => messages.find(message => message.uid === uid)
    })
    return { store, inbox: createInbox({ store, mail, clientFactory, currentMonth }),
      invitations: createInvitations({ store, mail, currentMonth }) }
  }

  const a = together('writer@example.test')
  const b = together('reader@example.test')
  await a.store.update(state => ({ ...state, settings: { ...state.settings, penName: '夜航船' } }))
  const beforeA = await a.store.read()
  const send = { action: 'send', email: 'reader@example.test', theme: '日常微光', title: '冬日通信集' }
  await a.invitations.submit(send)
  await a.invitations.submit(send)
  assert.deepEqual((await a.store.read()).notebooks, [])
  assert.equal(deliveries.get(send.email).length, 1)
  assert.equal((await a.invitations.list())[0].status, 'sent')
  assert.equal((await b.inbox.sync()).invitations, 1)
  const [incoming] = await b.invitations.list()
  assert.equal(incoming.penName, '夜航船')
  assert.equal(incoming.theme, send.theme)
  assert.deepEqual((await b.store.read()).notebooks, [])
  await a.invitations.submit({ action: 'resend', id: incoming.id })
  assert.equal(deliveries.get(send.email).length, 2)
  assert.equal((await b.inbox.sync()).invitations, 0)

  const accept = { action: 'accept', id: incoming.id, penName: '林溪', monogram: '溪' }
  await b.invitations.submit(accept)
  await b.invitations.submit(accept)
  const [reply] = deliveries.get('writer@example.test')
  deliveries.get('writer@example.test')[0] = { ...reply,
    envelope: { ...reply.envelope, from: [{ address: 'stranger@example.test' }] } }
  assert.equal((await a.inbox.sync()).confirmations, 0)
  assert.deepEqual((await a.store.read()).notebooks, [])
  deliveries.get('writer@example.test')[0] = reply
  assert.equal((await a.inbox.sync()).confirmations, 1)
  await a.inbox.sync()

  const [bookA] = (await a.inbox.contents()).notebooks
  const [bookB] = (await b.inbox.contents()).notebooks
  assert.equal(bookA.id, bookB.id)
  assert.deepEqual(bookA.partner, { type: 'human', name: '林溪', monogram: '溪', email: send.email })
  assert.equal(bookB.partner.name, '夜航船')
  assert.equal((await a.inbox.contents()).monthThemes[bookA.id + ':2026-12'].text, send.theme)
  assert.deepEqual(await a.invitations.list(), [])
  assert.deepEqual(await b.invitations.list(), [])
  const afterStaleSave = await a.store.update(state => mergeClientState(state, beforeA))
  assert.deepEqual(afterStaleSave.notebooks, [bookA])
  await a.invitations.remove({ id: bookA.id })
  await a.store.update(state => mergeClientState(state, afterStaleSave))
  await a.inbox.sync()
  assert.deepEqual((await a.inbox.contents()).notebooks, [])
})

test('discard is scoped to pending outgoing mail and invalidates late replies', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'rijian-discard-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = createStore(dir)
  const account = { from: 'me@example.com' }
  const mail = { inboxAccount: async () => account, send: async () => {} }
  const service = createInvitations({ store, mail })
  const send = { action: 'send', email: 'friend@example.com', theme: '冬' }
  await service.submit(send)
  const [{ id }] = await service.list()
  const discard = { action: 'discard', id }
  account.from = 'other@example.com'
  await assert.rejects(service.submit(discard))
  account.from = 'me@example.com'
  await service.submit(discard)
  assert.deepEqual(await service.list(), [])
  await assert.rejects(service.submit({ action: 'resend', id }))
  await service.submit(send)
  const [fresh] = await service.list()
  assert.notEqual(fresh.id, id)
  const accept = key => state => receiveInvitation(state, account, send.email,
    { kind: 'accept', id: key, penName: '雪', monogram: '雪' }, '2026-12')
  const state = await store.read()
  assert.equal(accept(id)(state), state)
  await store.update(accept(fresh.id))
  await assert.rejects(service.submit({ ...discard, id: fresh.id }))
  assert.ok((await store.read()).notebooks.some(book => book.id === 'invite:' + fresh.id))
})
