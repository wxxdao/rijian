import { createSeedDB } from '../data/seed'
import type { DB, Entry, MonthTheme, Notebook, ScheduleConfig } from '../data/types'

export interface HealthReport {
  readonly ok: boolean
  readonly aiReady: boolean
  readonly storageReady: boolean
  readonly scheduleSynced: boolean
  readonly mode: 'local-mock' | 'dsh-host'
}

export interface MailDraft {
  readonly to: string
  readonly subject: string
  readonly body: string
  readonly collab?: { readonly date: string; readonly notebook: string; readonly bookId?: string }
}

export interface CollabInvitation {
  readonly id: string
  readonly direction: 'incoming' | 'outgoing'
  readonly status: 'pending' | 'unsent' | 'sent'
  readonly email: string
  readonly theme: string
  readonly title: string
  readonly penName: string
}

type InvitationAction = { action: 'send'; email: string; theme: string; title: string } |
  { action: 'resend'; id: string } |
  { action: 'accept'; id: string; penName: string; monogram: string }
interface InboxSync {
  enabled: boolean
  imported: number
  invitations?: number
  confirmations?: number
}
interface InboxContents {
  entries: Entry[]
  notebooks: Notebook[]
  monthThemes: Record<string, MonthTheme>
  status?: InboxSchedule
}

export interface InboxSchedule {
  readonly enabled: boolean
  readonly checking: boolean
  readonly nextSyncAt: number | null
}

export interface MailSettings {
  readonly from: string
  readonly host: string
  readonly port: number
  readonly security: 'tls' | 'starttls'
  readonly username: string
  readonly inboxEnabled?: boolean
  readonly imap?: ImapSettings
  readonly microsoftClientId?: string
}

export interface ImapSettings {
  readonly host: string
  readonly port: number
  readonly security: 'tls' | 'starttls'
  readonly username: string
  readonly reuseSmtpPassword: boolean
  readonly hasPassword?: boolean
}

type SaveMailSettings = MailSettings & { password?: string; imap?: ImapSettings & { password?: string } }
type ConnectionResult = { ok: boolean; message?: string }
type MicrosoftAction = { action: 'start'; from: string; clientId?: string } | { action: 'poll' | 'cancel'; id: string }
interface MicrosoftResult {
  settings?: MailSettings
  id?: string
  code?: string
  interval?: number
  cancelled?: boolean
}

interface MailSettingsReport {
  readonly settings: MailSettings | null
  readonly message?: string
  readonly outlookClientId?: string
}

export interface DshPluginAdapter {
  loadMailSettings(): Promise<MailSettingsReport>
  saveMailSettings(value: SaveMailSettings): Promise<MailSettingsReport>
  checkMailConnections(): Promise<{ smtp: ConnectionResult; imap: ConnectionResult }>
  microsoftMail(action: MicrosoftAction): Promise<MicrosoftResult>
  sendMail(draft: MailDraft): Promise<{ accepted: true; messageId: string }>
  loadInbox(): Promise<InboxContents>
  syncInbox(): Promise<InboxSync>
  loadInvitations(): Promise<{ invitations: CollabInvitation[] }>
  submitInvitation(input: InvitationAction): Promise<{ ok: true }>
  removeInvitedNotebook(id: string): Promise<{ ok: true }>
  loadDB(): Promise<DB>
  saveDB(db: DB): Promise<void>
  checkHealth(): Promise<HealthReport>
  syncSchedule(config: ScheduleConfig): Promise<{ synced: boolean; nextRunNote: string }>
  draftMonthTheme(params: {
    month: string
    stylePreference: string
    partnerName?: string
  }): Promise<string>
  generateDailyPrompt(params: {
    date: string
    monthTheme: string
    stylePreference: string
    avoid: readonly string[]
  }): Promise<string>
  generatePartnerReply(params: {
    notebook: Notebook
    mode: 'same-prompt' | 'respond-to-mine'
    promptText: string
    myContent: string
    penName: string
  }): Promise<string>
}

const STORAGE_KEY = 'dailybook.v3.stitch'
const AI_SIM_KEY = 'dailybook.ai.status'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

const LITERARY_PROMPTS = [
  '写一件你今天特意放慢去做的小事。',
  '记下今天窗外光线变化的一个瞬间，不必写感悟，只写所见。',
  '写一样你案头用了很久、却从未认真端详过的旧物。',
  '如果把今天写成一封不寄出的短笺，开头第一句会写给谁？',
  '记录今天听见的一句寻常对话，或者一阵让你安静下来的声响。',
  '写一处你每天路过、却从没走进去过的街角或门扉。',
  '回想最近一次发呆时，脑海里浮起的一个无关紧要的画面。',
  '写一种只属于这个时节的气味、温度或食物。',
  '今天有没有哪一刻，让你觉得时间忽然变宽了一点？',
  '记下一件差点忘记、临睡前才重新想起的细微小事。',
]

