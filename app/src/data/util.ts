import type { DB, Entry, Notebook } from './types'

export const pad = (n: number): string => String(n).padStart(2, '0')

export const fmt = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export const today = (): string => fmt(new Date())

export const parseDate = (s: string): Date => {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export const addDays = (s: string, n: number): string => {
  const d = parseDate(s)
  d.setDate(d.getDate() + n)
  return fmt(d)
}

export const monthOf = (s: string): string => s.slice(0, 7)

export const daysInMonth = (month: string): number => {
  const [y, m] = month.split('-').map(Number)
  return new Date(y, m, 0).getDate()
}

export const shiftMonth = (month: string, delta: number): string => {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}

export const weekday = (s: string): string => '日一二三四五六'[parseDate(s).getDay()]

export const prettyMonthTitle = (month: string): string => {
  const [y, m] = month.split('-').map(Number)
  return `${y}年${m}月`
}

const CN_DIGITS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九']

export const chineseNumber = (n: number): string => {
  if (n <= 0) return String(n)
  if (n < 10) return CN_DIGITS[n]
  if (n === 10) return '十'
  if (n < 20) return `十${CN_DIGITS[n % 10]}`
  if (n === 20) return '二十'
  if (n < 30) return `廿${CN_DIGITS[n % 10]}`
  if (n === 30) return '三十'
  return `三十${CN_DIGITS[n % 10]}`
}

export const chineseDayOrdinal = (dateStr: string): string => {
  const d = Number(dateStr.slice(8, 10))
  return `第${chineseNumber(d)}日`
}

export const chineseDateSub = (dateStr: string): string => {
  const [, m, d] = dateStr.split('-').map(Number)
  return `${chineseNumber(m)}月${chineseNumber(d)}日 · 星期${weekday(dateStr)}`
}

export const dayHeading = (dateStr: string): string => {
  return `${chineseDayOrdinal(dateStr)} · ${chineseDateSub(dateStr)}`
}

export const shortDayOutline = (dateStr: string): string => {
  const [, m, d] = dateStr.split('-').map(Number)
  return `${chineseDayOrdinal(dateStr)}（${pad(m)}.${pad(d)}）`
}

export const timeHHMM = (iso: string): string => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 字数规则：中文字符 + 英文单词 + 数字串；不计空白与标点。 */
export const countWords = (text: string): number => {
  const clean = text
    .replace(/!\[[^\]]*\]\(\/plugins\/daily-book\/images\/[^)]+\)/g, ' ')
    .replace(/\]\(https?:\/\/[^\s)]+\)/g, ']')
    .replace(/<\/?u>/gi, '')
    .replace(/[#>*_`~-]/g, ' ')
  const cjk = clean.match(/[\u3400-\u9fff]/g)?.length ?? 0
  const latin = clean.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g)?.length ?? 0
  const num = clean.match(/\d+/g)?.length ?? 0
  return cjk + latin + num
}

export const uid = (): string => Math.random().toString(36).slice(2, 10)

export const downloadText = (filename: string, content: string, mime = 'text/markdown'): void => {
  const url = URL.createObjectURL(new Blob([content], { type: `${mime};charset=utf-8` }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

/** 导出某个月的「一月一纸」完整长卷 Markdown */
export const exportMonthlySheetMarkdown = (
  db: DB,
  month: string,
  notebook: Notebook | null,
): string => {
  const scopeKey = notebook ? notebook.id : 'personal'
  const themeObj = db.monthThemes[`${scopeKey}:${month}`]
  const themeText = themeObj?.text || notebook?.theme || '未立题'
  const headerTitle = notebook
    ? `# ${prettyMonthTitle(month)} · ${themeText}（与 ${notebook.partner.name} 同砚共写）`
    : `# ${prettyMonthTitle(month)} · ${themeText}（${db.settings.penName} · 独写卷）`

  const totalDays = daysInMonth(month)
  const sections: string[] = [
    headerTitle,
    '',
    `> 书卷：${db.settings.title} ｜ 执笔：${db.settings.penName}`,
    '',
    '---',
    '',
  ]

  for (let d = 1; d <= totalDays; d++) {
    const dateStr = `${month}-${pad(d)}`
    const promptKey = `${scopeKey}:${dateStr}`
    const prompt = db.prompts[promptKey]
    const dayEntries = db.entries
      .filter((e) =>
        notebook
          ? e.kind === 'collab' && e.notebookId === notebook.id && e.date === dateStr
          : e.kind === 'personal' && e.date === dateStr,
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))

    if (dayEntries.length === 0 && dateStr > today()) continue

    sections.push(`## ${dayHeading(dateStr)}`)
    if (prompt?.text && !prompt.collapsed) {
      sections.push(`> 题签：${prompt.text}`)
      sections.push('')
    }
    if (dayEntries.length === 0 || dayEntries.every((e) => !e.body.trim())) {
      sections.push('（此日留白）')
    } else if (!notebook) {
      sections.push(dayEntries[0].body.trim())
    } else {
      dayEntries.forEach((entry, idx) => {
        if (!entry.body.trim()) return
        if (idx > 0) sections.push('\n---\n')
        const who =
          entry.author === 'me'
            ? db.settings.penName
            : entry.author === 'ai'
              ? `${notebook.partner.name} · AI`
              : notebook.partner.name
        sections.push(entry.body.trim())
        sections.push(`\n— *${who} · ${timeHHMM(entry.updatedAt)}*`)
      })
    }
    sections.push('\n')
  }

  return sections.join('\n')
}

/** 导出全部书卷为单份完整归档 Markdown */
export const exportAllMarkdown = (db: DB): string => {
  const months = Array.from(new Set(db.entries.map((e) => monthOf(e.date)))).sort()
  const targetMonths = months.length ? months : [monthOf(today())]
  const parts: string[] = [
    `# 《${db.settings.title}》全卷归档`,
    `执笔人：${db.settings.penName} ｜ 导出时间：${new Date().toLocaleString('zh-CN')}`,
    '',
  ]
  for (const m of targetMonths) {
    parts.push(exportMonthlySheetMarkdown(db, m, null))
    for (const nb of db.notebooks) {
      const hasAny = db.entries.some((e) => e.notebookId === nb.id && monthOf(e.date) === m)
      if (hasAny) {
        parts.push('\n========================================\n')
        parts.push(exportMonthlySheetMarkdown(db, m, nb))
      }
    }
  }
  return parts.join('\n')
}

export const sumPersonalWordsByDate = (entries: readonly Entry[]): Map<string, number> => {
  const map = new Map<string, number>()
  for (const e of entries) {
    if (!e.countsTowardMine || !e.body.trim()) continue
    map.set(e.date, (map.get(e.date) ?? 0) + e.wordCount)
  }
  return map
}
