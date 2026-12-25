import { reconcilePrompts, revisionOf } from './sharedPrompt'
import { useSyncExternalStore } from 'react'
import { CLASSICAL_NAV_DEFAULTS, createSeedDB, DEFAULT_CUSTOM_PALETTE } from './seed'
import type {
  AuthorRole,
  CustomPalette,
  DB,
  DailyPrompt,
  Entry,
  MonthTheme,
  NavLabels,
  Notebook,
  SavedPromptItem,
  SaveStatus,
  ScheduleConfig,
  Settings,
} from './types'
import { countWords, today, uid } from './util'
import { dshAdapter, SaveConflict, type DshPluginAdapter, type HealthReport, type InboxSchedule } from '../services/dshAdapter'

export interface StoreState {
  readonly db: DB
  readonly ready: boolean
  readonly saveStatus: SaveStatus
  readonly health: HealthReport
  readonly loadError?: string
  readonly saveError?: string
  readonly conflict?: boolean
  readonly inboxSchedule?: InboxSchedule
}

class AppStore {
  private state: StoreState = {
    db: createSeedDB(),
    ready: false,
    saveStatus: 'saved',
    health: {
      ok: true,
      aiReady: true,
      storageReady: true,
      scheduleSynced: true,
      mode: 'local-mock',
    },
  }

