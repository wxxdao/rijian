import { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { PAPER_EASE, SmoothCollapse } from '../components/MotionPrimitives'
import { DEFAULT_CUSTOM_PALETTE, STATIONERY_PRESETS } from '../data/seed'
import { store, useStore } from '../data/store'
import { monthOf, prettyMonthTitle, shiftMonth, today } from '../data/util'
import { dshAdapter } from '../services/dshAdapter'

export interface ThemesViewProps {
  readonly onApplyPromptAndOpenDate: (date: string, scopeKey: string) => void
}

export function ThemesView({ onApplyPromptAndOpenDate }: ThemesViewProps) {
  const { db } = useStore()
  const todayStr = today()
  const curMonth = monthOf(todayStr)
  const prevMonth = shiftMonth(curMonth, -1)
  const nextMonth = shiftMonth(curMonth, 1)

  const activeNotebooks = db.notebooks.filter((n) => !n.archived)
  const [scopeKey, setScopeKey] = useState<string>('personal')
  const [editingMonth, setEditingMonth] = useState<string | null>(null)
  const [monthInput, setMonthInput] = useState('')
  const [draftingMonth, setDraftingMonth] = useState<string | null>(null)

  // 题签匣状态
  const [newSlipText, setNewSlipText] = useState('')
  const [aiSlipLoading, setAiSlipLoading] = useState(false)
  const [schedulingSlipId, setSchedulingSlipId] = useState<string | null>(null)
  const [scheduleDate, setScheduleDate] = useState<string>(todayStr)
  const [toast, setToast] = useState<string | null>(null)

  // 自调纸墨状态
  const currentCustom = db.settings.customPalette ?? DEFAULT_CUSTOM_PALETTE
  const [mixName, setMixName] = useState(currentCustom.name || '自调素笺')
  const [mixFrame, setMixFrame] = useState(currentCustom.frame)
  const [mixPaper, setMixPaper] = useState(currentCustom.paper)
  const [mixInk, setMixInk] = useState(currentCustom.ink)
  const [mixAccent, setMixAccent] = useState(currentCustom.accent)

  const notify = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 3200)
  }

  const selectedNb = activeNotebooks.find((n) => n.id === scopeKey) ?? null

  const getMonthThemeLabel = (m: string): string => {
    const t = db.monthThemes[`${scopeKey}:${m}`]?.text
    if (t) return t
    if (m === curMonth && selectedNb?.theme) return selectedNb.theme
    return ''
  }

  const countMonthEntries = (m: string): number =>
    db.entries.filter((e) => {
      if (!e.date.startsWith(m) || !e.body.trim()) return false
      return scopeKey === 'personal'
        ? e.kind === 'personal'
        : e.kind === 'collab' && e.notebookId === scopeKey
    }).length

  const handleSaveMonthTheme = (m: string) => {
    store.setMonthTheme({
      key: `${scopeKey}:${m}`,
      month: m,
      text: monthInput.trim(),
      source: 'manual',
    })
    if (m === curMonth && selectedNb && monthInput.trim()) {
      store.updateNotebook(selectedNb.id, { theme: monthInput.trim() })
    }
    setEditingMonth(null)
    notify(`已更新 ${prettyMonthTitle(m)} 主题`)
  }

  const handleAiDraftMonth = async (m: string) => {
    setDraftingMonth(m)
    try {
      const drafted = await dshAdapter.draftMonthTheme({
        month: m,
        stylePreference: db.settings.schedule.stylePreference,
        partnerName: selectedNb?.partner.name,
      })
      store.setMonthTheme({
        key: `${scopeKey}:${m}`,
        month: m,
        text: drafted,
        source: 'ai',
      })
      notify(`DSH AI 已为 ${prettyMonthTitle(m)} 拟题：「${drafted}」`)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'AI 暂不可用，可点击卡片手动拟题')
    } finally {
      setDraftingMonth(null)
    }
  }

  const handleAddManualSlip = () => {
    if (!newSlipText.trim()) return
    store.addSavedPrompt(newSlipText.trim(), 'manual')
    setNewSlipText('')
    notify('已收入题签匣')
  }

  const handleAiAddSlip = async () => {
    setAiSlipLoading(true)
    try {
      const curTheme = getMonthThemeLabel(curMonth)
      const existing = (db.savedPrompts ?? []).map((x) => x.text)
      const generated = await dshAdapter.generateDailyPrompt({
        date: todayStr,
        monthTheme: curTheme,
        stylePreference: db.settings.schedule.stylePreference,
        avoid: existing.slice(0, 300),
      })
      store.addSavedPrompt(generated, 'ai')
      notify('已由 DSH AI 拟出新题并收入匣中')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'AI 暂不可用')
    } finally {
      setAiSlipLoading(false)
    }
  }

  const assignSlipToDate = (text: string, targetDate: string, jumpAfter = false) => {
    const existing = db.prompts[`${scopeKey}:${targetDate}`]
    store.setPrompt({
      date: targetDate,
      scopeKey,
      text,
      source: 'manual',
      collapsed: false,
      history: [...(existing?.history ?? []), text],
    })
    setSchedulingSlipId(null)
    if (jumpAfter) {
      onApplyPromptAndOpenDate(targetDate, scopeKey)
    } else {
      notify(`已排入 ${targetDate} 的题签`)
    }
  }

  const tabName = db.settings.navLabels.themes || '题笺'
  const monthCards = [
    { month: curMonth, badge: '当月', highlight: true },
    { month: prevMonth, badge: '往期', highlight: false },
    { month: nextMonth, badge: '来月', highlight: false },
  ]
  const savedPrompts = db.savedPrompts ?? []
  const savedPalettes = db.settings.savedPalettes ?? []

  return (
    <div className="column-page">
      <header className="page-head" style={{ marginBottom: 20 }}>
        <div>
          <h1 className="page-title">{tabName}</h1>
        </div>

        <AnimatePresence>
          {toast && (
            <motion.span
              role="status"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: PAPER_EASE }}
              style={{
                padding: '5px 14px',
                borderRadius: 999,
                background: 'var(--accent-wash)',
                color: 'var(--accent)',
                fontSize: 12.5,
              }}
            >
              {toast}
            </motion.span>
          )}
        </AnimatePresence>
      </header>

      {/* 页内锚点条 */}
      <div className="themes-subnav">
        <a href="#part-prompts" className="subnav-link active">
          题咏 · 月题与题签
        </a>
        <a href="#part-stationery" className="subnav-link">
          纸墨 · 笺纸工坊
        </a>
      </div>

      {/* ==================== 第一部分：题咏 · 月题卷轴与题签匣 ==================== */}
      <section id="part-prompts" className="section-block">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
            marginBottom: 18,
          }}
        >
          <h2 className="section-label" style={{ margin: 0, fontSize: 17, color: 'var(--ink)' }}>
            月题与题签匣
          </h2>

          <select
            className="literary-select"
            aria-label="切换书卷"
            value={scopeKey}
            onChange={(e) => setScopeKey(e.target.value)}
          >
            <option value="personal">独写月卷 · {db.settings.penName}</option>
            {activeNotebooks.map((nb) => (
              <option key={nb.id} value={nb.id}>
                与 {nb.partner.name} 共写
              </option>
            ))}
          </select>
        </div>

        {/* 月题卷轴三联卡 */}
        <div className="month-scroll-grid">
          {monthCards.map(({ month, badge, highlight }) => {
            const label = getMonthThemeLabel(month)
            const entryCount = countMonthEntries(month)
            const isEditing = editingMonth === month
            return (
              <div
                key={month}
                className={`month-scroll-card hover-lift-card ${highlight ? 'current' : ''}`}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    marginBottom: 14,
                  }}
                >
                  <span className={`month-tag-label ${highlight ? 'is-current' : ''}`}>
                    {highlight && <span className="month-tag-dot" aria-hidden="true" />}
                    {badge}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {entryCount > 0 && (
                      <span style={{ fontSize: 11.5, color: 'var(--graphite)' }}>
                        {entryCount} 篇
                      </span>
                    )}
                    <button
                      type="button"
                      className="btn soft"
                      style={{ padding: '3px 10px', fontSize: 11.5 }}
                      disabled={draftingMonth === month}
                      onClick={() => void handleAiDraftMonth(month)}
                    >
                      {draftingMonth === month ? '拟题中…' : 'AI 拟题'}
                    </button>
                  </div>
                </div>

                <div style={{ fontSize: 12, color: 'var(--graphite)', marginBottom: 4 }}>
                  {prettyMonthTitle(month)}
                </div>

                {isEditing ? (
                  <div>
                    <input
                      className="underline-input"
                      autoFocus
                      placeholder="输入该月主题…"
                      value={monthInput}
                      onChange={(e) => setMonthInput(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleSaveMonthTheme(month)}
                    />
                    <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                      <button
                        type="button"
                        className="btn primary"
                        style={{ padding: '4px 12px', fontSize: 12 }}
                        onClick={() => handleSaveMonthTheme(month)}
                      >
                        保存
                      </button>
                      <button
                        type="button"
                        className="btn ghost"
                        style={{ padding: '4px 10px', fontSize: 12 }}
                        onClick={() => setEditingMonth(null)}
                      >
                        取消
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    style={{
                      border: 0,
                      background: 'none',
                      padding: 0,
                      textAlign: 'left',
                      fontFamily: 'var(--font-literary)',
                      fontSize: 22,
                      color: label ? 'var(--ink)' : 'var(--graphite-faint)',
                    }}
                    title="点击手动修订该月主题"
                    onClick={() => {
                      setMonthInput(label)
                      setEditingMonth(month)
                    }}
                  >
                    {label || '点击拟题'}
                  </button>
                )}
              </div>
            )
          })}
        </div>

        {/* 收藏新题签输入栏 */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
            margin: '26px 0 18px',
          }}
        >
          <input
            className="underline-input"
            style={{ flex: 1, minWidth: 220 }}
            placeholder="手写一道题签，回车收入匣中…"
            value={newSlipText}
            onChange={(e) => setNewSlipText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleAddManualSlip()}
          />
          {newSlipText.trim() && (
            <button type="button" className="btn primary" onClick={handleAddManualSlip}>
              收入匣中
            </button>
          )}
          <button
            type="button"
            className="btn soft"
            disabled={aiSlipLoading}
            onClick={() => void handleAiAddSlip()}
          >
            {aiSlipLoading ? '构思中…' : 'AI 拟一新题'}
          </button>
        </div>

        {/* 题签匣二列网格 */}
        <div className="prompt-box-grid">
          {savedPrompts.map((item) => (
            <div key={item.id} className="saved-slip-card hover-lift-card">
              <div
                style={{
                  fontFamily: 'var(--font-literary)',
                  fontSize: 16,
                  lineHeight: 1.75,
                  color: 'var(--ink)',
                  marginBottom: 16,
                }}
              >
                {item.text}
              </div>

              <div
                className="prompt-actions"
                style={{
                  marginTop: 'auto',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <button
                    type="button"
                    className="prompt-act-btn"
                    onClick={() => assignSlipToDate(item.text, todayStr, true)}
                  >
                    设为今日题签
                  </button>
                  <span>·</span>
                  <button
                    type="button"
                    className="prompt-act-btn"
                    onClick={() =>
                      setSchedulingSlipId(schedulingSlipId === item.id ? null : item.id)
                    }
                  >
                    排入某日
                  </button>
                </div>

                <button
                  type="button"
                  className="prompt-act-btn card-hover-only danger-text"
                  onClick={() => store.removeSavedPrompt(item.id)}
                >
                  移除
                </button>
              </div>

              <SmoothCollapse show={schedulingSlipId === item.id}>
                <div
                  style={{
                    marginTop: 10,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <input
                    type="date"
                    className="btn"
                    style={{ padding: '3px 8px', fontSize: 12 }}
                    value={scheduleDate}
                    onChange={(e) => setScheduleDate(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn primary"
                    style={{ padding: '4px 10px', fontSize: 12 }}
                    onClick={() => assignSlipToDate(item.text, scheduleDate, false)}
                  >
                    确认排期
                  </button>
                </div>
              </SmoothCollapse>
            </div>
          ))}
        </div>
      </section>

      {/* ==================== 第二部分：纸墨 · 纸张主题工坊 ==================== */}
      <section id="part-stationery" className="section-block">
        <div
          style={{
            display: 'flex',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            marginBottom: 18,
          }}
        >
          <h2 className="section-label" style={{ margin: 0, fontSize: 18, color: 'var(--ink)' }}>
            纸墨 · 纸张主题工坊
          </h2>
          <span style={{ fontSize: 12, color: 'var(--graphite)' }}>六色古笺 · 自调纸墨</span>
        </div>

        {/* 六色古笺预设 */}
        <div className="preset-stationery-grid">
          {STATIONERY_PRESETS.map((preset) => {
            const isSelected = db.settings.theme === preset.mode
            return (
              <button
                key={preset.mode}
                type="button"
                className={`stationery-card hover-lift-card ${isSelected ? 'on' : ''}`}
                onClick={() => store.updateSettings({ theme: preset.mode })}
              >
                <div
                  className="mini-sheet-frame"
                  style={{ background: preset.frame }}
                >
                  <div
                    className="mini-sheet-inner"
                    style={{
                      background: preset.paper,
                      color: preset.ink,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        marginBottom: 10,
                      }}
                    >
                      <span style={{ fontFamily: 'var(--font-literary)', fontSize: 12 }}>
                        十二月 · 慢下来
                      </span>
                      <span
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: '50%',
                          background: preset.accent,
                        }}
                      />
                    </div>
                    <div
                      style={{
                        width: '72%',
                        height: 4,
                        borderRadius: 2,
                        background: preset.ink,
                        opacity: 0.22,
                      }}
                    />
                  </div>
                </div>

                <div
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <div>
                    <div style={{ fontFamily: 'var(--font-literary)', fontSize: 14.5 }}>
                      {preset.label}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--graphite)', marginTop: 2 }}>
                      {preset.subtitle}
                    </div>
                  </div>
                  {isSelected && (
                    <span style={{ color: 'var(--accent)', fontSize: 13 }}>✓</span>
                  )}
                </div>
              </button>
            )
          })}
        </div>

        {/* 已收藏的私藏笺谱 */}
        {savedPalettes.length > 0 && (
          <div style={{ marginTop: 20 }}>
            <div style={{ fontSize: 12.5, color: 'var(--graphite)', marginBottom: 10 }}>
              我的私藏笺谱
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              {savedPalettes.map((pal) => {
                const isCurrent =
                  db.settings.theme === 'custom' && db.settings.customPalette?.id === pal.id
                return (
                  <div
                    key={pal.id}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '6px 12px',
                      border: `1px solid ${isCurrent ? 'var(--accent)' : 'var(--sand)'}`,
                      borderRadius: 4,
                      background: 'var(--paper)',
                    }}
                  >
                    <span
                      style={{
                        width: 12,
                        height: 12,
                        borderRadius: '50%',
                        background: pal.paper,
                        border: `2px solid ${pal.accent}`,
                      }}
                    />
                    <button
                      type="button"
                      style={{
                        border: 0,
                        background: 'none',
                        padding: 0,
                        fontFamily: 'var(--font-literary)',
                        fontSize: 13.5,
                      }}
                      onClick={() => {
                        setMixName(pal.name)
                        setMixFrame(pal.frame)
                        setMixPaper(pal.paper)
                        setMixInk(pal.ink)
                        setMixAccent(pal.accent)
                        store.applyCustomPalette(pal)
                      }}
                    >
                      {pal.name}
                    </button>
                    <button
                      type="button"
                      className="prompt-act-btn"
                      title="移除此私藏笺谱"
                      onClick={() => store.deleteCustomPalettePreset(pal.id)}
                    >
                      ×
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* 自调纸墨工坊 */}
        <div className="custom-mixer-box">
          <div
            style={{
              display: 'flex',
              alignItems: 'baseline',
              justifyContent: 'space-between',
              paddingBottom: 14,
              marginBottom: 20,
              borderBottom: '1px solid var(--sand-soft)',
            }}
          >
            <span style={{ fontFamily: 'var(--font-literary)', fontSize: 18 }}>自调纸墨</span>
            <span style={{ fontSize: 12, color: 'var(--graphite)' }}>实时预览信笺成色</span>
          </div>

          <div className="mixer-body">
            {/* 左侧实时微缩月纸预览 */}
            <div
              style={{
                padding: 20,
                borderRadius: 4,
                background: mixFrame,
                border: '1px solid var(--sand)',
              }}
            >
              <div
                style={{
                  padding: '22px 24px',
                  borderRadius: 3,
                  background: mixPaper,
                  color: mixInk,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    marginBottom: 12,
                  }}
                >
                  <span style={{ fontFamily: 'var(--font-literary)', fontSize: 20 }}>
                    十二月廿四
                  </span>
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: '50%',
                      background: mixAccent,
                    }}
                  />
                </div>
                <p
                  style={{
                    margin: 0,
                    fontFamily: 'var(--font-literary)',
                    fontSize: 14.5,
                    lineHeight: 1.85,
                  }}
                >
                  晨起烹茶，见窗隙微光落于旧案，遂取新笔记之。
                </p>
                <div
                  style={{
                    marginTop: 14,
                    fontSize: 11.5,
                    color: mixAccent,
                    fontFamily: 'var(--font-literary)',
                  }}
                >
                  —— {db.settings.penName} · 《{mixName || '自调素笺'}》
                </div>
              </div>
            </div>

            {/* 右侧四色拾色器 */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label style={{ fontSize: 12, color: 'var(--graphite)' }}>笺谱雅称</label>
                <input
                  className="underline-input"
                  value={mixName}
                  placeholder="如：梅影素笺、雨过天青"
                  onChange={(e) => setMixName(e.target.value)}
                />
              </div>

              {(
                [
                  ['外框底色', mixFrame, setMixFrame],
                  ['信笺纸色', mixPaper, setMixPaper],
                  ['落墨字色', mixInk, setMixInk],
                  ['印泥强调色', mixAccent, setMixAccent],
                ] as const
              ).map(([label, val, setter]) => (
                <div
                  key={label}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    paddingBottom: 8,
                    borderBottom: '1px solid var(--sand-soft)',
                  }}
                >
                  <span style={{ fontSize: 13.5 }}>{label}</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span
                      style={{
                        fontFamily: 'monospace',
                        fontSize: 12,
                        color: 'var(--graphite)',
                      }}
                    >
                      {val.toUpperCase()}
                    </span>
                    <input
                      type="color"
                      value={val}
                      aria-label={label}
                      onChange={(e) => setter(e.target.value)}
                      style={{
                        width: 24,
                        height: 24,
                        padding: 0,
                        border: '1px solid var(--sand)',
                        borderRadius: 3,
                        background: 'none',
                        cursor: 'pointer',
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 22 }}>
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                store.applyCustomPalette({
                  id: currentCustom.id || 'custom-live',
                  name: mixName.trim() || '自调素笺',
                  frame: mixFrame,
                  paper: mixPaper,
                  ink: mixInk,
                  accent: mixAccent,
                })
                notify('已应用自调纸墨')
              }}
            >
              应用自调纸墨
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                store.saveCustomPalettePreset({
                  name: mixName.trim() || '私藏素笺',
                  frame: mixFrame,
                  paper: mixPaper,
                  ink: mixInk,
                  accent: mixAccent,
                })
                notify(`已保存「${mixName.trim() || '私藏素笺'}」至私藏笺谱`)
              }}
            >
              保存为我的私藏笺谱
            </button>
          </div>
        </div>
      </section>
    </div>
  )
}
