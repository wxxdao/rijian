import { sharedQuestion } from '../data/sharedPrompt'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ReceiveReplyModal, SendMailModal } from '../components/CollabModals'
import { CollabInboxControls } from '../components/CollabInboxControls'
import { PAPER_EASE, PageFade, SmoothCollapse } from '../components/MotionPrimitives'
import { LiteraryEditor } from '../components/RichEditor'
import { ManuscriptPreview } from '../components/ManuscriptPreview'
import { dshAdapter } from '../services/dshAdapter'
import { store, useStore } from '../data/store'
import type { Entry } from '../data/types'
import {
  chineseDateSub,
  chineseDayOrdinal,
  daysInMonth,
  exportMonthlySheetMarkdown,
  downloadText,
  monthOf,
  pad,
  prettyMonthTitle,
  shiftMonth,
  shortDayOutline,
  timeHHMM,
  today,
} from '../data/util'

export interface MonthlyWriteViewProps {
  readonly activeDate: string
  readonly onSelectDate: (date: string) => void
  readonly activeNotebookId: string | null
  readonly focusMode: boolean
  readonly onExitFocus: () => void
  readonly onEditorFocusChange?: (focused: boolean) => void
}

const MILESTONE_NOTES: Record<number, string> = {
  5: '✦ 已执笔五日 · 初见岁时 ✦',
  10: '✦ 已执笔十日 · 渐入佳境 ✦',
  20: '✦ 已执笔二十日 · 卷帙渐丰 ✦',
  25: '✦ 已执笔廿五日 · 岁时有痕 ✦',
  30: '✦ 满月成卷 · 不负朝夕 ✦',
}

/** 落墨打字机动效：标点微顿，模拟手写/信笺逐字浮现 */
function TypewriterProse({
  text,
  onDone,
}: {
  readonly text: string
  readonly onDone: () => void
}) {
  const [shownCount, setShownCount] = useState(0)

  useEffect(() => {
    setShownCount(0)
  }, [text])

  useEffect(() => {
    if (shownCount >= text.length) {
      const doneTimer = setTimeout(onDone, 260)
      return () => clearTimeout(doneTimer)
    }
    const ch = text[shownCount] ?? ''
    const delay =
      ch === '\n'
        ? 150
        : /[。！？；…]/.test(ch)
          ? 125
          : /[，、：]/.test(ch)
            ? 72
            : 28
    const timer = setTimeout(() => {
      setShownCount((c) => Math.min(text.length, c + 1))
    }, delay)
    return () => clearTimeout(timer)
  }, [shownCount, text, onDone])

  return (
    <div
      className="stream-body typewriter-body"
      title="点击立即显示全文"
      onClick={() => setShownCount(text.length)}
    >
      {text.slice(0, shownCount)}
      {shownCount < text.length && <span className="ink-caret" aria-hidden="true" />}
    </div>
  )
}