  private listeners = new Set<() => void>()
  private saveTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly adapter: DshPluginAdapter) {
    void this.init().catch(error => {
      this.state = { ...this.state, loadError: error instanceof Error ? error.message : '无法读取书稿' }
      this.emit()
    })
  }

  private async init(): Promise<void> {
    const seed = createSeedDB()
    const loaded = await this.adapter.loadDB()
    const merged: DB = {
      ...seed,
      ...loaded,
      savedPrompts: loaded.savedPrompts ?? [],
      settings: {
        ...seed.settings,
        ...loaded.settings,
        navLabels: {
          ...CLASSICAL_NAV_DEFAULTS,
          ...(loaded.settings?.navLabels ?? {}),
        },
        customPalette: loaded.settings?.customPalette ?? DEFAULT_CUSTOM_PALETTE,
        savedPalettes: loaded.settings?.savedPalettes ?? [],
        schedule: {
          ...seed.settings.schedule,
          ...(loaded.settings?.schedule ?? {}),
        },
      },
    }
    this.state = {
      ...this.state,
      db: merged,
      health: { ...this.state.health, aiReady: false, mode: window.__DSH_PLUGIN_BASE__ ? 'dsh-host' : 'local-mock' },
      ready: true,
    }
    const prompts = reconcilePrompts(merged.prompts, merged.notebooks, merged.entries, today())
    if (prompts !== merged.prompts) this.patchDB({ prompts })
    else this.emit()
    void this.refreshHealth().catch(() => {})
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  getState = (): StoreState => this.state

  private emit(): void {
    this.listeners.forEach((fn) => fn())
  }

  private revision = 0
  private saving?: Promise<boolean>

  private patchDB(patch: Partial<DB>): void {
    this.revision++
    this.state = {
      ...this.state,
      db: { ...this.state.db, ...patch },
      saveStatus: this.state.conflict ? 'error' : 'saving',
    }
    this.emit()
    clearTimeout(this.saveTimer)
    if (!this.state.conflict) this.saveTimer = setTimeout(() => void this.flush(), 380)
  }

  private async drain(): Promise<boolean> {
    try {
      while (true) {
        clearTimeout(this.saveTimer)
        const revision = this.revision
        await this.adapter.saveDB(this.state.db)
        if (revision !== this.revision) continue
        this.state = { ...this.state, saveStatus: 'saved', saveError: undefined }
        return true
      }
    } catch (error) {
      this.state = { ...this.state, saveStatus: 'error', conflict: error instanceof SaveConflict,
        saveError: error instanceof Error ? error.message : '暂时无法保存书稿。' }
      return false
    } finally {
      this.saving = undefined
      this.emit()
    }
  }

  flush = (): Promise<boolean> => {
    if (this.saving) return this.saving
    if (this.state.conflict) return Promise.resolve(false)
    if (!this.state.ready || this.state.saveStatus === 'saved') return Promise.resolve(true)
    this.state = { ...this.state, saveStatus: 'saving', saveError: undefined }
    this.saving = this.drain()
    this.emit()
    return this.saving
  }

  refreshHealth = async (): Promise<void> => {
    const health = await this.adapter.checkHealth()
    this.state = { ...this.state, health }
    this.emit()
  }

  refreshInbox = async (): Promise<void> => {
    const inbox = await this.adapter.loadInbox()
    const current = this.state.db
    const known = new Set(current.entries.map(entry => entry.id))
    const books = new Set(current.notebooks.map(book => book.id))
    const newBooks = (inbox.notebooks ?? []).filter(book => !books.has(book.id))
    const newBookIds = new Set(newBooks.map(book => book.id))
    const additions = inbox.entries.filter(entry => !known.has(entry.id) && entry.notebookId &&
      (books.has(entry.notebookId) || newBookIds.has(entry.notebookId)))
    const previousStatus = this.state.inboxSchedule
    const status = inbox.status
    const statusChanged = previousStatus?.enabled !== status?.enabled ||
      previousStatus?.checking !== status?.checking || previousStatus?.nextSyncAt !== status?.nextSyncAt
    const { scheduledPrompt: prompt, scheduledTheme: theme } = inbox
    const key = prompt && `${prompt.scopeKey}:${prompt.date}`
    const addPrompt = prompt && key && !current.prompts[key]
    const addTheme = theme && !current.monthThemes[theme.key]
    if (!additions.length && !newBooks.length && !addPrompt && !addTheme) {
      if (statusChanged) {
        this.state = { ...this.state, inboxSchedule: status }
        this.emit()
      }
      return
    }
    const initialThemes = Object.fromEntries(Object.entries(inbox.monthThemes ?? {}).filter(([key, topic]) =>
      newBookIds.has(key.slice(0, -topic.month.length - 1))))
    if (addTheme) initialThemes[theme.key] = theme
    this.state = { ...this.state, inboxSchedule: status, db: {
      ...current,
      entries: additions.length ? [...current.entries, ...additions] : current.entries,
      notebooks: newBooks.length ? [...current.notebooks, ...newBooks] : current.notebooks,
      prompts: reconcilePrompts(addPrompt ? { ...current.prompts, [key]: prompt } : current.prompts,
        [...current.notebooks, ...newBooks], additions, today()),
      monthThemes: { ...initialThemes, ...current.monthThemes },
    } }
    this.emit()
  }

  /** 独写或同砚中「我当前正在编辑」的手稿保存 */
  upsertDraftEntry(params: {
    id: string
    kind: 'personal' | 'collab'
    notebookId?: string
    date: string
    title?: string
    body: string
  }): void {
    const list = this.state.db.entries
    const existing = list.find((e) => e.id === params.id)
    const now = new Date().toISOString()
    const next: Entry = {
      id: params.id,
      kind: params.kind,
      notebookId: params.notebookId,
      date: params.date,
      author: 'me',
      authorName: this.state.db.settings.penName,
      title: params.title ?? existing?.title ?? '',
      body: params.body,
      wordCount: countWords(params.body),
      countsTowardMine: existing ? existing.countsTowardMine : true,
      isBackfill: existing ? existing.isBackfill : params.date < today(),
      copiedFromEntryId: existing?.copiedFromEntryId,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }
    this.patchDB({
      entries: existing ? list.map((x) => (x.id === params.id ? next : x)) : [...list, next],
    })
  }

  /** 在同砚共写某日的正文流中追加一段（我寄出的定稿、同砚回信、AI 回信） */
  appendStreamEntry(params: {
    notebookId: string
    date: string
    author: AuthorRole
    authorName: string
    title: string
    body: string
    copiedFromEntryId?: string
    replaceEntryId?: string
  }): string {
    const now = new Date().toISOString()
    const id = params.replaceEntryId ?? `c:${params.notebookId}:${params.date}:${uid()}`
    const entry: Entry = {
      id,
      kind: 'collab',
      notebookId: params.notebookId,
      date: params.date,
      author: params.author,
      authorName: params.authorName,
      title: params.title,
      body: params.body,
      wordCount: countWords(params.body),
      countsTowardMine: params.author === 'me' && !params.copiedFromEntryId,
      isBackfill: params.date < today(),
      copiedFromEntryId: params.copiedFromEntryId,
      createdAt: now,
      updatedAt: now,
    }
    const list = this.state.db.entries
    const exists = list.some((x) => x.id === id)
    this.patchDB({
      entries: exists ? list.map((x) => (x.id === id ? entry : x)) : [...list, entry],
    })
    return id
  }

  /** 将某日独写手稿抄送一份独立副本到某个同砚共写卷 */
  copyPersonalToNotebook(dateStr: string, notebookId: string): boolean {
    const personal = this.state.db.entries.find(
      (e) => e.kind === 'personal' && e.date === dateStr && e.body.trim(),
    )
    if (!personal) return false
    this.appendStreamEntry({
      notebookId,
      date: dateStr,
      author: 'me',
      authorName: this.state.db.settings.penName,
      title: personal.title,
      body: personal.body,
      copiedFromEntryId: personal.id,
    })
    return true
  }

  removeEntry(id: string): void {
    this.patchDB({ entries: this.state.db.entries.filter((e) => e.id !== id) })
  }

  setPrompt(prompt: DailyPrompt): void {
    const key = `${prompt.scopeKey}:${prompt.date}`
    const old = this.state.db.prompts[key]
    if (this.state.db.notebooks.some(b => b.id === prompt.scopeKey && b.partner.type === 'human')) {
      const sharedRevision = old?.text === prompt.text ? revisionOf(old)
        : !old && prompt.sharedRevision === 0 ? 0 : revisionOf(old) + 1
      prompt = { ...prompt, sharedRevision }
    }
    this.patchDB({
      prompts: { ...this.state.db.prompts, [key]: prompt },
    })
  }

  setMonthTheme(theme: MonthTheme): void {
    this.patchDB({
      monthThemes: { ...this.state.db.monthThemes, [theme.key]: theme },
    })
  }

  /** 题签匣：收藏或移除喜爱的题签 */
  addSavedPrompt(text: string, source: 'manual' | 'ai' = 'manual'): void {
    const clean = text.trim()
    if (!clean) return
    const cur = this.state.db.savedPrompts ?? []
    if (cur.some((x) => x.text === clean)) return
    const item: SavedPromptItem = {
      id: `sp-${uid()}`,
      text: clean,
      source,
      createdAt: new Date().toISOString(),
    }
    this.patchDB({ savedPrompts: [item, ...cur] })
  }

  removeSavedPrompt(id: string): void {
    const cur = this.state.db.savedPrompts ?? []
    this.patchDB({ savedPrompts: cur.filter((x) => x.id !== id) })
  }

  /** 纸墨工坊：应用自调纸墨或收藏私藏笺谱 */
  applyCustomPalette(palette: CustomPalette): void {
    this.updateSettings({
      theme: 'custom',
      customPalette: palette,
    })
  }

  saveCustomPalettePreset(palette: Omit<CustomPalette, 'id'>): void {
    const cur = this.state.db.settings.savedPalettes ?? []
    const item: CustomPalette = { ...palette, id: `pal-${uid()}` }
    this.updateSettings({
      theme: 'custom',
      customPalette: item,
      savedPalettes: [item, ...cur],
    })
  }

  deleteCustomPalettePreset(id: string): void {
    const cur = this.state.db.settings.savedPalettes ?? []
    this.updateSettings({
      savedPalettes: cur.filter((x) => x.id !== id),
    })
  }

  addNotebook(data: Omit<Notebook, 'id' | 'archived' | 'createdAt'>): string {
    const id = `nb-${uid()}`
    const nb: Notebook = {
      ...data,
      id,
      archived: false,
      createdAt: new Date().toISOString(),
    }
    this.patchDB({ notebooks: [...this.state.db.notebooks, nb] })
    return id
  }

  updateNotebook(id: string, patch: Partial<Notebook>): void {
    this.patchDB({
      notebooks: this.state.db.notebooks.map((n) => (n.id === id ? { ...n, ...patch } : n)),
    })
  }

  async deleteNotebook(id: string): Promise<void> {
    if (id.startsWith('invite:')) {
      if (!await this.flush()) throw new Error('请先保存书稿后再删除共写卷')
      await this.adapter.removeInvitedNotebook(id)
    }
    this.patchDB({
      notebooks: this.state.db.notebooks.filter((n) => n.id !== id),
      entries: this.state.db.entries.filter((e) => e.notebookId !== id),
      prompts: Object.fromEntries(Object.entries(this.state.db.prompts).filter(([, prompt]) => prompt.scopeKey !== id)),
      monthThemes: Object.fromEntries(Object.entries(this.state.db.monthThemes).filter(([key]) => !key.startsWith(id + ':'))),
    })
  }

  updateSettings(patch: Partial<Settings>): void {
    const nextSettings: Settings = { ...this.state.db.settings, ...patch }
    this.patchDB({ settings: nextSettings })
  }

  updateNavLabels(patch: Partial<NavLabels>): void {
    this.updateSettings({
      navLabels: { ...this.state.db.settings.navLabels, ...patch },
    })
  }

  updateSchedule(patch: Partial<ScheduleConfig>): void {
    this.updateSettings({ schedule: { ...this.state.db.settings.schedule, ...patch } })
  }
}

export const store = new AppStore(dshAdapter)
export const useStore = (): StoreState => useSyncExternalStore(store.subscribe, store.getState)
