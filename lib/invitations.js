import { randomUUID } from 'node:crypto'
import { address } from './mail.js'
import { HttpError, isInviteBook, record } from './state.js'

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const text = (value, max) => typeof value === 'string' && value.trim().length > 0 &&
  value.length <= max && !/[\x00-\x1f\x7f]/.test(value)
const firstCharacter = name => Array.from(name)[0]
const all = state => state.invitationRecords ?? []
const updateRecord = (state, next) => ({ ...state,
  invitationRecords: [...all(state).filter(item => item.id !== next.id), next]
})

export function parseInvitation(value) {
  if (typeof value !== 'string' || value.length > 4096) return null
  try {
    const data = JSON.parse(Buffer.from(value.replace(/\s/g, ''), 'base64url').toString('utf8'))
    if (!record(data) || !uuid.test(data.id) || !text(data.penName, 48) || !text(data.monogram, 8)) return null
    if (data.kind === 'accept') return { kind: data.kind, id: data.id, penName: data.penName, monogram: data.monogram }
    if (data.kind === 'invite' && text(data.theme, 120) && text(data.title, 120)) {
      return { kind: data.kind, id: data.id, penName: data.penName, monogram: data.monogram,
        theme: data.theme, title: data.title }
    }
  } catch { return null }
  return null
}

function establish(state, invite, partner, month) {
  const id = 'invite:' + invite.id
  const now = new Date().toISOString()
  const book = { id, name: invite.title, theme: invite.theme, archived: false, createdAt: now,
    partner: { type: 'human', email: invite.email, name: partner.penName, monogram: partner.monogram } }
  const key = id + ':' + month
  const next = updateRecord(state, { ...invite, status: 'accepted' })
  return { ...next,
    notebooks: [...state.notebooks, book],
    monthThemes: { ...state.monthThemes, [key]: { key, month, text: invite.theme, source: 'manual' } }
  }
}

export function receiveInvitation(state, account, sender, data, month) {
  const own = account.from.toLowerCase()
  const existing = all(state).find(item => item.id === data.id)
  if (data.kind === 'invite') {
    if (existing) return state
    return updateRecord(state, { id: data.id, direction: 'incoming', status: 'pending',
      own, email: sender, theme: data.theme, title: data.title, penName: data.penName, monogram: data.monogram })
  }
  if (existing?.direction !== 'outgoing' || existing.status === 'accepted' ||
      existing.email !== sender || existing.own !== own) return state
  return establish(state, existing, data, month)
}