const LITERARY_MONTH_THEMES = [
  '慢下来',
  '冬日来信',
  '微物志',
  '岁时拾遗',
  '灯下独白',
  '秘密与停顿',
  '旧物与风声',
]

export const isMockAiEnabled = (): boolean => localStorage.getItem(AI_SIM_KEY) !== 'off'
export const setMockAiEnabled = (on: boolean): void => {
  localStorage.setItem(AI_SIM_KEY, on ? 'on' : 'off')
}

export class LocalMockDshAdapter implements DshPluginAdapter {
  async loadMailSettings(): Promise<MailSettingsReport> {
    return { settings: null, message: '请在 DSH 中打开日笺以配置发件邮箱' }
  }

  async saveMailSettings(): Promise<never> {
    throw new Error('请在 DSH 中打开日笺以配置发件邮箱')
  }

  async checkMailConnections(): Promise<never> { throw new Error('请在 DSH 中打开日笺') }

  async microsoftMail(): Promise<never> { throw new Error('请在 DSH 中打开日笺') }

  async sendMail(): Promise<never> {
    throw new Error('请在 DSH 中打开日笺并配置 SMTP 发信账号')
  }

  async loadInbox(): Promise<InboxContents> { return { entries: [], notebooks: [], monthThemes: {} } }

  async syncInbox(): Promise<InboxSync> { return { enabled: false, imported: 0 } }

  async loadInvitations(): Promise<{ invitations: CollabInvitation[] }> { return { invitations: [] } }

  async submitInvitation(): Promise<never> { throw new Error('请在 DSH 的日笺中发起共写邀请') }

  async removeInvitedNotebook(): Promise<never> { throw new Error('请在 DSH 的日笺中删除共写卷') }

  async loadDB(): Promise<DB> {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      const seed = createSeedDB()
      localStorage.setItem(STORAGE_KEY, JSON.stringify(seed))
      return seed
    }
    try {
      const parsed = JSON.parse(raw) as Partial<DB>
      const seed = createSeedDB()
      return {
        ...seed,
        ...parsed,
        settings: {
          ...seed.settings,
          ...parsed.settings,
          navLabels: {
            ...seed.settings.navLabels,
            ...(parsed.settings?.navLabels ?? {}),
          },
          schedule: {
            ...seed.settings.schedule,
            ...(parsed.settings?.schedule ?? {}),
          },
        },
      }
    } catch {
      return createSeedDB()
    }
  }

  async saveDB(db: DB): Promise<void> {
    await wait(120)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db))
  }

  async checkHealth(): Promise<HealthReport> {
    return {
      ok: true,
      aiReady: isMockAiEnabled(),
      storageReady: true,
      scheduleSynced: true,
      mode: 'local-mock',
    }
  }

  async syncSchedule(config: ScheduleConfig): Promise<{ synced: boolean; nextRunNote: string }> {
    await wait(180)
    const parts: string[] = []
    if (config.monthlyAutoDraft) {
      parts.push(`每月 ${config.monthlyCronDay} 日 ${config.monthlyTime} 起草月题`)
    }
    if (config.dailyAutoPrompt) {
      parts.push(`每日 ${config.dailyTime} 预生成日题`)
    }
    return {
      synced: true,
      nextRunNote: parts.length ? parts.join(' · ') : '定时任务已暂停',
    }
  }

  async draftMonthTheme({
    month,
    stylePreference,
    partnerName,
  }: {
    month: string
    stylePreference: string
    partnerName?: string
  }): Promise<string> {
    await wait(380)
    if (!isMockAiEnabled()) throw new Error('DSH AI 暂不可用')
    const idx =
      (Number(month.replace('-', '')) + (stylePreference.length % 5) + (partnerName ? 2 : 0)) %
      LITERARY_MONTH_THEMES.length
    return LITERARY_MONTH_THEMES[idx]
  }

  async generateDailyPrompt({
    monthTheme,
    avoid,
  }: {
    date: string
    monthTheme: string
    stylePreference: string
    avoid: readonly string[]
  }): Promise<string> {
    await wait(420)
    if (!isMockAiEnabled()) throw new Error('DSH AI 暂不可用')
    const candidates = LITERARY_PROMPTS.filter((p) => !avoid.some((a) => a.includes(p)))
    const picked =
      candidates[Math.floor(Math.random() * candidates.length)] ??
      LITERARY_PROMPTS[Math.floor(Math.random() * LITERARY_PROMPTS.length)]
    return monthTheme ? `${picked}（围绕「${monthTheme}」）` : picked
  }

  async generatePartnerReply({
    notebook,
    mode,
    promptText,
    myContent,
    penName,
  }: {
    notebook: Notebook
    mode: 'same-prompt' | 'respond-to-mine'
    promptText: string
    myContent: string
    penName: string
  }): Promise<string> {
    await wait(650)
    if (!isMockAiEnabled()) throw new Error('DSH AI 暂不可用')
    const partnerName = notebook.partner.name
    if (mode === 'same-prompt') {
      return `读到今日题签「${promptText || notebook.theme || '日常一页'}」，${partnerName}也在灯下静坐了片刻。\n\n白日里许多声响擦肩而过，唯有落笔时那一点沙沙声最诚实。若把这一天折成小小一页夹进书里，大概会记住傍晚天色由灰转暗的那几分钟——什么也不必追赶，万物各归其位。`
    }
    const snippet = myContent.replace(/\s+/g, ' ').trim().slice(0, 26)
    return `${penName}，展信佳：\n\n读到你写下的「${snippet}${myContent.length > 26 ? '……' : ''}」，忽然觉得我们隔着纸面看见了同一片暮色。有些心绪不必急着理出头绪，像温茶慢慢凉下来那样留在纸上，过些日子再翻看，自有它的回甘。`
  }
}

