import { createHash } from 'node:crypto'
import { dateKey, HttpError, isInboxEntry, isInviteBook, validSharedPrompt, unwrapLegacyLetter } from './state.js'
import { parseInvitation, receiveInvitation } from './invitations.js'

const maxMessageSize = 400 * 1024
const headerBatch = 50
const syncInterval = 60_000
const headersToRead = ['X-Daily-Book', 'X-Daily-Book-Date', 'X-Daily-Book-Notebook',
  'X-Daily-Book-Prompt', 'X-Daily-Book-Invitation', 'X-Daily-Book-Book', 'Content-Type', 'Content-Transfer-Encoding']

function header(buffer, name) {
  if (!buffer) return
  const lines = buffer.toString('ascii').split(/\r?\n(?![ \t])/)
  const prefix = name.toLowerCase() + ':'
  return lines.find(line => line.toLowerCase().startsWith(prefix))?.slice(prefix.length).trim()
}

function readPrompt(headers) {
  const encoded = header(headers, 'X-Daily-Book-Prompt')?.replace(/\s/g, '')
  if (!encoded || encoded.length > 18000 || !/^[a-zA-Z0-9_-]+$/.test(encoded)) return
  try {
    const value = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
    if (validSharedPrompt(value)) return { text: value.text, revision: value.revision }
  } catch { /* A malformed optional header must not discard the letter. */ }
}

function senderFor(account, mail) {
  const { envelope } = mail
  if (!envelope?.messageId || envelope.from?.length !== 1 ||
      !envelope.to?.some(item => item.address?.toLowerCase() === account.from.toLowerCase())) return null
  const sender = envelope.from[0].address?.toLowerCase()
  return sender && sender !== account.from.toLowerCase() ? sender : null
}

function matchLetter(state, account, mail) {
  const sender = senderFor(account, mail)
  const { envelope, headers } = mail
  if (!sender || header(headers, 'X-Daily-Book') !== '1' ||
      !/^text\/plain;\s*charset="?UTF-8"?$/i.test(header(headers, 'Content-Type') ?? '') ||
      header(headers, 'Content-Transfer-Encoding')?.toLowerCase() !== 'base64') return null
  const date = header(headers, 'X-Daily-Book-Date')
  if (!dateKey(date)) return null
  const peers = state.notebooks.filter(book => !book.archived && book.partner.type === 'human' &&
    book.partner.email.trim().toLowerCase() === sender)
  const name = Buffer.from(header(headers, 'X-Daily-Book-Notebook') ?? '', 'base64url').toString('utf8')
  const named = peers.filter(book => book.name === name)
  const bookId = header(headers, 'X-Daily-Book-Book')
  const book = bookId ? peers.find(item => item.id === bookId) :
    peers.length === 1 ? peers[0] : named.length === 1 ? named[0] : null
  if (!book) return null
  const id = 'mail:' + createHash('sha256').update(JSON.stringify([sender, envelope.messageId])).digest('hex')
  return { id, date, book }
}

async function connect(account) {
  const { ImapFlow } = await import('imapflow')
  return new ImapFlow({
    host: account.host, port: account.port ?? 993, secure: account.security !== 'starttls', servername: account.host,
    doSTARTTLS: account.security === 'starttls' ? true : undefined,
    auth: account.accessToken ? { user: account.username, accessToken: account.accessToken } :
      { user: account.username, pass: account.password, loginMethod: account.host === 'imap.qq.com' ? 'LOGIN' : undefined },
    clientInfo: { name: 'Daily Book', version: '0.1.0', vendor: 'Daily Book' },
    tls: { minVersion: 'TLSv1.2' }, logger: false, disableAutoIdle: true,
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 25_000
  })
}

function inboxError(error) {
  if (error instanceof HttpError) return error
  if (/unsafe login/i.test(error.responseText ?? error.message ?? '')) {
    return new HttpError(502, '邮箱拒绝打开收件箱。请确认已开启 IMAP/SMTP，并使用该服务的授权码')
  }
  return new HttpError(502, error.authenticationFailed
    ? '收信登录失败，请确认邮箱已开启 IMAP，且授权码可用于收信'
    : '无法连接收信服务器，请检查 IMAP 地址、端口和加密方式')
}