export function createInvitations({ store, mail, currentMonth }) {
  let writes = Promise.resolve()

  async function list() {
    const [state, account] = await Promise.all([store.read(), mail.inboxAccount({ allowDisabled: true })])
    return all(state).filter(item => item.own === account?.from.toLowerCase() && item.status !== 'accepted')
      .map(({ id, direction, status, email, theme, title, penName }) => ({ id, direction, status, email, theme, title, penName }))
  }

  async function send(input) {
    const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : ''
    const theme = typeof input.theme === 'string' ? input.theme.trim() : ''
    const title = typeof input.title === 'string' && input.title.trim() || theme
    if (!address(email) || !text(theme, 120) || !text(title, 120)) {
      throw new HttpError(400, '请填写对方的邮箱和共写主题，名称与主题最多 120 字')
    }
    const account = await mail.inboxAccount({ allowDisabled: true })
    if (!account) throw new HttpError(400, '请先到「案头 → 共写邮箱」配置收信，才能收到对方的确认')
    const own = account.from.toLowerCase()
    if (email === own) throw new HttpError(400, '请填写同砚的邮箱地址')

    let invitation
    await store.update(state => {
      invitation = all(state).find(item => item.direction === 'outgoing' && item.own === own &&
        item.email === email && item.theme === theme && item.title === title && item.status !== 'accepted')
      if (invitation) return state
      const penName = String(state.settings.penName).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 48).trim() || '墨客'
      invitation = { id: randomUUID(), direction: 'outgoing', status: 'unsent', own, email, title, theme,
        penName, monogram: firstCharacter(penName) }
      return updateRecord(state, invitation)
    })
    if (invitation.status === 'sent') return
    await deliver(invitation)
  }

  async function deliver(invitation) {
    const { id, penName, monogram } = invitation
    const { own, email, theme, title } = invitation
    await mail.send({ to: email, subject: '每日书 · 共写邀请',
      body: `${penName} 邀请你共写《${title}》。\n\n共写主题：${theme}\n\n请在 DSH 的「日笺 → 同砚」收取邀请，填写自己的笔名后确认。`
    }, { expectedFrom: own, invitation: { kind: 'invite', id, theme, title, penName, monogram } })
    await store.update(state => {
      const current = all(state).find(item => item.id === id)
      return current?.status === 'unsent' ? updateRecord(state, { ...current, status: 'sent' }) : state
    })
  }

  async function discard(id) {
    const account = await mail.inboxAccount({ allowDisabled: true })
    if (!account) throw new HttpError(400, '请先配置共写邮箱')
    await store.update(state => {
      const item = all(state).find(invite => invite.id === id && invite.direction === 'outgoing' &&
        invite.own === account.from.toLowerCase() && ['sent', 'unsent'].includes(invite.status))
      if (!item) throw new HttpError(404, '邀请已处理，请刷新列表')
      return { ...state, invitationRecords: all(state).filter(invite => invite !== item) }
    })
  }

  async function resend(id) {
    const account = await mail.inboxAccount({ allowDisabled: true })
    const state = await store.read()
    const item = all(state).find(invite => invite.id === id && invite.direction === 'outgoing' &&
      invite.own === account?.from.toLowerCase() && invite.status !== 'accepted')
    if (!item) throw new HttpError(404, '这封邀请已不可重新发送')
    await deliver(item)
  }

  async function accept(input) {
    const id = input.id
    const penName = typeof input.penName === 'string' ? input.penName.trim() : ''
    const monogram = (typeof input.monogram === 'string' ? input.monogram.trim() : '') || firstCharacter(penName)
    if (!uuid.test(id) || !text(penName, 48) || !text(monogram, 8) || Array.from(monogram).length !== 1) {
      throw new HttpError(400, '请填写笔名，印章使用一个字')
    }
    const account = await mail.inboxAccount({ allowDisabled: true })
    if (!account) throw new HttpError(400, '请先到「案头 → 共写邮箱」配置收信')
    const own = account.from.toLowerCase()
    const state = await store.read()
    const invitation = all(state).find(item => item.id === id && item.direction === 'incoming' && item.own === own)
    if (!invitation) throw new HttpError(404, '这封邀请已不可用')
    if (invitation.status === 'accepted') return
    await mail.send({ to: invitation.email, subject: '每日书 · 已接受共写邀请',
      body: `${penName} 接受了你的邀请。请在 DSH 的「日笺 → 同砚」打开《${invitation.title}》。`
    }, { expectedFrom: own, invitation: { kind: 'accept', id, penName, monogram } })
    await store.update(before => establish(before, invitation, invitation, currentMonth()))
  }

  function submit(input) {
    const operation = writes.then(async () => {
      if (!record(input)) throw new HttpError(400, '邀请参数无效')
      switch (input.action) {
        case 'send': return send(input)
        case 'discard': return discard(input.id)
        case 'resend': return resend(input.id)
        case 'accept': return accept(input)
        default: throw new HttpError(400, '邀请操作无效')
      }
    })
    writes = operation.catch(() => {})
    return operation
  }

  async function remove(input) {
    const id = input?.id
    if (typeof id !== 'string' || !isInviteBook(id)) throw new HttpError(400, '共写本编号无效')
    await store.update(state => ({ ...state,
      notebooks: state.notebooks.filter(book => book.id !== id),
      entries: state.entries.filter(entry => entry.notebookId !== id),
      prompts: Object.fromEntries(Object.entries(state.prompts).filter(([, prompt]) => prompt.scopeKey !== id)),
      monthThemes: Object.fromEntries(Object.entries(state.monthThemes).filter(([key]) => !key.startsWith(id + ':')))
    }))
  }

  return { list, submit, remove }
}