/**
 * 供后端（如 GPT 实现的 DSH Host 半）直接对接的真实 HTTP 适配器。
 * 当检测到 window.__DSH_PLUGIN_BASE__ 时自动切换至此适配器。
 */
export class HttpDshHostAdapter implements DshPluginAdapter {
  constructor(private readonly baseUrl = '/plugins/daily-book') {}

  private async req<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      headers: { 'Content-Type': 'application/json' },
      ...init,
    })
    if (!res.ok) {
      const failure = await res.json().catch(() => null) as { error?: string } | null
      throw new Error(failure?.error || `DSH Host HTTP ${res.status}`)
    }
    return (await res.json()) as T
  }

  loadMailSettings(): Promise<MailSettingsReport> {
    return this.req('/mail/settings')
  }

  saveMailSettings(value: SaveMailSettings): Promise<MailSettingsReport> {
    return this.req('/mail/settings', { method: 'PUT', body: JSON.stringify(value) })
  }

  checkMailConnections(): Promise<{ smtp: ConnectionResult; imap: ConnectionResult }> {
    return this.req('/mail/connections', { method: 'POST', body: '{}' })
  }

  microsoftMail(action: MicrosoftAction): Promise<MicrosoftResult> {
    return this.req('/mail/microsoft', { method: 'POST', body: JSON.stringify(action) })
  }

  sendMail(draft: MailDraft): Promise<{ accepted: true; messageId: string }> {
    return this.req('/mail/send', { method: 'POST', body: JSON.stringify(draft) })
  }

  loadInbox(): Promise<InboxContents> {
    return this.req('/mail/inbox')
  }

  syncInbox(): Promise<InboxSync> {
    return this.req('/mail/inbox', { method: 'POST', body: '{}' })
  }

  loadInvitations(): Promise<{ invitations: CollabInvitation[] }> {
    return this.req('/mail/invitations')
  }

  submitInvitation(input: InvitationAction): Promise<{ ok: true }> {
    return this.req('/mail/invitations', { method: 'POST', body: JSON.stringify(input) })
  }

  removeInvitedNotebook(id: string): Promise<{ ok: true }> {
    return this.req('/mail/invitations', { method: 'DELETE', body: JSON.stringify({ id }) })
  }

  loadDB(): Promise<DB> {
    return this.req<DB>('/state')
  }

  async saveDB(db: DB): Promise<void> {
    await this.req('/state', { method: 'PUT', body: JSON.stringify(db) })
  }

  checkHealth(): Promise<HealthReport> {
    return this.req<HealthReport>('/health')
  }

  syncSchedule(config: ScheduleConfig): Promise<{ synced: boolean; nextRunNote: string }> {
    return this.req('/schedule/sync', { method: 'POST', body: JSON.stringify(config) })
  }

  async draftMonthTheme(params: {
    month: string
    stylePreference: string
    partnerName?: string
  }): Promise<string> {
    const r = await this.req<{ text: string }>(`/month-themes/${params.month}/generate`, {
      method: 'POST',
      body: JSON.stringify(params),
    })
    return r.text
  }

  async generateDailyPrompt(params: {
    date: string
    monthTheme: string
    stylePreference: string
    avoid: readonly string[]
  }): Promise<string> {
    const r = await this.req<{ text: string }>(`/prompts/${params.date}/generate`, {
      method: 'POST',
      body: JSON.stringify(params),
    })
    return r.text
  }

  async generatePartnerReply(params: {
    notebook: Notebook
    mode: 'same-prompt' | 'respond-to-mine'
    promptText: string
    myContent: string
    penName: string
  }): Promise<string> {
    const r = await this.req<{ text: string }>(`/partners/${params.notebook.id}/ai-reply`, {
      method: 'POST',
      body: JSON.stringify(params),
    })
    return r.text
  }
}

declare global {
  interface Window {
    __DSH_PLUGIN_BASE__?: string
  }
}

export const dshAdapter: DshPluginAdapter =
  typeof window !== 'undefined' && window.__DSH_PLUGIN_BASE__
    ? new HttpDshHostAdapter(window.__DSH_PLUGIN_BASE__)
    : new LocalMockDshAdapter()