export function MonthlyWriteView({
  activeDate,
  onSelectDate,
  activeNotebookId,
  focusMode,
  onExitFocus,
  onEditorFocusChange,
}: MonthlyWriteViewProps) {
  const { db, saveStatus } = useStore()
  const todayStr = today()
  const currentMonth = monthOf(activeDate)
  const totalDays = daysInMonth(currentMonth)

  const activeNotebooks = useMemo(
    () => db.notebooks.filter((n) => !n.archived),
    [db.notebooks],
  )
  const currentNotebook = useMemo(
    () => db.notebooks.find((n) => n.id === activeNotebookId) ?? null,
    [db.notebooks, activeNotebookId],
  )

  const scopeKey = currentNotebook ? currentNotebook.id : 'personal'
  const monthThemeKey = `${scopeKey}:${currentMonth}`
  const monthThemeObj = db.monthThemes[monthThemeKey]
  const monthThemeText = monthThemeObj?.text ?? currentNotebook?.theme ?? ''

  // 左侧在线文档式纵向目录：桌面宽屏默认常驻展开，超窄栏默认收为左上角「☰ 目录」按钮以免遮挡正文
  const [tocCollapsed, setTocCollapsed] = useState(
    () => window.matchMedia('(max-width: 860px)').matches,
  )
  const [hoveredOutlineIdx, setHoveredOutlineIdx] = useState<number | null>(null)
  const [editingMonthTheme, setEditingMonthTheme] = useState(false)
  const [monthThemeInput, setMonthThemeInput] = useState(monthThemeText)
  const [draftingTheme, setDraftingTheme] = useState(false)
  const [copyMenuOpen, setCopyMenuOpen] = useState(false)

  // 书写时半隐状态
  const [editorTyping, setEditorTyping] = useState(false)
  const [promptSlipHovered, setPromptSlipHovered] = useState(false)

  // 题签状态
  const [editingPromptDate, setEditingPromptDate] = useState<string | null>(null)
  const [promptInput, setPromptInput] = useState('')
  const [promptLoading, setPromptLoading] = useState(false)
  const [promptError, setPromptError] = useState<string | null>(null)
  const [candidatePrompt, setCandidatePrompt] = useState<string | null>(null)
  const [showHistory, setShowHistory] = useState(false)

  // 同砚弹窗与 AI 直出打字机状态
  const [sendModalOpen, setSendModalOpen] = useState(false)
  const [receiveModalOpen, setReceiveModalOpen] = useState(false)
  const [aiThinking, setAiThinking] = useState(false)
  const [aiReplyErr, setAiReplyErr] = useState<string | null>(null)
  const [typingEntryId, setTypingEntryId] = useState<string | null>(null)
  const [copyToast, setCopyToast] = useState<string | null>(null)

  useEffect(() => {
    if (!editingMonthTheme) setMonthThemeInput(monthThemeText)
  }, [monthThemeText, currentMonth, scopeKey, editingMonthTheme])

  const themeRequest = useRef(0)
  useEffect(() => {
    setDraftingTheme(false)
    setEditingMonthTheme(false)
    return () => { themeRequest.current++ }
  }, [currentMonth, scopeKey])

  const showDay = useCallback((section: HTMLElement | null) => {
    if (!section) return
    const frame = requestAnimationFrame(() => {
      section.scrollIntoView({ behavior: 'instant', block: 'start' })
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  const jumpTo = (date: string) => {
    if (window.matchMedia('(max-width: 860px)').matches) setTocCollapsed(true)
    if (activeDate === date) document.getElementById(`day-${date}`)?.scrollIntoView({ block: 'start' })
    else onSelectDate(date)
  }

  useEffect(() => {
    if (tocCollapsed) return
    document.querySelector('.doc-outline-item.active')?.scrollIntoView({ block: 'nearest' })
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTocCollapsed(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tocCollapsed, activeDate])

  const swapRequest = useRef(0)
  useEffect(() => {
    setCandidatePrompt(null)
    setPromptError(null)
    setShowHistory(false)
    setEditingPromptDate(null)
    setCopyMenuOpen(false)
    setSendModalOpen(false)
    setReceiveModalOpen(false)
    return () => { swapRequest.current++ }
  }, [scopeKey, activeDate])

  const humanBook = currentNotebook?.partner.type === 'human'
  const hasActivePrompt = Boolean(db.prompts[`${scopeKey}:${activeDate}`])
  const dailyAutoPrompt = db.settings.schedule.dailyAutoPrompt
  const stylePreference = db.settings.schedule.stylePreference

  useEffect(() => {
    // The host scheduler owns today's personal prompt. Browsing older
    // pages must never start model requests or change the archive.
    if (activeDate !== todayStr || hasActivePrompt || !dailyAutoPrompt ||
        (window.__DSH_PLUGIN_BASE__ && scopeKey === 'personal')) {
      setPromptLoading(false)
      return
    }
    if (humanBook) {
      const text = sharedQuestion(scopeKey, activeDate)
      if (!store.getState().db.prompts[`${scopeKey}:${activeDate}`]) {
        store.setPrompt({ date: activeDate, scopeKey, text, history: [text], source: 'schedule', sharedRevision: 0 })
      }
      return
    }
    let cancelled = false
    setPromptLoading(true)
    dshAdapter
      .generateDailyPrompt({
        date: activeDate,
        monthTheme: monthThemeText,
        stylePreference,
        avoid: [],
      })
      .then((text) => {
        if (cancelled) return
        store.setPrompt({
          date: activeDate,
          scopeKey,
          text,
          source: 'ai',
          history: [text],
        })
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setPromptError(err instanceof Error ? err.message : 'AI 暂不可用')
      })
      .finally(() => {
        if (!cancelled) setPromptLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [activeDate, scopeKey, todayStr, humanBook, hasActivePrompt, dailyAutoPrompt, stylePreference, monthThemeText])

  const entriesByDate = useMemo(() => {
    const map = new Map<string, Entry[]>()
    for (const e of db.entries) {
      if (!e.date.startsWith(currentMonth)) continue
      const match = currentNotebook
        ? e.kind === 'collab' && e.notebookId === currentNotebook.id
        : e.kind === 'personal'
      if (!match) continue
      const arr = map.get(e.date) ?? []
      arr.push(e)
      map.set(e.date, arr)
    }
    for (const arr of map.values()) {
      arr.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    }
    return map
  }, [db.entries, currentMonth, currentNotebook])

  const allDatesInMonth = useMemo(
    () => Array.from({ length: totalDays }, (_, i) => `${currentMonth}-${pad(i + 1)}`),
    [currentMonth, totalDays],
  )

  const writtenDaysSet = useMemo(() => {
    const s = new Set<string>()
    for (const [d, list] of entriesByDate.entries()) {
      if (list.some((e) => e.body.trim().length > 0)) s.add(d)
    }
    return s
  }, [entriesByDate])

  const monthlyWords = useMemo(() => {
    let count = 0
    for (const list of entriesByDate.values()) {
      for (const entry of list) if (entry.countsTowardMine) count += entry.wordCount
    }
    return count
  }, [entriesByDate])

  const milestoneAtDate = useMemo(() => {
    const res = new Map<string, string>()
    let count = 0
    for (const d of allDatesInMonth) {
      if (writtenDaysSet.has(d)) {
        count += 1
        if (MILESTONE_NOTES[count]) {
          res.set(d, MILESTONE_NOTES[count])
        }
      }
    }
    return res
  }, [allDatesInMonth, writtenDaysSet])

  const pastAndTodayDates = allDatesInMonth.filter((d) => d <= todayStr)

  const handleMonthSwitch = (delta: number) => {
    const nextM = shiftMonth(currentMonth, delta)
    if (nextM > monthOf(todayStr)) return
    const targetDay = nextM === monthOf(todayStr) ? todayStr : `${nextM}-01`
    onSelectDate(targetDay)
  }

  const handleSaveMonthTheme = () => {
    themeRequest.current++
    setDraftingTheme(false)
    store.setMonthTheme({
      key: monthThemeKey,
      month: currentMonth,
      text: monthThemeInput.trim(),
      source: 'manual',
    })
    if (currentNotebook && monthThemeInput.trim()) {
      store.updateNotebook(currentNotebook.id, { theme: monthThemeInput.trim() })
    }
    setEditingMonthTheme(false)
  }

  const handleAiDraftMonthTheme = async () => {
    const request = ++themeRequest.current
    setDraftingTheme(true)
    try {
      const drafted = await dshAdapter.draftMonthTheme({
        month: currentMonth,
        stylePreference: db.settings.schedule.stylePreference,
        partnerName: currentNotebook?.partner.name,
      })
      if (request !== themeRequest.current) return
      setMonthThemeInput(drafted)
      store.setMonthTheme({
        key: monthThemeKey,
        month: currentMonth,
        text: drafted,
        source: 'ai',
      })
    } catch {
      if (request === themeRequest.current) setEditingMonthTheme(true)
    } finally {
      if (request === themeRequest.current) setDraftingTheme(false)
    }
  }

  const handleSwapPrompt = async (dateStr: string, hasExistingProse: boolean) => {
    const pKey = `${scopeKey}:${dateStr}`
    const cur = db.prompts[pKey]
    const request = ++swapRequest.current
    setPromptLoading(true)
    setPromptError(null)
    try {
      const nextText = await dshAdapter.generateDailyPrompt({
        date: dateStr,
        monthTheme: monthThemeText,
        stylePreference: db.settings.schedule.stylePreference,
        avoid: cur?.history.slice(-300) ?? [],
      })
      if (request !== swapRequest.current) return
      const latest = store.getState().db.prompts[pKey]
      if (latest !== cur && (humanBook || latest?.source !== 'schedule')) return
      if (hasExistingProse) {
        setCandidatePrompt(nextText)
      } else {
        store.setPrompt({
          date: dateStr,
          scopeKey,
          text: nextText,
          source: 'ai',
          history: [...(latest?.history ?? []), nextText],
        })
      }
    } catch (err) {
      if (request === swapRequest.current) setPromptError(err instanceof Error ? err.message : 'AI 暂不可用')
    } finally {
      if (request === swapRequest.current) setPromptLoading(false)
    }
  }

  const acceptCandidatePrompt = (dateStr: string) => {
    if (!candidatePrompt) return
    const pKey = `${scopeKey}:${dateStr}`
    const cur = db.prompts[pKey]
    store.setPrompt({
      date: dateStr,
      scopeKey,
      text: candidatePrompt,
      source: 'ai',
      history: [...(cur?.history ?? []), candidatePrompt],
    })
    setCandidatePrompt(null)
  }

  const activeDayEntries = entriesByDate.get(activeDate) ?? []
  const draftEntryId = currentNotebook
    ? `c-draft:${currentNotebook.id}:${activeDate}`
    : `p:${activeDate}`
  const activeDraftEntry = activeDayEntries.find((e) => e.id === draftEntryId)
  const committedCollabStream = currentNotebook
    ? activeDayEntries.filter((e) => e.id !== draftEntryId && e.body.trim().length > 0)
    : []

  const commitCollabDraftToStream = (body = activeDraftEntry?.body) => {
    if (!currentNotebook || !body?.trim()) return
    const pObj = db.prompts[`${scopeKey}:${activeDate}`]
    store.appendStreamEntry({
      notebookId: currentNotebook.id,
      date: activeDate,
      author: 'me',
      authorName: db.settings.penName,
      title: pObj?.text ?? '',
      body: body.trim(),
    })
    store.removeEntry(draftEntryId)
  }

  /** AI 同砚无需预览弹窗：直接请求并在月纸正文流中以打字机动效逐字落墨 */
  const handleDirectAiReply = async (mode: 'same-prompt' | 'respond-to-mine') => {
    if (!currentNotebook || currentNotebook.partner.type !== 'ai' || aiThinking) return
    const pObj = db.prompts[`${scopeKey}:${activeDate}`]
    const promptText = pObj?.text ?? ''
    const draftText = activeDraftEntry?.body.trim() ?? ''
    const myCombinedContent = [
      ...committedCollabStream.filter((e) => e.author === 'me').map((e) => e.body),
      draftText,
    ]
      .filter(Boolean)
      .join('\n\n')

    if (draftText) {
      commitCollabDraftToStream()
    }

    setAiThinking(true)
    setAiReplyErr(null)
    try {
      const replyText = await dshAdapter.generatePartnerReply({
        notebook: currentNotebook,
        mode: mode === 'respond-to-mine' && !myCombinedContent ? 'same-prompt' : mode,
        promptText,
        myContent: mode === 'respond-to-mine' ? myCombinedContent : '',
        penName: db.settings.penName,
      })
      const newEntryId = store.appendStreamEntry({
        notebookId: currentNotebook.id,
        date: activeDate,
        author: 'ai',
        authorName: currentNotebook.partner.name,
        title: promptText,
        body: replyText.trim(),
      })
      setTypingEntryId(newEntryId)
    } catch (err) {
      setAiReplyErr(err instanceof Error ? err.message : 'AI 同砚暂时无法回应，请稍后重试')
    } finally {
      setAiThinking(false)
    }
  }

  const promptActionsQuiet = editorTyping && !promptSlipHovered

  return (
    <div className={`write-shell-centered ${tocCollapsed ? 'toc-is-collapsed' : 'toc-is-open'}`}>
      {tocCollapsed && !focusMode && (
        <div className="outline-shortcuts">
          <button className="doc-outline-reopen" onClick={() => setTocCollapsed(false)}>
            <svg width="15" height="15" viewBox="0 0 16 16" stroke="currentColor" aria-hidden="true">
              <path d="M1 3h2m2 0h10M1 8h2m2 0h10M1 13h2m2 0h8" />
            </svg>
            目录
          </button>
          <span>{prettyMonthTitle(currentMonth)} · {chineseDayOrdinal(activeDate)}</span>
          <button className="rail-link" onClick={() => jumpTo(todayStr)}>回到今天</button>
        </div>
      )}
      {!tocCollapsed && !focusMode && (
        <button aria-label="关闭月卷目录" className="outline-scrim" onClick={() => setTocCollapsed(true)} />
      )}

      <AnimatePresence initial={false}>
        {!tocCollapsed && (
          <motion.aside
            key="doc-outline-rail"
            className="doc-outline-rail"
            aria-label="月卷目录"
            initial={{ opacity: 0, x: -12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -12 }}
            transition={{ duration: 0.2, ease: PAPER_EASE }}
          >
            <div className="doc-outline-head">
              <div className="doc-outline-month">
                <button
                  type="button"
                  className="rail-arrow"
                  aria-label="上个月"
                  onClick={() => handleMonthSwitch(-1)}
                >
                  <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true">
                    <path
                      d="M8.2 2.8L4.5 6.5L8.2 10.2"
                      stroke="currentColor"
                      strokeWidth="1.25"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
                <span className="doc-outline-month-text">{prettyMonthTitle(currentMonth)}</span>
                <button
                  type="button"
                  className="rail-arrow"
                  aria-label="下个月"
                  disabled={currentMonth >= monthOf(todayStr)}
                  onClick={() => handleMonthSwitch(1)}
                >
                  <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true">
                    <path
                      d="M4.8 2.8L8.5 6.5L4.8 10.2"
                      stroke="currentColor"
                      strokeWidth="1.25"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              </div>

              <button
                type="button"
                className="rail-link"
                title="收起左侧目录"
                onClick={() => setTocCollapsed(true)}
              >
                收起
              </button>
            </div>

            <div className="doc-outline-sub">
              {!editingMonthTheme ? (
                <div className="rail-theme-row">
                  <span className="doc-outline-theme" title="本月主题">
                    {monthThemeText || '未立月题'}
                  </span>
                  <button
                    type="button"
                    className="rail-link"
                    onClick={() => setEditingMonthTheme(true)}
                  >
                    拟题
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <input
                    className="underline-input"
                    style={{ fontSize: 13, padding: '3px 2px' }}
                    placeholder="本月主题…"
                    value={monthThemeInput}
                    onChange={(e) => setMonthThemeInput(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleSaveMonthTheme()}
                  />
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="rail-link"
                      disabled={draftingTheme}
                      onClick={handleAiDraftMonthTheme}
                    >
                      {draftingTheme ? '拟题中…' : 'AI'}
                    </button>
                    <button type="button" className="rail-link" onClick={handleSaveMonthTheme}>
                      保存
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="month-progress">
              <div><span>已写 <strong>{writtenDaysSet.size}</strong> / {totalDays} 天</span>
                <span>{currentNotebook ? '我写了 ' : ''}{monthlyWords.toLocaleString()} 字</span>
              </div>
              <progress value={writtenDaysSet.size} max={totalDays} aria-label="本卷有正文的天数" />
            </div>

            <nav
              className="doc-outline-list"
              aria-label="整月逐日刻度目录"
              onMouseLeave={() => setHoveredOutlineIdx(null)}
            >
              <button
                type="button"
                className={`doc-outline-item masthead-link ${
                  hoveredOutlineIdx === -1 ? 'dial-focus' : hoveredOutlineIdx === 0 ? 'dial-near' : ''
                }`}
                onMouseEnter={() => setHoveredOutlineIdx(-1)}
                onClick={() => {
                  if (window.matchMedia('(max-width: 860px)').matches) setTocCollapsed(true)
                  document.getElementById('sheet-masthead')?.scrollIntoView()
                }}
              >
                <span className="ruler-tick is-major" />
                <span className="outline-item-title">卷首 · {monthThemeText || '开卷'}</span>
              </button>

              {allDatesInMonth.map((d, dIdx) => {
                const dayNum = dIdx + 1
                const isMajor = dayNum === 1 || dayNum % 5 === 0
                const isFuture = d > todayStr
                const isToday = d === todayStr
                const isActive = d === activeDate
                const dayList = entriesByDate.get(d) ?? []
                const hasText = dayList.some((e) => e.body.trim().length > 0)
                const isBackfill = dayList.some((e) => e.isBackfill && e.body.trim().length > 0)
                const dist =
                  hoveredOutlineIdx === null ? 99 : Math.abs(hoveredOutlineIdx - dIdx)
                const dialClass =
                  dist === 0 ? 'dial-focus' : dist === 1 ? 'dial-near' : ''

                return (
                  <button
                    key={d}
                    type="button"
                    disabled={isFuture}
                    aria-current={isActive ? 'date' : undefined}
                    className={`doc-outline-item ${hasText ? 'written' : ''} ${
                      isActive ? 'active' : ''
                    } ${isFuture ? 'future' : ''} ${dialClass}`}
                    onMouseEnter={() => setHoveredOutlineIdx(dIdx)}
                    onClick={() => jumpTo(d)}
                  >
                    <span className={`ruler-tick ${isMajor ? 'is-major' : ''}`} />
                    <span className="outline-item-title">{shortDayOutline(d)}</span>
                    <span className="outline-item-tag">
                      {isToday
                        ? '今日'
                        : isFuture
                          ? ''
                          : hasText
                            ? isBackfill
                              ? '补'
                              : '✓'
                            : ''}
                    </span>
                  </button>
                )
              })}
            </nav>
            <button className="return-today" onClick={() => jumpTo(todayStr)}>
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
                <rect x="1.5" y="3" width="13" height="11" rx="2" />
                <path d="M5 1v4m6-4v4M2 7h12M6 10.5h4" />
              </svg>
              回到今天
            </button>
          </motion.aside>
        )}
      </AnimatePresence>

      {/* 居中一月一纸舞台 */}
      <section className="sheet-stage">
        <div style={{ width: '100%', display: 'flex', justifyContent: 'center' }}>
          <PageFade viewKey={`${currentMonth}:${scopeKey}`}>
            <article className="monthly-sheet" style={{ margin: '0 auto' }}>
              {/* 全局毛玻璃专注遮罩：覆盖顶栏、卷首与其余所有日期，唯独让当前输入小节浮于毛玻璃之上 */}
              <AnimatePresence>
                {focusMode && (
                  <motion.div
                    key="focus-frosted-veil"
                    className="focus-frosted-veil"
                    aria-label="点击空白处退出专注模式"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.44, ease: PAPER_EASE }}
                    onClick={onExitFocus}
                  />
                )}
              </AnimatePresence>

              {/* 月卷刊头 */}
              <header id="sheet-masthead" className="sheet-masthead">
                <div className="masthead-top">
                  <h1 className="masthead-title">
                    {prettyMonthTitle(currentMonth)}
                    {monthThemeText ? ` · ${monthThemeText}` : ''}
                  </h1>
                  {currentNotebook && (
                    <span className="collab-masthead-badge">
                      <span className="mini-monogram">{currentNotebook.partner.monogram}</span>
                      <span>与 {currentNotebook.partner.name} 共写</span>
                    </span>
                  )}
                </div>
                <div className="masthead-meta">
                  <span>
                    {currentNotebook
                      ? `${currentNotebook.name} · 执笔：${db.settings.penName} & ${currentNotebook.partner.name}`
                      : `${db.settings.penName} · 独写月卷`}
                  </span>
                  <button
                    type="button"
                    className="prompt-act-btn"
                    onClick={() => {
                      const md = exportMonthlySheetMarkdown(db, currentMonth, currentNotebook)
                      downloadText(`${db.settings.title}-${currentMonth}.md`, md)
                    }}
                  >
                    已落笔 {writtenDaysSet.size} / {totalDays} 日 · 导出此卷
                  </button>
                </div>
              </header>

              {/* 逐日连续铺展在同张纸上 */}
              {pastAndTodayDates.map((dateStr, idx) => {
                const isExpanded = dateStr === activeDate
                const isToday = dateStr === todayStr
                const isLastDay = idx === pastAndTodayDates.length - 1
                const dayList = entriesByDate.get(dateStr) ?? []
                const hasContent = dayList.some((e) => e.body.trim().length > 0)
                const totalDayWords = dayList.reduce((acc, e) => acc + e.wordCount, 0)
                const isBackfill = dayList.some((e) => e.isBackfill && e.body.trim().length > 0)
                const pKey = `${scopeKey}:${dateStr}`
                const promptObj = db.prompts[pKey]
                const milestoneText = milestoneAtDate.get(dateStr)

                if (!isExpanded) {
                  return (
                    <div key={dateStr}>
                      <section
                        id={`day-${dateStr}`}
                        className={`day-section ${hasContent ? 'past-written' : 'empty-day'} ${
                          isLastDay && !milestoneText ? 'is-last-day' : ''
                        }`}
                        onClick={() => {
                          if (hasContent) onSelectDate(dateStr)
                        }}
                      >
                        <div className="past-literary-head">
                          <div className="past-title-group">
                            <span className="past-ordinal">{chineseDayOrdinal(dateStr)}</span>
                            <span className="past-subdate">{chineseDateSub(dateStr)}</span>
                            {isToday && <span className="cinnabar-mark">· 今日</span>}
                            {isBackfill && <span className="backfill-mark">· 补记</span>}
                          </div>
                          {hasContent && (
                            <span className="past-day-meta">
                              <span className="past-edit-hint">展卷修订 · </span>
                              <span>{totalDayWords} 字</span>
                            </span>
                          )}
                        </div>

                        {!hasContent ? (
                          <button
                            type="button"
                            className="empty-day-trigger"
                            onClick={() => onSelectDate(dateStr)}
                          >
                            此日留白 · 点击{isToday ? '落笔' : '补记'}
                          </button>
                        ) : !currentNotebook ? (
                          <ManuscriptPreview
                            className="readonly-prose"
                            body={dayList[0]?.body ?? ''}
                          />
                        ) : (
                          <div
                            className="collab-stream"
                            style={{ marginBottom: 0, cursor: 'pointer' }}
                          >
                            {dayList
                              .filter((e) => e.body.trim().length > 0)
                              .map((seg) => (
                                <div
                                  key={seg.id}
                                  className={`stream-item ${
                                    seg.author !== 'me' ? 'from-partner' : ''
                                  }`}
                                >
                                  {seg.id.startsWith('mail:')
                                    ? <div className="stream-body" style={{ whiteSpace: 'pre-wrap' }}>{seg.body}</div>
                                    : <ManuscriptPreview className="stream-body" body={seg.body} />}
                                  <div className="stream-sig">
                                    <span>
                                      —{' '}
                                      {seg.author === 'me'
                                        ? db.settings.penName
                                        : seg.author === 'ai'
                                          ? `${currentNotebook.partner.name} · AI`
                                          : currentNotebook.partner.name}{' '}
                                      · {timeHHMM(seg.updatedAt)}
                                    </span>
                                    {seg.copiedFromEntryId && <span>由独写卷抄送</span>}
                                  </div>
                                </div>
                              ))}
                          </div>
                        )}
                      </section>
                      {milestoneText && <div className="milestone-ribbon">{milestoneText}</div>}
                    </div>
                  )
                }

                // 当前展开书写的小节
                const thisDraftId = currentNotebook
                  ? `c-draft:${currentNotebook.id}:${dateStr}`
                  : `p:${dateStr}`
                const currentDraftValue =
                  dayList.find((e) => e.id === thisDraftId)?.body ??
                  (!currentNotebook ? (dayList[0]?.body ?? '') : '')

                const partnerStreamEntries = currentNotebook
                  ? dayList.filter((e) => e.author !== 'me' && e.body.trim())
                  : []

                return (
                  <div key={dateStr}>
                    <motion.section
                      ref={showDay}
                      id={`day-${dateStr}`}
                      className={`day-section active-day ${
                        focusMode ? 'in-focus-spotlight' : ''
                      } ${isLastDay && !milestoneText ? 'is-last-day' : ''}`}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.24, ease: PAPER_EASE }}
                    >
                      {/* 非对称古典书眉刊头（去掉生硬英文 Day 03 与下拉框外壳） */}
                      <div className="active-literary-head">
                        <div>
                          <div className="active-overline">
                            <span>{chineseDateSub(dateStr)}</span>
                            <span className="cinnabar-mark">
                              {isToday ? ' · 今日' : ' · 补记展卷'}
                            </span>
                          </div>
                          <h2 className="active-ordinal-title">{chineseDayOrdinal(dateStr)}</h2>
                        </div>

                        {currentNotebook?.partner.type === 'human' && window.__DSH_PLUGIN_BASE__ &&
                          <CollabInboxControls key={currentNotebook.id} notebookId={currentNotebook.id} />}

                        {!currentNotebook &&
                          activeNotebooks.length > 0 &&
                          currentDraftValue.trim() && (
                            <div className="copy-ghost-wrap">
                              {copyToast ? (
                                <span style={{ fontSize: 12, color: 'var(--accent)' }}>
                                  {copyToast}
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  className="copy-ghost-trigger"
                                  onClick={() => setCopyMenuOpen((v) => !v)}
                                >
                                  抄送同砚 ▾
                                </button>
                              )}

                              <AnimatePresence>
                                {copyMenuOpen && (
                                  <motion.div
                                    className="partner-menu-pop"
                                    initial={{ opacity: 0, y: -4 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={{ opacity: 0, y: -4 }}
                                    transition={{ duration: 0.16, ease: PAPER_EASE }}
                                  >
                                    {activeNotebooks.map((nb) => (
                                      <button
                                        key={nb.id}
                                        type="button"
                                        className="partner-menu-item"
                                        onClick={() => {
                                          setCopyMenuOpen(false)
                                          const ok = store.copyPersonalToNotebook(dateStr, nb.id)
                                          if (ok) {
                                            setCopyToast(`已抄送至「${nb.partner.name}」`)
                                            setTimeout(() => setCopyToast(null), 3500)
                                          }
                                        }}
                                      >
                                        <span>抄送给 {nb.partner.name}</span>
                                      </button>
                                    ))}
                                  </motion.div>
                                )}
                              </AnimatePresence>
                            </div>
                          )}
                      </div>

                      {/* 无框诗笺题记（去除方框与灰底，改用朱砂细竖线书卷题引排版） */}
                      {promptObj?.collapsed ? (
                        <div className="epigraph-collapsed">
                          <button
                            type="button"
                            className="prompt-act-btn"
                            onClick={() => store.setPrompt({ ...promptObj, collapsed: false })}
                          >
                            + 展读今日题引
                          </button>
                        </div>
                      ) : (
                        <div
                          className="epigraph-block"
                          onMouseEnter={() => {
                            setPromptSlipHovered(true)
                            setEditorTyping(false)
                          }}
                          onMouseLeave={() => setPromptSlipHovered(false)}
                        >
                          {editingPromptDate === dateStr ? (
                            <div className="epigraph-edit-wrap">
                              <input
                                className="underline-input"
                                autoFocus
                                placeholder="写下今日题引（留空即为自由落笔）…"
                                value={promptInput}
                                onChange={(e) => setPromptInput(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    store.setPrompt({
                                      date: dateStr,
                                      scopeKey,
                                      text: promptInput.trim(),
                                      source: 'manual',
                                      history: [
                                        ...(promptObj?.history ?? []),
                                        promptInput.trim(),
                                      ].filter(Boolean),
                                    })
                                    setEditingPromptDate(null)
                                  }
                                }}
                              />
                              <div style={{ display: 'flex', gap: 12, marginTop: 8 }}>
                                <button
                                  type="button"
                                  className="prompt-act-btn"
                                  style={{ color: 'var(--accent)' }}
                                  onClick={() => {
                                    store.setPrompt({
                                      date: dateStr,
                                      scopeKey,
                                      text: promptInput.trim(),
                                      source: 'manual',
                                      history: [
                                        ...(promptObj?.history ?? []),
                                        promptInput.trim(),
                                      ].filter(Boolean),
                                    })
                                    setEditingPromptDate(null)
                                  }}
                                >
                                  落定
                                </button>
                                <button
                                  type="button"
                                  className="prompt-act-btn"
                                  onClick={() => setEditingPromptDate(null)}
                                >
                                  取消
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <AnimatePresence mode="wait" initial={false}>
                                <motion.div
                                  key={promptLoading ? 'loading' : promptObj?.text || 'empty'}
                                  className="epigraph-text"
                                  initial={{ opacity: 0, y: 2 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  exit={{ opacity: 0 }}
                                  transition={{ duration: 0.2, ease: PAPER_EASE }}
                                >
                                  {promptLoading
                                    ? '正在由 DSH 拟定今日题引…'
                                    : promptObj?.text || '今日未设题引，可随心落笔。'}
                                </motion.div>
                              </AnimatePresence>

                              {promptError && (
                                <div style={{ marginTop: 4, fontSize: 12, color: 'var(--danger)' }}>
                                  {promptError}（不影响本地写作与保存）
                                </div>
                              )}

                              <div
                                className={`epigraph-actions ${
                                  promptActionsQuiet ? 'is-quiet' : ''
                                }`}
                              >
                                <button
                                  type="button"
                                  className="prompt-act-btn"
                                  onClick={() => {
                                    setPromptInput(promptObj?.text ?? '')
                                    setEditingPromptDate(dateStr)
                                  }}
                                >
                                  {promptError ? '手拟题引' : '改题'}
                                </button>
                                <span>·</span>
                                <button
                                  type="button"
                                  className="prompt-act-btn"
                                  disabled={promptLoading}
                                  onClick={() =>
                                    handleSwapPrompt(
                                      dateStr,
                                      Boolean(
                                        currentDraftValue.trim() ||
                                          committedCollabStream.length > 0,
                                      ),
                                    )
                                  }
                                >
                                  {promptError ? '重试' : promptObj ? '换一题' : 'AI 拟题'}
                                </button>
                                {promptObj && promptObj.history.length > 1 && (
                                  <>
                                    <span>·</span>
                                    <button
                                      type="button"
                                      className="prompt-act-btn"
                                      onClick={() => setShowHistory((v) => !v)}
                                    >
                                      旧题 ({promptObj.history.length})
                                    </button>
                                  </>
                                )}
                                <span>·</span>
                                <button
                                  type="button"
                                  className="prompt-act-btn"
                                  onClick={() =>
                                    store.setPrompt({
                                      date: dateStr,
                                      scopeKey,
                                      text: promptObj?.text ?? '',
                                      source: promptObj?.source ?? 'manual',
                                      collapsed: true,
                                      history: promptObj?.history ?? [],
                                    })
                                  }
                                >
                                  隐去题引
                                </button>
                              </div>

                              {humanBook && <small>改题或换题后，寄出下一封共写信时同步给同砚。</small>}
                              <SmoothCollapse show={Boolean(candidatePrompt)}>
                                <div className="prompt-candidate-box">
                                  <span
                                    style={{ fontFamily: 'var(--font-literary)', fontSize: 14.5 }}
                                  >
                                    新拟：「{candidatePrompt}」
                                  </span>
                                  <div style={{ display: 'flex', gap: 10, flexShrink: 0 }}>
                                    <button
                                      type="button"
                                      className="prompt-act-btn"
                                      style={{ color: 'var(--accent)' }}
                                      onClick={() => acceptCandidatePrompt(dateStr)}
                                    >
                                      采纳此题
                                    </button>
                                    <button
                                      type="button"
                                      className="prompt-act-btn"
                                      onClick={() => setCandidatePrompt(null)}
                                    >
                                      仍用旧题
                                    </button>
                                  </div>
                                </div>
                              </SmoothCollapse>

                              <SmoothCollapse
                                show={Boolean(
                                  showHistory && promptObj && promptObj.history.length > 1,
                                )}
                              >
                                <div
                                  style={{
                                    marginTop: 8,
                                    paddingTop: 8,
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: 5,
                                  }}
                                >
                                  {(promptObj?.history ?? []).map((h, hIdx) => (
                                    <button
                                      key={`${hIdx}-${h}`}
                                      type="button"
                                      className="prompt-act-btn"
                                      style={{ textAlign: 'left' }}
                                      onClick={() => {
                                        if (!promptObj) return
                                        store.setPrompt({ ...promptObj, text: h })
                                        setShowHistory(false)
                                      }}
                                    >
                                      {hIdx + 1}. {h}
                                    </button>
                                  ))}
                                </div>
                              </SmoothCollapse>
                            </>
                          )}
                        </div>
                      )}

                      {/* 同砚共写正文流（含 AI 同砚逐字落墨打字机动效与构思中状态） */}
                      {currentNotebook && (committedCollabStream.length > 0 || aiThinking) && (
                        <div className="collab-stream">
                          <AnimatePresence initial={false}>
                            {committedCollabStream.map((seg) => (
                              <motion.div
                                key={seg.id}
                                initial={{ opacity: 0, height: 0, y: 6 }}
                                animate={{ opacity: 1, height: 'auto', y: 0 }}
                                exit={{ opacity: 0, height: 0 }}
                                transition={{ duration: 0.25, ease: PAPER_EASE }}
                                style={{ overflow: 'hidden' }}
                              >
                                <div
                                  className={`stream-item ${
                                    seg.author !== 'me' ? 'from-partner' : ''
                                  }`}
                                >
                                  {seg.id.startsWith('mail:') ? (
                                    <div className="stream-body" style={{ whiteSpace: 'pre-wrap' }}>{seg.body}</div>
                                  ) : typingEntryId === seg.id ? (
                                    <TypewriterProse
                                      text={seg.body}
                                      onDone={() =>
                                        setTypingEntryId((cur) => (cur === seg.id ? null : cur))
                                      }
                                    />
                                  ) : (
                                    <ManuscriptPreview className="stream-body" body={seg.body} />
                                  )}
                                  <div className="stream-sig">
                                    <span>
                                      —{' '}
                                      {seg.author === 'me'
                                        ? db.settings.penName
                                        : seg.author === 'ai'
                                          ? `${currentNotebook.partner.name} · AI`
                                          : currentNotebook.partner.name}{' '}
                                      · {timeHHMM(seg.updatedAt)}
                                    </span>
                                    {seg.copiedFromEntryId && (
                                      <span>由独写卷抄送（独立副本）</span>
                                    )}
                                  </div>
                                </div>
                              </motion.div>
                            ))}

                            {aiThinking && currentNotebook.partner.type === 'ai' && (
                              <motion.div
                                key="ai-thinking-slip"
                                initial={{ opacity: 0, height: 0, y: 6 }}
                                animate={{ opacity: 1, height: 'auto', y: 0 }}
                                exit={{ opacity: 0, height: 0 }}
                                transition={{ duration: 0.24, ease: PAPER_EASE }}
                                style={{ overflow: 'hidden' }}
                              >
                                <div className="stream-item from-partner ai-thinking-item">
                                  <div className="stream-body" style={{ color: 'var(--graphite)' }}>
                                    {currentNotebook.partner.name} 正在研墨回信
                                    <span className="ink-caret" aria-hidden="true" />
                                  </div>
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      )}

                      {/* 统一的极简工具栏 + 正文书写区 */}
                      <LiteraryEditor
                        docKey={`${scopeKey}:${dateStr}:${committedCollabStream.length}`}
                        value={currentDraftValue}
                        onTypingChange={setEditorTyping}
                        onFocusChange={onEditorFocusChange}
                        placeholder={
                          currentNotebook
                            ? `写下今日与 ${currentNotebook.partner.name} 共写的段落，写好后点击下方发送…`
                            : '在此落笔，写给自己的一页…'
                        }
                        saveStatus={saveStatus}
                        onChange={(md) =>
                          store.upsertDraftEntry({
                            id: thisDraftId,
                            kind: currentNotebook ? 'collab' : 'personal',
                            notebookId: currentNotebook?.id,
                            date: dateStr,
                            title: promptObj?.text ?? '',
                            body: md,
                          })
                        }
                      />

                      {/* 同砚共写专属底部动作栏 */}
                      {currentNotebook && (
                        <div className="collab-dock">
                          <div className="collab-dock-left">
                            {currentNotebook.partner.type === 'human' ? (
                              <>
                                <button
                                  type="button"
                                  className="btn primary"
                                  onClick={() => setSendModalOpen(true)}
                                >
                                  寄给 {currentNotebook.partner.name}
                                </button>
                                <button
                                  type="button"
                                  className="btn"
                                  onClick={() => setReceiveModalOpen(true)}
                                >
                                  粘贴回信
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="btn primary"
                                  disabled={aiThinking}
                                  onClick={() =>
                                    void handleDirectAiReply(
                                      currentDraftValue.trim() ||
                                        committedCollabStream.some((e) => e.author === 'me')
                                        ? 'respond-to-mine'
                                        : 'same-prompt',
                                    )
                                  }
                                >
                                  {aiThinking
                                    ? `${currentNotebook.partner.name} 正在落笔…`
                                    : `请 ${currentNotebook.partner.name} 回信`}
                                </button>
                                {(currentDraftValue.trim() ||
                                  committedCollabStream.some((e) => e.author === 'me')) && (
                                  <button
                                    type="button"
                                    className="btn"
                                    disabled={aiThinking}
                                    onClick={() => void handleDirectAiReply('same-prompt')}
                                  >
                                    同题另写一篇
                                  </button>
                                )}
                                {aiReplyErr && (
                                  <span style={{ fontSize: 12, color: 'var(--danger)' }}>
                                    {aiReplyErr}
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                          <span style={{ fontSize: 12, color: 'var(--graphite)' }}>
                            寄出与收录均直接追加于本页正文流
                          </span>
                        </div>
                      )}

                      <AnimatePresence>
                        {currentNotebook &&
                          currentNotebook.partner.type === 'human' &&
                          sendModalOpen && (
                            <SendMailModal
                              notebook={currentNotebook}
                              date={dateStr}
                              draftBody={currentDraftValue}
                              onCommitAndClearDraft={commitCollabDraftToStream}
                              onClose={() => setSendModalOpen(false)}
                            />
                          )}
                      </AnimatePresence>

                      <AnimatePresence>
                        {currentNotebook &&
                          currentNotebook.partner.type === 'human' &&
                          receiveModalOpen && (
                            <ReceiveReplyModal
                              notebook={currentNotebook}
                              defaultDate={dateStr}
                              promptText={promptObj?.text ?? ''}
                              existingPartnerEntries={partnerStreamEntries}
                              onClose={() => setReceiveModalOpen(false)}
                            />
                          )}
                      </AnimatePresence>
                    </motion.section>
                    {milestoneText && <div className="milestone-ribbon">{milestoneText}</div>}
                  </div>
                )
              })}
            </article>
          </PageFade>
        </div>
      </section>
    </div>
  )
}