function plainBody(mail, fallbackHeaders) {
  const source = mail?.source?.toString('utf8')
  if (!source) return ''
  const boundary = /\r?\n\r?\n/.exec(source)
  if (!boundary) return ''
  const head = fallbackHeaders ?? Buffer.from(source.slice(0, boundary.index))
  const body = source.slice(boundary.index + boundary[0].length)
  if (!/^text\/plain(?:\s*;|\s*$)/i.test(header(head, 'Content-Type') ?? '')) return ''
  const encoding = header(head, 'Content-Transfer-Encoding')?.toLowerCase()
  if (encoding === 'base64') return Buffer.from(body, 'base64').toString('utf8')
  if (encoding === 'quoted-printable') {
    return Buffer.from(body.replace(/=\r?\n/g, '').replace(/=([0-9a-f]{2})/gi,
      (_, hex) => String.fromCharCode(Number.parseInt(hex, 16))), 'latin1').toString('utf8')
  }
  return body
}

const invitationSubject = /^(?:每日书\s*·\s*)?(?:共写邀请|已接受共写邀请)$/
const bodyInvitation = text => {
  const marker = /^Daily-Book-Invite\/1:\s*([A-Za-z0-9_-]+)[ \t]*$/m.exec(text)
  return parseInvitation(marker?.[1])
}

