/**
 * 双字体系统（正文字体 / 界面字体）+ 本地字体导入与段落排版持久化
 * - 支持导入 .ttf / .otf / .woff / .woff2 本地字体文件，二进制保存在本地 IndexedDB
 * - 「正文字体」独立控制正文读写区（--font-body）
 * - 「界面字体」独立控制导航、标题、目录、按钮与卡片（--font-literary / --font-ui / --font-seal）
 * - 持久化在本地 localStorage，完全兼容 DSH 后端 state.js 的 schema 校验
 */

export interface CustomFontMeta {
  readonly id: string
  readonly name: string
  readonly fileName: string
  readonly family: string
  readonly addedAt: string
}

interface StoredFontRecord extends CustomFontMeta {
  readonly data: ArrayBuffer
}

export type BuiltinFont = 'song' | 'kai' | 'fangsong' | 'system'
export type FontChoice = BuiltinFont | `custom:${string}`
export type ParagraphGap = 'none' | 'compact' | 'normal' | 'loose'
export type ParagraphIndent = 'none' | 'indent'

const DB_NAME = 'daily-book-custom-fonts'
const STORE_NAME = 'fonts'
const BODY_FONT_KEY = 'daily-book:body-font'
const UI_FONT_KEY = 'daily-book:ui-font'
const PARA_GAP_KEY = 'daily-book:para-gap'
const PARA_INDENT_KEY = 'daily-book:para-indent'

const FONT_STACKS: Record<BuiltinFont, string> = {
  song: "'Noto Serif SC', 'Source Han Serif SC', 'Songti SC', 'STSong', Georgia, serif",
  kai: "'LXGW WenKai Screen', 'LXGW WenKai', 'Kaiti SC', 'STKaiti', 'KaiTi', 'Noto Serif SC', serif",
  fangsong: "'STFangsong', 'FangSong', 'FangSong_GB2312', 'Noto Serif SC', 'Songti SC', serif",
  system: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Noto Sans SC', 'Helvetica Neue', sans-serif",
}

const loadedFaces = new Map<string, FontFace>()

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('无法打开本地字体库'))
  })
}

async function readAllRecords(): Promise<StoredFontRecord[]> {
  if (typeof indexedDB === 'undefined') return []
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    const req = tx.objectStore(STORE_NAME).getAll()
    req.onsuccess = () => resolve((req.result as StoredFontRecord[]) ?? [])
    req.onerror = () => reject(req.error ?? new Error('读取本地字体失败'))
  })
}

async function putRecord(rec: StoredFontRecord): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).put(rec)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('保存本地字体失败'))
  })
}

async function deleteRecord(id: string): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).delete(id)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('移除本地字体失败'))
  })
}

async function registerFace(rec: StoredFontRecord): Promise<void> {
  if (loadedFaces.has(rec.id)) return
  const face = new FontFace(rec.family, rec.data.slice(0))
  await face.load()
  document.fonts.add(face)
  loadedFaces.set(rec.id, face)
}

function cleanDisplayName(fileName: string): string {
  return fileName.replace(/\.(ttf|otf|woff2?|ttc)$/i, '').replace(/[_-]+/g, ' ').trim() || '自定义字体'
}

function isValidFontChoice(raw: string | null): raw is FontChoice {
  if (!raw) return false
  return (
    raw === 'song' ||
    raw === 'kai' ||
    raw === 'fangsong' ||
    raw === 'system' ||
    raw.startsWith('custom:')
  )
}

export function getBodyFontChoice(fallback: BuiltinFont = 'song'): FontChoice {
  try {
    const raw = localStorage.getItem(BODY_FONT_KEY)
    if (isValidFontChoice(raw)) return raw
  } catch {
    /* ignore */
  }
  return fallback
}

export function getUiFontChoice(fallback: BuiltinFont = 'song'): FontChoice {
  try {
    const raw = localStorage.getItem(UI_FONT_KEY)
    if (isValidFontChoice(raw)) return raw
  } catch {
    /* ignore */
  }
  return fallback
}

function resolveStack(choice: FontChoice, customFonts: readonly CustomFontMeta[]): string {
  if (choice.startsWith('custom:')) {
    const id = choice.slice('custom:'.length)
    const found = customFonts.find((f) => f.id === id)
    if (found) {
      return `'${found.family}', 'Noto Serif SC', 'Songti SC', Georgia, serif`
    }
    return FONT_STACKS.song
  }
  return FONT_STACKS[choice as BuiltinFont] ?? FONT_STACKS.song
}

