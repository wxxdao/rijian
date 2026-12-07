import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { PAPER_EASE } from '../components/MotionPrimitives'
import { useStore } from '../data/store'
import type { Entry } from '../data/types'
import {
  addDays,
  dayHeading,
  daysInMonth,
  monthOf,
  pad,
  parseDate,
  prettyMonthTitle,
  shiftMonth,
  today,
} from '../data/util'

export interface RecordsViewProps {
  readonly onOpenEntry: (entry: Entry) => void
}

interface HoveredHeatInfo {
  readonly date: string
  readonly words: number
  readonly backfill: boolean
  readonly snippet: string
  readonly x: number
  readonly y: number
}

function heatLevel(words: number): 0 | 1 | 2 | 3 | 4 {
  if (words <= 0) return 0
  if (words < 120) return 1
  if (words < 300) return 2
  if (words < 600) return 3
  return 4
}

const WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'] as const

export function RecordsView({ onOpenEntry }: RecordsViewProps) {
  const { db } = useStore()
  const todayStr = today()
  const currentMonthStr = monthOf(todayStr)
  const [scope, setScope] = useState<'all' | 'personal' | 'collab'>('all')
  const [partnerFilter, setPartnerFilter] = useState<string>('all')
  const [selectedDate, setSelectedDate] = useState<string>(todayStr)
  const [heatRange, setHeatRange] = useState<'month' | 'year'>('month')
  const [heatMonth, setHeatMonth] = useState<string>(currentMonthStr)
  const [hoveredCell, setHoveredCell] = useState<HoveredHeatInfo | null>(null)
  const [isDraggingHeat, setIsDraggingHeat] = useState(false)
  const cardRef = useRef<HTMLElement | null>(null)
  const heatmapScrollRef = useRef<HTMLDivElement | null>(null)
  const dragStateRef = useRef<{
    active: boolean
    moved: boolean
    startX: number
    startScrollLeft: number
  }>({ active: false, moved: false, startX: 0, startScrollLeft: 0 })

  useEffect(() => {
    if (heatRange !== 'year') return
    const el = heatmapScrollRef.current
    if (el) {
      el.scrollLeft = el.scrollWidth
    }
  }, [heatRange])

  const filteredEntries = useMemo(() => {
    return db.entries.filter((e) => {
      if (!e.body.trim()) return false
      if (scope === 'personal' && e.kind !== 'personal') return false
      if (scope === 'collab' && e.kind !== 'collab') return false
      if (partnerFilter !== 'all' && e.notebookId !== partnerFilter) return false
      return true
    })
  }, [db.entries, scope, partnerFilter])

  const myWordsByDate = useMemo(() => {
    const map = new Map<string, { words: number; backfill: boolean; snippet: string }>()
    for (const e of filteredEntries) {
      const cleanLine = e.body.replace(/[#>*_`~-]/g, '').replace(/\s+/g, ' ').trim()
      const prev = map.get(e.date) ?? { words: 0, backfill: false, snippet: '' }
      map.set(e.date, {
        words: prev.words + (e.countsTowardMine ? e.wordCount : 0),
        backfill: prev.backfill || (e.countsTowardMine && e.isBackfill),
        snippet: prev.snippet || cleanLine.slice(0, 34),
      })
    }
    return map
  }, [filteredEntries])

  const calendarCells = useMemo(() => {
    const end = parseDate(todayStr)
    const endDow = end.getDay()
    const total = 52 * 7 + endDow + 1
    const startStr = addDays(todayStr, -(total - 1))
    const list: string[] = []
    for (let i = 0; i < total; i++) {
      list.push(addDays(startStr, i))
    }
    return list
  }, [todayStr])

  // 月度日历网格（7列，含月初空白占位，无横向滑轨）
  const monthGridCells = useMemo(() => {
    const firstDate = `${heatMonth}-01`
    const startDow = parseDate(firstDate).getDay()
    const total = daysInMonth(heatMonth)
    const cells: (string | null)[] = []
    for (let i = 0; i < startDow; i++) cells.push(null)
    for (let d = 1; d <= total; d++) cells.push(`${heatMonth}-${pad(d)}`)
    return cells
  }, [heatMonth])

  const openHoverCard = (d: string, target: HTMLElement) => {
    const box = cardRef.current?.getBoundingClientRect()
    const cellRect = target.getBoundingClientRect()
    if (!box) return
    const stat = myWordsByDate.get(d)
    const words = stat?.words ?? 0
    const rawX = cellRect.left - box.left + cellRect.width / 2
    const clampedX = Math.max(115, Math.min(box.width - 115, rawX))
    const rawY = cellRect.top - box.top - 8
    setHoveredCell({
      date: d,
      words,
      backfill: Boolean(stat?.backfill),
      snippet: stat?.snippet ?? '',
      x: clampedX,
      y: rawY,
    })
  }

  const totalMyWords = useMemo(() => {
    let sum = 0
    for (const v of myWordsByDate.values()) sum += v.words
    return sum
  }, [myWordsByDate])

  const activeMyDaysCount = useMemo(() => {
    let cnt = 0
    for (const v of myWordsByDate.values()) {
      if (v.words > 0) cnt += 1
    }
    return cnt
  }, [myWordsByDate])

  const streakDays = useMemo(() => {
    let count = 0
    let cursor = todayStr
    while ((myWordsByDate.get(cursor)?.words ?? 0) > 0) {
      count += 1
      cursor = addDays(cursor, -1)
    }
    return count
  }, [myWordsByDate, todayStr])

  const selectedDayEntries = useMemo(
    () =>
      filteredEntries
        .filter((e) => e.date === selectedDate)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [filteredEntries, selectedDate],
  )

  const recentArchive = useMemo(
    () =>
      [...filteredEntries]
        .sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 20),
    [filteredEntries],
  )

  const notebookName = (nbId?: string): string =>
    db.notebooks.find((n) => n.id === nbId)?.partner.name ?? '同砚'

  const tabTitle = db.settings.navLabels.records || '岁时'

  return (
    <div className="column-page">
      <header className="page-head">
        <div>
          <h1 className="page-title">{tabTitle}</h1>
          <p className="page-sub">
            连笔 {streakDays} 日 · 累计 {activeMyDaysCount} 日 · {totalMyWords.toLocaleString()} 字
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div className="segmented">
            <button
              type="button"
              className={scope === 'all' ? 'on' : ''}
              onClick={() => setScope('all')}
            >
              全部
            </button>
            <button
              type="button"
              className={scope === 'personal' ? 'on' : ''}
              onClick={() => setScope('personal')}
            >
              独写
            </button>
            <button
              type="button"
              className={scope === 'collab' ? 'on' : ''}
              onClick={() => setScope('collab')}
            >
              {db.settings.navLabels.partners || '同砚'}
            </button>
          </div>

          {scope !== 'personal' && db.notebooks.length > 0 && (
            <select
              className="literary-select"
              value={partnerFilter}
              onChange={(e) => setPartnerFilter(e.target.value)}
              aria-label="筛选同砚"
            >
              <option value="all">全部{db.settings.navLabels.partners || '同砚'}</option>
              {db.notebooks.map((nb) => (
                <option key={nb.id} value={nb.id}>
                  {nb.partner.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </header>

      {/* 岁时热力图：月度（无滑轨）与完整全年（可横向拖动）切换 */}
      <section
        ref={cardRef}
        className="heatmap-card"
        aria-label="执笔热力图"
        style={{ position: 'relative' }}
        onMouseLeave={() => {
          setHoveredCell(null)
          if (dragStateRef.current.active) {
            dragStateRef.current.active = false
            setIsDraggingHeat(false)
          }
        }}
      >
        <div className="heatmap-card-head">
          <div className="heatmap-head-left">
            <div className="segmented compact" role="tablist" aria-label="热力图范围">
              <button
                type="button"
                role="tab"
                aria-selected={heatRange === 'month'}
                className={heatRange === 'month' ? 'on' : ''}
                onClick={() => {
                  setHoveredCell(null)
                  setHeatRange('month')
                }}
              >
                月度
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={heatRange === 'year'}
                className={heatRange === 'year' ? 'on' : ''}
                onClick={() => {
                  setHoveredCell(null)
                  setHeatRange('year')
                }}
              >
                完整
              </button>
            </div>

            {heatRange === 'month' ? (
              <div className="heatmap-month-nav">
                <button
                  type="button"
                  className="rail-arrow"
                  aria-label="上个月"
                  onClick={() => {
                    setHoveredCell(null)
                    setHeatMonth((m) => shiftMonth(m, -1))
                  }}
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
                <span className="doc-outline-month-text">{prettyMonthTitle(heatMonth)}</span>
                <button
                  type="button"
                  className="rail-arrow"
                  aria-label="下个月"
                  disabled={heatMonth >= currentMonthStr}
                  onClick={() => {
                    setHoveredCell(null)
                    setHeatMonth((m) => shiftMonth(m, 1))
                  }}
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
            ) : (
              <span style={{ fontSize: 12.5, color: 'var(--graphite)' }}>近十二个月</span>
            )}
          </div>

          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--graphite)' }}>
            <span>少</span>
            {[0, 1, 2, 3, 4].map((lv) => (
              <span
                key={lv}
                className={`heat-cell lv-${lv}`}
                style={{ display: 'inline-block' }}
              />
            ))}
            <span>多</span>
          </span>
        </div>

        {heatRange === 'month' ? (
          <div className="month-heat-wrap">
            <div className="month-heat-weekdays">
              {WEEKDAY_LABELS.map((w) => (
                <span key={w}>{w}</span>
              ))}
            </div>
            <div className="month-heat-grid">
              {monthGridCells.map((d, idx) => {
                if (!d) {
                  return <div key={`empty-${idx}`} className="month-heat-empty" aria-hidden="true" />
                }
                const isFuture = d > todayStr
                const stat = myWordsByDate.get(d)
                const words = stat?.words ?? 0
                const lv = isFuture ? 0 : heatLevel(words)
                const dayNum = Number(d.slice(8, 10))
                return (
                  <button
                    key={d}
                    type="button"
                    disabled={isFuture}
                    aria-label={`${d} 亲笔 ${words} 字`}
                    className={`month-heat-cell lv-${lv} ${selectedDate === d ? 'selected' : ''} ${
                      stat?.backfill ? 'backfill' : ''
                    } ${isFuture ? 'is-future' : ''}`}
                    onMouseEnter={(e) => {
                      if (!isFuture) openHoverCard(d, e.currentTarget)
                    }}
                    onClick={() => {
                      if (!isFuture) setSelectedDate(d)
                    }}
                  >
                    <span>{dayNum}</span>
                  </button>
                )
              })}
            </div>
          </div>
        ) : (
          <div
            ref={heatmapScrollRef}
            className={`heatmap-scroll is-draggable ${isDraggingHeat ? 'is-dragging' : ''}`}
            onMouseDown={(e) => {
              const el = heatmapScrollRef.current
              if (!el) return
              dragStateRef.current = {
                active: true,
                moved: false,
                startX: e.clientX,
                startScrollLeft: el.scrollLeft,
              }
              setIsDraggingHeat(true)
            }}
            onMouseMove={(e) => {
              const drag = dragStateRef.current
              const el = heatmapScrollRef.current
              if (!drag.active || !el) return
              const dx = e.clientX - drag.startX
              if (Math.abs(dx) > 4) {
                drag.moved = true
                setHoveredCell(null)
              }
              el.scrollLeft = drag.startScrollLeft - dx
            }}
            onMouseUp={() => {
              dragStateRef.current.active = false
              setIsDraggingHeat(false)
            }}
          >
            <div className="heatmap-grid">
              {calendarCells.map((d) => {
                const stat = myWordsByDate.get(d)
                const words = stat?.words ?? 0
                const lv = heatLevel(words)
                return (
                  <button
                    key={d}
                    type="button"
                    aria-label={`${d} 亲笔 ${words} 字`}
                    className={`heat-cell lv-${lv} ${selectedDate === d ? 'selected' : ''} ${
                      stat?.backfill ? 'backfill' : ''
                    }`}
                    onMouseEnter={(e) => {
                      if (!dragStateRef.current.active) {
                        openHoverCard(d, e.currentTarget)
                      }
                    }}
                    onClick={() => {
                      if (dragStateRef.current.moved) {
                        dragStateRef.current.moved = false
                        return
                      }
                      setSelectedDate(d)
                    }}
                  />
                )
              })}
            </div>
          </div>
        )}

        <AnimatePresence>
          {hoveredCell && (
            <motion.div
              key={hoveredCell.date}
              className="heat-float-card"
              style={{ left: hoveredCell.x, top: hoveredCell.y }}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 2 }}
              transition={{ duration: 0.16, ease: PAPER_EASE }}
            >
              <div className="heat-float-date">{dayHeading(hoveredCell.date)}</div>
              <div className="heat-float-stat">
                <span>
                  {hoveredCell.words > 0 ? `亲笔 ${hoveredCell.words} 字` : '此日留白'}
                </span>
                {hoveredCell.backfill && <span className="badge-subtle">补写</span>}
              </div>
              {hoveredCell.snippet && (
                <div className="heat-float-snippet">
                  「{hoveredCell.snippet}
                  {hoveredCell.snippet.length >= 34 ? '…' : ''}」
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      {/* 选中日期手稿面板 */}
      <section className="section-block">
        <h2 className="section-label">{dayHeading(selectedDate)} · 当日手稿</h2>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={selectedDate}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: PAPER_EASE }}
          >
            {selectedDayEntries.length === 0 ? (
              <p style={{ color: 'var(--graphite)', fontFamily: 'var(--font-literary)' }}>
                这一日留白未写。
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {selectedDayEntries.map((entry) => {
                  const kindLabel =
                    entry.kind === 'personal'
                      ? '独写卷'
                      : `与 ${notebookName(entry.notebookId)} 共写（${
                          entry.author === 'me'
                            ? db.settings.penName
                            : entry.author === 'ai'
                              ? `${notebookName(entry.notebookId)} · AI`
                              : notebookName(entry.notebookId)
                        }）`
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      className="partner-card hover-lift-card"
                      style={{ textAlign: 'left', padding: '14px 18px' }}
                      onClick={() => onOpenEntry(entry)}
                    >
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontFamily: 'var(--font-literary)', fontSize: 15.5 }}>
                            {kindLabel}
                          </span>
                          {entry.isBackfill && <span className="badge-subtle">补写</span>}
                          {!entry.countsTowardMine && (
                            <span className="badge-subtle">不计个人字数</span>
                          )}
                        </div>
                        <div className="partner-meta" style={{ marginTop: 6 }}>
                          {entry.body.replace(/\s+/g, ' ').slice(0, 76)}
                          {entry.body.length > 76 ? '…' : ''}
                        </div>
                      </div>
                      <span style={{ fontSize: 12.5, color: 'var(--accent)', flexShrink: 0 }}>
                        {entry.wordCount} 字 · 展卷 →
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </section>

      {/* 近期归档名录 */}
      <section className="section-block">
        <h2 className="section-label">近期卷帙归档</h2>
        {recentArchive.length === 0 ? (
          <p style={{ color: 'var(--graphite)' }}>尚无记录，从今天开始落笔吧。</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {recentArchive.map((e) => (
              <button
                key={e.id}
                type="button"
                className="archive-row-btn"
                onClick={() => onOpenEntry(e)}
              >
                <div style={{ minWidth: 0 }}>
                  <span
                    style={{
                      fontFamily: 'var(--font-literary)',
                      marginRight: 12,
                      color: 'var(--ink)',
                    }}
                  >
                    {e.date}
                  </span>
                  <span style={{ fontSize: 12.5, color: 'var(--accent)', marginRight: 10 }}>
                    {e.kind === 'personal' ? '独写' : `共写 · ${notebookName(e.notebookId)}`}
                  </span>
                  <span style={{ fontSize: 13, color: 'var(--graphite)' }}>
                    {e.body.replace(/\s+/g, ' ').slice(0, 42)}…
                  </span>
                </div>
                <span className="archive-row-right">
                  <span>{e.wordCount} 字</span>
                  <span className="archive-open-hint">展卷 →</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
