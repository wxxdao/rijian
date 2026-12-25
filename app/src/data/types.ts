export type AuthorRole = 'me' | 'partner' | 'ai'

export type ThemeMode =
  | 'paper'
  | 'pine'
  | 'eyecare'
  | 'celadon'
  | 'autumn'
  | 'night'
  | 'custom'

export type LiteraryFont = 'song' | 'kai' | 'fangsong'
export type FontSizeScale = 'sm' | 'md' | 'lg'

export interface NavLabels {
  readonly write: string
  readonly themes: string
  readonly records: string
  readonly partners: string
  readonly settings: string
}

export interface CustomPalette {
  readonly id: string
  readonly name: string
  readonly frame: string
  readonly paper: string
  readonly ink: string
  readonly accent: string
}

export interface SavedPromptItem {
  readonly id: string
  readonly text: string
  readonly source: 'manual' | 'ai'
  readonly createdAt: string
}

/**
 * 同一天内的单篇/单段手稿。
 * - 独写模式下：每天一条 kind='personal', id='p:YYYY-MM-DD'
 * - 同砚共写模式下：同一天可有多条按时间先后排列的往来手稿（我寄出的、同砚回信、AI 回信），流式展示在同一日小节中
 */
export interface Entry {
  readonly sharedPrompt?: { text: string; revision: number }
  readonly id: string
  readonly kind: 'personal' | 'collab'
  readonly notebookId?: string
  readonly date: string // YYYY-MM-DD
  readonly author: AuthorRole
  readonly authorName?: string
  readonly title: string
  readonly body: string
  readonly wordCount: number
  readonly countsTowardMine: boolean
  readonly isBackfill: boolean
  readonly copiedFromEntryId?: string
  readonly createdAt: string
  readonly updatedAt: string
}

export interface DailyPrompt {
  readonly sharedRevision?: number
  readonly date: string
  readonly scopeKey: string // 'personal' or notebookId
  readonly text: string
  readonly source: 'ai' | 'manual' | 'schedule'
  readonly collapsed?: boolean
  readonly history: readonly string[]
}

export interface MonthTheme {
  readonly key: string // 'personal:YYYY-MM' or '<notebookId>:YYYY-MM'
  readonly month: string // YYYY-MM
  readonly text: string
  readonly source: 'ai' | 'manual' | 'schedule'
}

export type PartnerInfo =
  | {
      readonly type: 'human'
      readonly name: string
      readonly monogram: string
      readonly email: string
    }
  | {
      readonly type: 'ai'
      readonly name: string
      readonly monogram: string
      readonly persona: string
    }

export interface Notebook {
  readonly id: string
  readonly name: string
  readonly partner: PartnerInfo
  readonly theme: string
  readonly archived: boolean
  readonly createdAt: string
}

export interface ScheduleConfig {
  readonly monthlyAutoDraft: boolean
  readonly monthlyCronDay: number // e.g. 1 (每月 1 日)
  readonly monthlyTime: string // e.g. '07:30'
  readonly dailyAutoPrompt: boolean
  readonly dailyTime: string // e.g. '08:00'
  readonly desktopNotify: boolean
  readonly useRecentWriting?: boolean
  readonly stylePreference: string
}

export interface Settings {
  readonly title: string
  readonly penName: string
  readonly navLabels: NavLabels
  readonly theme: ThemeMode
  readonly customPalette?: CustomPalette
  readonly savedPalettes?: readonly CustomPalette[]
  readonly fontFamily: LiteraryFont
  readonly fontSize: FontSizeScale
  readonly ambientFocus?: boolean
  readonly schedule: ScheduleConfig
  readonly onboarded: boolean
}

export interface DB {
  readonly entries: readonly Entry[]
  readonly prompts: Readonly<Record<string, DailyPrompt>>
  readonly monthThemes: Readonly<Record<string, MonthTheme>>
  readonly notebooks: readonly Notebook[]
  readonly savedPrompts?: readonly SavedPromptItem[]
  readonly settings: Settings
}

export type SaveStatus = 'saved' | 'saving' | 'error'