export function applyBodyFont(choice: FontChoice, customFonts: readonly CustomFontMeta[]): void {
  document.documentElement.style.setProperty('--font-body', resolveStack(choice, customFonts))
  try {
    localStorage.setItem(BODY_FONT_KEY, choice)
  } catch {
    /* ignore */
  }
}

export function applyUiFont(choice: FontChoice, customFonts: readonly CustomFontMeta[]): void {
  const stack = resolveStack(choice, customFonts)
  const root = document.documentElement.style
  root.setProperty('--font-literary', stack)
  root.setProperty('--font-ui', stack)
  root.setProperty('--font-seal', stack)
  try {
    localStorage.setItem(UI_FONT_KEY, choice)
  } catch {
    /* ignore */
  }
}

export function getParagraphGap(): ParagraphGap {
  try {
    const raw = localStorage.getItem(PARA_GAP_KEY)
    if (raw === 'none' || raw === 'compact' || raw === 'normal' || raw === 'loose') return raw
  } catch {
    /* ignore */
  }
  return 'compact'
}

export function applyParagraphGap(gap: ParagraphGap): void {
  document.documentElement.dataset.paraGap = gap
  try {
    localStorage.setItem(PARA_GAP_KEY, gap)
  } catch {
    /* ignore */
  }
}

export function getParagraphIndent(): ParagraphIndent {
  try {
    const raw = localStorage.getItem(PARA_INDENT_KEY)
    if (raw === 'none' || raw === 'indent') return raw
  } catch {
    /* ignore */
  }
  return 'none'
}

export function applyParagraphIndent(indent: ParagraphIndent): void {
  document.documentElement.dataset.paraIndent = indent
  try {
    localStorage.setItem(PARA_INDENT_KEY, indent)
  } catch {
    /* ignore */
  }
}

export async function listCustomFonts(): Promise<CustomFontMeta[]> {
  const records = await readAllRecords()
  const metas: CustomFontMeta[] = []
  for (const rec of records) {
    try {
      await registerFace(rec)
      metas.push({
        id: rec.id,
        name: rec.name,
        fileName: rec.fileName,
        family: rec.family,
        addedAt: rec.addedAt,
      })
    } catch {
      // 跳过已损坏的字体记录
    }
  }
  return metas
}

export async function initCustomFonts(): Promise<CustomFontMeta[]> {
  applyParagraphGap(getParagraphGap())
  applyParagraphIndent(getParagraphIndent())
  const metas = await listCustomFonts()
  const bodyChoice = getBodyFontChoice('song')
  const uiChoice = getUiFontChoice('song')
  applyBodyFont(bodyChoice, metas)
  applyUiFont(uiChoice, metas)
  return metas
}

export async function importCustomFont(file: File): Promise<CustomFontMeta> {
  const ext = file.name.toLowerCase()
  if (!/\.(ttf|otf|woff2?)$/.test(ext)) {
    throw new Error('仅支持 .ttf、.otf、.woff、.woff2 格式的字体文件')
  }
  const buffer = await file.arrayBuffer()
  const id = `font_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
  const family = `DailyBookCustom_${id}`
  const name = cleanDisplayName(file.name)
  const record: StoredFontRecord = {
    id,
    name,
    fileName: file.name,
    family,
    addedAt: new Date().toISOString(),
    data: buffer,
  }
  try {
    await registerFace(record)
  } catch {
    throw new Error('无法解析该字体文件，请确认文件完整且为标准字体格式')
  }
  await putRecord(record)
  return {
    id: record.id,
    name: record.name,
    fileName: record.fileName,
    family: record.family,
    addedAt: record.addedAt,
  }
}

export async function removeCustomFont(id: string): Promise<void> {
  await deleteRecord(id)
  const face = loadedFaces.get(id)
  if (face) {
    document.fonts.delete(face)
    loadedFaces.delete(id)
  }
  const remaining = await listCustomFonts()
  if (getBodyFontChoice('song') === `custom:${id}`) {
    applyBodyFont('song', remaining)
  }
  if (getUiFontChoice('song') === `custom:${id}`) {
    applyUiFont('song', remaining)
  }
}
