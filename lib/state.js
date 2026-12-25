import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'

export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
export const string = value => typeof value === 'string'
const boolean = value => typeof value === 'boolean'
export const monthKey = value => string(value) && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(value)
export function dateKey(value) {
  return string(value) && /^\d{4}-\d{2}-\d{2}$/.test(value) && monthKey(value.slice(0, 7)) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value
}

export function emptyState() {
  return {
    entries: [], prompts: {}, monthThemes: {}, notebooks: [], savedPrompts: [],
    settings: {
      title: '日笺', penName: '墨客', theme: 'paper', fontFamily: 'song', fontSize: 'md', onboarded: false,
      navLabels: { write: '落笔', themes: '题笺', records: '岁时', partners: '同砚', settings: '案头' },
      schedule: {
        monthlyAutoDraft: true, monthlyCronDay: 1, monthlyTime: '07:30',
        dailyAutoPrompt: true, dailyTime: '08:00', desktopNotify: true,
        stylePreference: '大白话、自然接地气、贴近日常生活与真实感受，一看就能直接写'
      }
    }
  }
}

export function validSchedule(value) {
  const time = input => string(input) && /^([01]\d|2[0-3]):[0-5]\d$/.test(input)
  return record(value) && boolean(value.monthlyAutoDraft) && boolean(value.dailyAutoPrompt) &&
    (value.useRecentWriting === undefined || boolean(value.useRecentWriting)) &&
    boolean(value.desktopNotify) && Number.isInteger(value.monthlyCronDay) &&
    value.monthlyCronDay >= 1 && value.monthlyCronDay <= 31 && time(value.monthlyTime) &&
    time(value.dailyTime) && string(value.stylePreference) && value.stylePreference.length <= 4000
}

export function validNotebook(value) {
  return record(value) && string(value.id) && value.id.length > 0 && string(value.name) &&
    string(value.theme) && boolean(value.archived) && string(value.createdAt) &&
    record(value.partner) && string(value.partner.name) && string(value.partner.monogram) &&
    (value.partner.type === 'human' && string(value.partner.email) ||
      value.partner.type === 'ai' && string(value.partner.persona))
}

function validEntry(value) {
  return record(value) && string(value.id) && dateKey(value.date) &&
    (value.kind === 'personal' || value.kind === 'collab' && string(value.notebookId)) &&
    ['me', 'partner', 'ai'].includes(value.author) && string(value.title) && string(value.body) &&
    Number.isSafeInteger(value.wordCount) && value.wordCount >= 0 &&
    boolean(value.countsTowardMine) && boolean(value.isBackfill) &&
    string(value.createdAt) && string(value.updatedAt) &&
    (value.authorName === undefined || string(value.authorName)) &&
    (value.copiedFromEntryId === undefined || string(value.copiedFromEntryId))
}

function validPalette(value) {
  return record(value) && ['id', 'name', 'frame', 'paper', 'ink', 'accent'].every(key => string(value[key]))
}

function validSavedPrompt(value) {
  return record(value) && string(value.id) && string(value.text) && string(value.createdAt) &&
    ['manual', 'ai'].includes(value.source)
}

function validSettings(value) {
  return record(value) && string(value.title) && string(value.penName) &&
    boolean(value.onboarded) && ['paper', 'pine', 'eyecare', 'celadon', 'autumn', 'night', 'custom'].includes(value.theme) &&
    ['song', 'kai', 'fangsong'].includes(value.fontFamily) && ['sm', 'md', 'lg'].includes(value.fontSize) &&
    record(value.navLabels) && ['write', 'records', 'partners', 'settings'].every(key => string(value.navLabels[key])) &&
    (value.navLabels.themes === undefined || string(value.navLabels.themes)) &&
    (value.customPalette === undefined || validPalette(value.customPalette)) &&
    (value.savedPalettes === undefined || Array.isArray(value.savedPalettes) && value.savedPalettes.every(validPalette)) &&
    validSchedule(value.schedule)
}

export function validState(value) {
  const validTopic = topic => record(topic) && string(topic.text) && ['ai', 'manual', 'schedule'].includes(topic.source)
  return record(value) && Array.isArray(value.entries) && value.entries.every(validEntry) &&
    Array.isArray(value.notebooks) && value.notebooks.every(validNotebook) && validSettings(value.settings) &&
    (value.savedPrompts === undefined || Array.isArray(value.savedPrompts) && value.savedPrompts.every(validSavedPrompt)) &&
    record(value.prompts) && Object.entries(value.prompts).every(([key, topic]) =>
      validTopic(topic) && dateKey(topic.date) && string(topic.scopeKey) && key === topic.scopeKey + ':' + topic.date &&
      Array.isArray(topic.history) && topic.history.every(string) && (topic.collapsed === undefined || boolean(topic.collapsed))) &&
    record(value.monthThemes) && Object.entries(value.monthThemes).every(([key, topic]) =>
      validTopic(topic) && monthKey(topic.month) && topic.key === key && key.endsWith(':' + topic.month))
}