export function createInbox({ store, mail, clientFactory = connect, currentMonth = () => new Date().toISOString().slice(0, 7) }) {
  let pending
  let pendingManual = false
  let cache
  let running = false
  let timer
  let nextSyncAt = null

  async function entries() {
    return (await store.read()).entries.filter(isInboxEntry)
  }

  async function contents(date) {
    const [state, account] = await Promise.all([
      store.read(), mail.inboxAccount().catch(() => null)
    ])
    const notebooks = state.notebooks.filter(book => isInviteBook(book.id))
    const monthThemes = Object.fromEntries(Object.entries(state.monthThemes).filter(([key, topic]) =>
      isInviteBook(key.slice(0, -topic.month.length - 1))))
    const prompt = state.prompts['personal:' + date]
    const theme = state.monthThemes['personal:' + date?.slice(0, 7)]
    return { entries: state.entries.filter(isInboxEntry), notebooks, monthThemes,
      scheduledPrompt: prompt?.source === 'schedule' ? prompt : undefined,
      scheduledTheme: theme?.source === 'schedule' ? theme : undefined,
      status: { enabled: Boolean(account), checking: Boolean(account && pending), nextSyncAt: account ? nextSyncAt : null } }
  }

  async function poll(manual) {
    const account = await mail.inboxAccount({ authenticate: true, allowDisabled: manual })
    if (!account) return { enabled: false, imported: 0, invitations: 0, confirmations: 0 }
    const snapshot = await store.read()
    const seen = new Set(snapshot.entries.map(entry => entry.id))
    const letters = []
    const invitations = []
    let client
    try {
      client = await clientFactory(account)
      client.on('error', () => {})
      await client.connect()
      const lock = await client.getMailboxLock('INBOX', { readOnly: true })
      try {
        const since = new Date(Date.now() - 30 * 86_400_000)
        // A provider may reject or fail to index custom X-headers. Search by date,
        // then identify Daily Book messages locally using just their selected headers.
        const uids = await client.search({ since }, { uid: true })
        if (!Array.isArray(uids)) throw new HttpError(502, '收件箱已连接，但邮箱服务未能完成日期搜索')
        const uidValidity = client.mailbox?.uidValidity
        const identity = JSON.stringify([account.host, account.port, account.security, account.username, account.from, String(uidValidity)])
        if (cache?.identity !== identity || uidValidity == null) cache = { identity, previews: new Map() }
        const previews = cache.previews
        const remaining = new Set(uids)
        for (const uid of previews.keys()) if (!remaining.has(uid)) previews.delete(uid)
        const unseen = uids.filter(uid => !previews.has(uid)).reverse()
        for (let offset = 0; offset < unseen.length; offset += headerBatch) {
          const batch = unseen.slice(offset, offset + headerBatch)
          const messages = await client.fetchAll(batch, { envelope: true, headers: headersToRead, size: true }, { uid: true })
          for (const preview of messages) {
            const sender = senderFor(account, preview)
            const interesting = sender && preview.size <= maxMessageSize &&
              (header(preview.headers, 'X-Daily-Book') === '1' || invitationSubject.test(preview.envelope.subject ?? ''))
            previews.set(preview.uid, interesting ? preview : null)
          }
        }
        for (const uid of [...uids].reverse()) {
          const preview = previews.get(uid)
          if (!preview) continue
          const sender = senderFor(account, preview)
          if (!sender) continue
          let data = preview.invitation ?? parseInvitation(header(preview.headers, 'X-Daily-Book-Invitation'))
          if (!data && !preview.checkedBody && invitationSubject.test(preview.envelope.subject ?? '')) {
            const original = await client.fetchOne(uid, { source: { start: 0, maxLength: maxMessageSize } }, { uid: true })
            data = bodyInvitation(plainBody(original))
            // Keep only the parsed invitation, not the downloaded body.
            if (data) preview.invitation = data
            preview.checkedBody = Boolean(original?.source)
          }
          if (data) {
            invitations.push({ sender, data })
            continue
          }
          const match = matchLetter(snapshot, account, preview)
          if (!match || seen.has(match.id)) continue
          const mail = await client.fetchOne(uid, { source: { start: 0, maxLength: maxMessageSize } }, { uid: true })
          const text = unwrapLegacyLetter(plainBody(mail, preview.headers).replace(/\r\n/g, '\n').trim())
          if (!text) continue
          seen.add(match.id)
          letters.push({ preview, text })
          if (letters.length === 50) break
        }
      } finally { lock.release() }
    } catch (error) {
      throw inboxError(error)
    } finally { client?.close() }

    let imported = 0
    let received = 0
    let confirmed = 0
    if (letters.length || invitations.length) {
      const current = await mail.inboxAccount({ allowDisabled: manual })
      if (!current || ['host', 'from', 'port', 'security', 'username'].some(key => current[key] !== account[key])) {
        return { enabled: !!current, imported, invitations: received, confirmations: confirmed }
      }
      await store.update(before => {
        for (const { sender, data } of invitations.reverse()) {
          const next = receiveInvitation(before, current, sender, data, currentMonth())
          if (next !== before) {
            if (data.kind === 'invite') received++
            else confirmed++
          }
          before = next
        }
        const existing = new Set(before.entries.map(entry => entry.id))
        const additions = []
        for (const { preview, text } of letters) {
          const match = matchLetter(before, current, preview)
          if (!match || existing.has(match.id)) continue
          existing.add(match.id)
          const stamp = new Date().toISOString()
          const sharedPrompt = readPrompt(preview.headers)
          additions.push({
            ...(sharedPrompt ? { sharedPrompt } : {}),
            id: match.id, kind: 'collab', notebookId: match.book.id, date: match.date,
            author: 'partner', authorName: match.book.partner.name, title: preview.envelope.subject || '',
            body: text, wordCount: Array.from(text.replace(/\s/g, '')).length, countsTowardMine: false,
            isBackfill: false, createdAt: stamp, updatedAt: stamp
          })
        }
        imported = additions.length
        return imported ? { ...before, entries: [...before.entries, ...additions.reverse()] } : before
      })
    }
    return { enabled: true, imported, invitations: received, confirmations: confirmed }
  }

  function sync({ manual = false } = {}) {
    if (pending) {
      return manual && !pendingManual ? pending.then(result => result.enabled ? result : sync({ manual: true })) : pending
    }
    clearTimeout(timer)
    nextSyncAt = null
    pendingManual = manual
    pending = poll(manual).finally(() => {
      pending = undefined
      if (!running) return
      nextSyncAt = Date.now() + syncInterval
      timer = setTimeout(() => { void sync().catch(() => {}) }, syncInterval)
      timer.unref()
    })
    return pending
  }

  function start() {
    running = true
    void sync().catch(() => {})
  }

  function close() {
    running = false
    clearTimeout(timer)
    nextSyncAt = null
    return pending?.catch(() => {})
  }

  async function checkImap() {
    const account = await mail.inboxAccount({ authenticate: true })
    if (!account) throw new HttpError(400, '请先开启并保存自动收录')
    let client
    try {
      client = await clientFactory(account)
      client.on('error', () => {})
      await client.connect()
      const lock = await client.getMailboxLock('INBOX', { readOnly: true })
      lock.release()
    } catch (error) { throw inboxError(error) }
    finally { client?.close() }
  }

  return { entries, contents, sync, checkImap, start, close }
}