export function recentWritingContext(db, limit = 7) {
  if (db?.settings?.schedule?.useRecentWriting !== true) return []
  return (db.entries ?? [])
    .filter(e => e.kind === 'personal' && e.author === 'me' && typeof e.body === 'string' && e.body.trim().length > 0)
    .sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, limit)
    .map(e => ({
      date: e.date,
      excerpt: e.body
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/[#>*_`~]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 220)
    }))
    .filter(item => item.excerpt.length > 0)
}

export function validSharedPrompt(value) {
  return record(value) && string(value.text) && value.text.length <= 2048 &&
    Number.isSafeInteger(value.revision) && value.revision >= 0 && value.revision <= 1_000_000
}

export function stateTag(state) {
  return '"' + createHash('sha256').update(JSON.stringify(state)).digest('base64url') + '"'
}

export function unwrapLegacyLetter(text) {
  const normalized = text.replace(/\r\n/g, '\n')
  const match = /^[^\n]+，展信佳：\n\n【第[^\n]+】\n题签：[^\n]*(?:\n(?!\n)[^\n]+)*\n\n([\s\S]+)\n\n期待读到你的这一页，直接回复此邮件即可。\n\n—— [^\n]+$/.exec(normalized.trim())
  return match?.[1].trim() || text
}

export function createStore(directory) {
  const file = join(directory, 'state.json')
  let queue = Promise.resolve()

  async function read() {
    try {
      const state = JSON.parse(await readFile(file, 'utf8'))
      if (!validState(state)) throw new Error('日笺数据格式错误')
      state.entries = state.entries.map(entry => {
        if (!isInboxEntry(entry)) return entry
        const body = unwrapLegacyLetter(entry.body)
        return body === entry.body ? entry :
          { ...entry, body, wordCount: Array.from(body.replace(/\s/g, '')).length }
      })
      return state
    } catch (error) {
      if (error.code === 'ENOENT') return emptyState()
      throw error
    }
  }

  async function write(state) {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const temporary = join(directory, '.state-' + randomUUID())
    try {
      const handle = await open(temporary, 'wx', 0o600)
      try {
        await handle.writeFile(JSON.stringify(state) + '\n', 'utf8')
        await handle.sync()
      } finally {
        await handle.close()
      }
      await rename(temporary, file)
      if (process.platform !== 'win32') {
        const parent = await open(directory, 'r')
        try { await parent.sync() } finally { await parent.close() }
      }
    } finally {
      await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error })
    }
  }

  function update(change) {
    const operation = queue.then(async () => {
      const before = await read()
      const after = change(before)
      if (!after || after === before) return before
      await write(after)
      return after
    })
    queue = operation.catch(() => {})
    return operation
  }

  async function probe() {
    await read()
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const file = join(directory, '.health-' + randomUUID())
    const handle = await open(file, 'wx', 0o600)
    try { await handle.close() } finally { await unlink(file) }
    return true
  }

  return { read, probe, update }
}

export function mergeClientState(before, incoming) {
  const savedBooks = new Map(before.notebooks.map(book => [book.id, book]))
  const submittedBooks = new Set(incoming.notebooks.map(book => book.id))
  const additions = before.notebooks.filter(book => isInviteBook(book.id) && !submittedBooks.has(book.id))
  const notebooks = [
    ...incoming.notebooks.filter(book => !isInviteBook(book.id) || savedBooks.has(book.id))
      .map(book => isInviteBook(book.id) ? { ...book, partner: savedBooks.get(book.id).partner } : book),
    ...additions
  ]
  const scopes = new Set(['personal', ...notebooks.map(notebook => notebook.id)])
  const mergeScheduled = (saved, supplied, scopeOf) => {
    const next = Object.fromEntries(Object.entries(supplied).filter(([key, topic]) => {
      const scope = scopeOf(key, topic)
      return !isInviteBook(scope) || scopes.has(scope)
    }))
    for (const [key, topic] of Object.entries(saved)) {
      if (topic.source === 'schedule' && scopes.has(scopeOf(key, topic)) && !(key in next)) next[key] = topic
    }
    return next
  }
  return {
    ...incoming,
    invitationRecords: before.invitationRecords,
    notebooks,
    entries: [
      ...incoming.entries.filter(entry => !isInboxEntry(entry) &&
        (!isInviteBook(entry.notebookId) || scopes.has(entry.notebookId))),
      ...before.entries.filter(entry => isInboxEntry(entry) && scopes.has(entry.notebookId))
    ],
    prompts: mergeScheduled(before.prompts, incoming.prompts, (_, topic) => topic.scopeKey),
    monthThemes: mergeScheduled(before.monthThemes, {
      ...Object.fromEntries(Object.entries(before.monthThemes).filter(([key]) =>
        additions.some(book => key.startsWith(book.id + ':')))),
      ...incoming.monthThemes
    }, (key, topic) => key.slice(0, -topic.month.length - 1))
  }
}

export const isInboxEntry = entry => /^mail:[a-f0-9]{64}$/.test(entry.id)
export const isInviteBook = id => typeof id === 'string' && /^invite:[a-f0-9-]{36}$/.test(id)
