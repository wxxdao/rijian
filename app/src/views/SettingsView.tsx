import { version } from '../../package.json'
import { useEffect, useRef, useState } from 'react'
import { MailSettings } from '../components/MailSettings'
import {
  applyBodyFont,
  applyParagraphGap,
  applyParagraphIndent,
  applyUiFont,
  getBodyFontChoice,
  getParagraphGap,
  getParagraphIndent,
  getUiFontChoice,
  importCustomFont,
  listCustomFonts,
  removeCustomFont,
  type CustomFontMeta,
  type FontChoice,
  type ParagraphGap,
  type ParagraphIndent,
} from '../data/customFonts'
import { CLASSICAL_NAV_DEFAULTS, MODERN_NAV_DEFAULTS, STATIONERY_PRESETS } from '../data/seed'
import { isMockAiEnabled, setMockAiEnabled } from '../services/dshAdapter'
import { store, useStore } from '../data/store'
import type { FontSizeScale, LiteraryFont } from '../data/types'
import {
  downloadText,
  exportAllMarkdown,
  exportMonthlySheetMarkdown,
  monthOf,
  today,
} from '../data/util'

export interface SettingsViewProps {
  readonly activeMonth?: string
  readonly onGoThemesWorkshop?: () => void
}

const BODY_FONTS: readonly { key: LiteraryFont; label: string }[] = [
  { key: 'song', label: '思源宋体' },
  { key: 'kai', label: '霞鹜文楷' },
  { key: 'fangsong', label: '仿宋' },
]

const UI_FONTS: readonly { key: FontChoice; label: string }[] = [
  { key: 'song', label: '思源宋体' },
  { key: 'kai', label: '霞鹜文楷' },
  { key: 'fangsong', label: '仿宋' },
  { key: 'system', label: '系统默认' },
]

const SIZES: readonly { key: FontSizeScale; label: string }[] = [
  { key: 'sm', label: '小' },
  { key: 'md', label: '标准' },
  { key: 'lg', label: '大' },
]

const PARA_GAPS: readonly { key: ParagraphGap; label: string }[] = [
  { key: 'none', label: '无段距' },
  { key: 'compact', label: '紧凑' },
  { key: 'normal', label: '舒朗' },
  { key: 'loose', label: '宽裕' },
]

const PARA_INDENTS: readonly { key: ParagraphIndent; label: string }[] = [
  { key: 'none', label: '不缩进' },
  { key: 'indent', label: '首行空两格' },
]

export function SettingsView({ activeMonth, onGoThemesWorkshop }: SettingsViewProps) {
  const { db, health } = useStore()
  const { settings } = db
  const schedule = settings.schedule
  const scheduleNote = [
    schedule.monthlyAutoDraft && `每月 ${schedule.monthlyCronDay} 日 ${schedule.monthlyTime} 起草月题`,
    schedule.dailyAutoPrompt && `每日 ${schedule.dailyTime} 预生成日题`,
  ].filter(Boolean).join(' · ') || '定时任务已暂停'
  const tabName = settings.navLabels.settings || '案头'
  const targetMonth = activeMonth ?? monthOf(today())

  const [customFonts, setCustomFonts] = useState<CustomFontMeta[]>([])
  const [bodyFont, setBodyFont] = useState<FontChoice>(() =>
    getBodyFontChoice(settings.fontFamily),
  )
  const [uiFont, setUiFont] = useState<FontChoice>(() => getUiFontChoice(settings.fontFamily))
  const [paraGap, setParaGap] = useState<ParagraphGap>(() => getParagraphGap())
  const [paraIndent, setParaIndent] = useState<ParagraphIndent>(() => getParagraphIndent())
  const [fontImporting, setFontImporting] = useState(false)
  const [fontNotice, setFontNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const fontFileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    let alive = true
    void listCustomFonts()
      .then((list) => {
        if (!alive) return
        setCustomFonts(list)
        const curBody = getBodyFontChoice(settings.fontFamily)
        const curUi = getUiFontChoice(settings.fontFamily)
        if (curBody.startsWith('custom:') && !list.some((i) => `custom:${i.id}` === curBody)) {
          setBodyFont('song')
          applyBodyFont('song', list)
        }
        if (curUi.startsWith('custom:') && !list.some((i) => `custom:${i.id}` === curUi)) {
          setUiFont('song')
          applyUiFont('song', list)
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [settings.fontFamily])

  const selectBodyFont = (choice: FontChoice) => {
    setBodyFont(choice)
    applyBodyFont(choice, customFonts)
    if (choice === 'song' || choice === 'kai' || choice === 'fangsong') {
      store.updateSettings({ fontFamily: choice })
    }
  }

  const selectUiFont = (choice: FontChoice) => {
    setUiFont(choice)
    applyUiFont(choice, customFonts)
  }

  const handleImportFontFile = async (file: File | null) => {
    if (!file) return
    setFontImporting(true)
    setFontNotice(null)
    try {
      const meta = await importCustomFont(file)
      const nextList = [...customFonts, meta]
      setCustomFonts(nextList)
      const choice: FontChoice = `custom:${meta.id}`
      setBodyFont(choice)
      applyBodyFont(choice, nextList)
      setFontNotice({
        kind: 'ok',
        text: `已导入「${meta.name}」并设为正文字体，也可在下方界面字体中选用`,
      })
    } catch (err) {
      setFontNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : '字体导入失败',
      })
    } finally {
      setFontImporting(false)
      if (fontFileInputRef.current) fontFileInputRef.current.value = ''
    }
  }

  const handleRemoveCustomFont = async (font: CustomFontMeta) => {
    await removeCustomFont(font.id)
    const nextList = customFonts.filter((item) => item.id !== font.id)
    setCustomFonts(nextList)
    if (bodyFont === `custom:${font.id}`) setBodyFont('song')
    if (uiFont === `custom:${font.id}`) setUiFont('song')
    setFontNotice({ kind: 'ok', text: `已移除「${font.name}」` })
  }

  return (
    <div className="column-page">
      <header className="page-head">
        <div>
          <h1 className="page-title">{tabName}</h1>
          <span className="page-sub">日笺 v{version}</span>
        </div>
      </header>

      {/* 1. 书卷与称谓 */}
      <section className="section-block">
        <div
          style={{
            display: 'flex',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            marginBottom: 18,
          }}
        >
          <h2 className="section-label" style={{ margin: 0 }}>
            书卷与称谓
          </h2>
          <div style={{ display: 'flex', gap: 12 }}>
            <button
              type="button"
              className="prompt-act-btn"
              onClick={() => store.updateNavLabels({ ...CLASSICAL_NAV_DEFAULTS })}
            >
              古风栏目名
            </button>
            <button
              type="button"
              className="prompt-act-btn"
              onClick={() => store.updateNavLabels({ ...MODERN_NAV_DEFAULTS })}
            >
              现代白话名
            </button>
          </div>
        </div>

        <div className="two-col" style={{ marginBottom: 24 }}>
          <div>
            <label style={{ fontSize: 12, color: 'var(--graphite)' }}>书卷名</label>
            <input
              className="underline-input"
              value={settings.title}
              placeholder="日笺"
              onChange={(e) => store.updateSettings({ title: e.target.value })}
            />
          </div>

          <div>
            <label style={{ fontSize: 12, color: 'var(--graphite)' }}>笔名落款</label>
            <input
              className="underline-input"
              value={settings.penName}
              placeholder="墨客"
              onChange={(e) => store.updateSettings({ penName: e.target.value })}
            />
          </div>
        </div>

        <div>
          <label
            style={{
              fontSize: 12,
              color: 'var(--graphite)',
              display: 'block',
              marginBottom: 12,
            }}
          >
            导航栏目名
          </label>
          <div className="five-col">
            <div>
              <span style={{ fontSize: 11.5, color: 'var(--graphite)' }}>写作 →</span>
              <input
                className="underline-input"
                value={settings.navLabels.write}
                onChange={(e) => store.updateNavLabels({ write: e.target.value })}
              />
            </div>
            <div>
              <span style={{ fontSize: 11.5, color: 'var(--graphite)' }}>主题 →</span>
              <input
                className="underline-input"
                value={settings.navLabels.themes}
                onChange={(e) => store.updateNavLabels({ themes: e.target.value })}
              />
            </div>
            <div>
              <span style={{ fontSize: 11.5, color: 'var(--graphite)' }}>记录 →</span>
              <input
                className="underline-input"
                value={settings.navLabels.records}
                onChange={(e) => store.updateNavLabels({ records: e.target.value })}
              />
            </div>
            <div>
              <span style={{ fontSize: 11.5, color: 'var(--graphite)' }}>搭档 →</span>
              <input
                className="underline-input"
                value={settings.navLabels.partners}
                onChange={(e) => store.updateNavLabels({ partners: e.target.value })}
              />
            </div>
            <div>
              <span style={{ fontSize: 11.5, color: 'var(--graphite)' }}>设置 →</span>
              <input
                className="underline-input"
                value={settings.navLabels.settings}
                onChange={(e) => store.updateNavLabels({ settings: e.target.value })}
              />
            </div>
          </div>
        </div>
      </section>

      {/* 2. 外观与文学字体 */}
      <section className="section-block">
        <div
          style={{
            display: 'flex',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            marginBottom: 18,
          }}
        >
          <h2 className="section-label" style={{ margin: 0 }}>
            外观与文学字体
          </h2>
          {onGoThemesWorkshop && (
            <button type="button" className="prompt-act-btn" onClick={onGoThemesWorkshop}>
              前往「{settings.navLabels.themes || '题笺'}」体验六色古笺与自调纸墨 →
            </button>
          )}
        </div>

        <div className="theme-cards">
          {STATIONERY_PRESETS.slice(0, 3).map((t) => {
            const active = settings.theme === t.mode
            return (
              <button
                key={t.mode}
                type="button"
                className={`theme-card ${active ? 'on' : ''}`}
                onClick={() => store.updateSettings({ theme: t.mode })}
              >
                <div
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <span className="swatch-dot" style={{ background: t.paper }} />
                  {active && (
                    <span style={{ fontSize: 12, color: 'var(--accent)' }}>✓ 当前使用</span>
                  )}
                </div>
                <span style={{ fontFamily: 'var(--font-literary)', fontSize: 15 }}>
                  {t.label}
                </span>
              </button>
            )
          })}
        </div>

        {/* 正文字体 */}
        <div style={{ marginBottom: 18 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 8,
            }}
          >
            <label style={{ fontSize: 12, color: 'var(--graphite)' }}>正文字体</label>
            <input
              ref={fontFileInputRef}
              type="file"
              accept=".ttf,.otf,.woff,.woff2"
              style={{ display: 'none' }}
              onChange={(e) => void handleImportFontFile(e.target.files?.[0] ?? null)}
            />
            <button
              type="button"
              className="btn soft"
              style={{ padding: '4px 12px', fontSize: 12 }}
              disabled={fontImporting}
              onClick={() => fontFileInputRef.current?.click()}
            >
              {fontImporting ? '导入中…' : '+ 导入本地字体'}
            </button>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
            {BODY_FONTS.map((f) => {
              const isSelected = bodyFont === f.key
              return (
                <button
                  key={f.key}
                  type="button"
                  className="btn"
                  style={
                    isSelected
                      ? {
                          borderColor: 'var(--accent)',
                          background: 'var(--accent-wash)',
                          color: 'var(--accent)',
                        }
                      : undefined
                  }
                  onClick={() => selectBodyFont(f.key)}
                >
                  {f.label}
                </button>
              )
            })}

            {customFonts.map((cf) => {
              const choice: FontChoice = `custom:${cf.id}`
              const isSelected = bodyFont === choice
              return (
                <span
                  key={cf.id}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    borderRadius: 999,
                    border: isSelected ? '1px solid var(--accent)' : '1px solid var(--hairline)',
                    background: isSelected
                      ? 'var(--accent-wash)'
                      : 'color-mix(in srgb, var(--paper) 92%, var(--frame))',
                    paddingRight: 4,
                  }}
                >
                  <button
                    type="button"
                    className="btn ghost"
                    style={{
                      padding: '6px 10px 6px 14px',
                      fontFamily: `'${cf.family}', var(--font-literary)`,
                      color: isSelected ? 'var(--accent)' : 'var(--ink-soft)',
                    }}
                    onClick={() => selectBodyFont(choice)}
                  >
                    {cf.name}
                  </button>
                  <button
                    type="button"
                    aria-label={`移除字体 ${cf.name}`}
                    title="移除该导入字体"
                    style={{
                      border: 0,
                      background: 'transparent',
                      color: 'var(--graphite)',
                      width: 22,
                      height: 22,
                      borderRadius: '50%',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 13,
                      lineHeight: 1,
                    }}
                    onClick={() => void handleRemoveCustomFont(cf)}
                  >
                    ×
                  </button>
                </span>
              )
            })}
          </div>
          {fontNotice && (
            <div
              style={{
                marginTop: 8,
                fontSize: 12,
                color: fontNotice.kind === 'err' ? 'var(--danger)' : 'var(--accent)',
              }}
            >
              {fontNotice.text}
            </div>
          )}
        </div>

        {/* 界面字体（导航、标题、目录与按钮） */}
        <div style={{ marginBottom: 20 }}>
          <label
            style={{ fontSize: 12, color: 'var(--graphite)', display: 'block', marginBottom: 8 }}
          >
            界面字体
          </label>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
            {UI_FONTS.map((f) => {
              const isSelected = uiFont === f.key
              return (
                <button
                  key={f.key}
                  type="button"
                  className="btn"
                  style={
                    isSelected
                      ? {
                          borderColor: 'var(--accent)',
                          background: 'var(--accent-wash)',
                          color: 'var(--accent)',
                        }
                      : undefined
                  }
                  onClick={() => selectUiFont(f.key)}
                >
                  {f.label}
                </button>
              )
            })}

            {customFonts.map((cf) => {
              const choice: FontChoice = `custom:${cf.id}`
              const isSelected = uiFont === choice
              return (
                <button
                  key={cf.id}
                  type="button"
                  className="btn"
                  style={{
                    fontFamily: `'${cf.family}', var(--font-literary)`,
                    ...(isSelected
                      ? {
                          borderColor: 'var(--accent)',
                          background: 'var(--accent-wash)',
                          color: 'var(--accent)',
                        }
                      : {}),
                  }}
                  onClick={() => selectUiFont(choice)}
                >
                  {cf.name}
                </button>
              )
            })}
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
          <div>
            <label
              style={{ fontSize: 12, color: 'var(--graphite)', display: 'block', marginBottom: 8 }}
            >
              正文字号
            </label>
            <div className="segmented">
              {SIZES.map((sz) => (
                <button
                  key={sz.key}
                  type="button"
                  className={settings.fontSize === sz.key ? 'on' : ''}
                  onClick={() => store.updateSettings({ fontSize: sz.key })}
                >
                  {sz.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              style={{ fontSize: 12, color: 'var(--graphite)', display: 'block', marginBottom: 8 }}
            >
              段落间距
            </label>
            <div className="segmented">
              {PARA_GAPS.map((g) => (
                <button
                  key={g.key}
                  type="button"
                  className={paraGap === g.key ? 'on' : ''}
                  onClick={() => {
                    setParaGap(g.key)
                    applyParagraphGap(g.key)
                  }}
                >
                  {g.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              style={{ fontSize: 12, color: 'var(--graphite)', display: 'block', marginBottom: 8 }}
            >
              段落缩进
            </label>
            <div className="segmented">
              {PARA_INDENTS.map((ind) => (
                <button
                  key={ind.key}
                  type="button"
                  className={paraIndent === ind.key ? 'on' : ''}
                  onClick={() => {
                    setParaIndent(ind.key)
                    applyParagraphIndent(ind.key)
                  }}
                >
                  {ind.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="setting-row" style={{ marginTop: 18, paddingBottom: 0 }}>
          <div>
            <div style={{ fontFamily: 'var(--font-literary)', fontSize: 16 }}>
              落笔时周边渐隐聚光
            </div>
            <div style={{ fontSize: 12, color: 'var(--graphite)', marginTop: 2 }}>
              点击正文输入时，周边元素轻柔虚化、当前输入区以毛玻璃微光凸显
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.ambientFocus ?? true}
            className={`switch-btn ${(settings.ambientFocus ?? true) ? 'on' : ''}`}
            onClick={() => store.updateSettings({ ambientFocus: !(settings.ambientFocus ?? true) })}
          >
            <span className="switch-knob" />
          </button>
        </div>
      </section>

      {/* 3. DSH 定时任务与主题策略 */}
      <section className="section-block">
        <h2 className="section-label">DSH 定时任务与主题策略</h2>

        <div className="setting-row">
          <div>
            <div style={{ fontFamily: 'var(--font-literary)', fontSize: 16 }}>
              月初自动起草月主题
            </div>
            <div style={{ fontSize: 12, color: 'var(--graphite)', marginTop: 2 }}>
              每月 {settings.schedule.monthlyCronDay} 日 {settings.schedule.monthlyTime} · DSH
              Schedule
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              type="time"
              className="btn"
              style={{ padding: '4px 8px' }}
              value={settings.schedule.monthlyTime}
              onChange={(e) => e.target.value && store.updateSchedule({ monthlyTime: e.target.value })}
            />
            <button
              type="button"
              role="switch"
              aria-checked={settings.schedule.monthlyAutoDraft}
              className={`switch-btn ${settings.schedule.monthlyAutoDraft ? 'on' : ''}`}
              onClick={() =>
                void store.updateSchedule({
                  monthlyAutoDraft: !settings.schedule.monthlyAutoDraft,
                })
              }
            >
              <span className="switch-knob" />
            </button>
          </div>
        </div>

        <div className="setting-row">
          <div>
            <div style={{ fontFamily: 'var(--font-literary)', fontSize: 16 }}>
              每日定时生成日题提醒
            </div>
            <div style={{ fontSize: 12, color: 'var(--graphite)', marginTop: 2 }}>
              {settings.schedule.dailyTime} · DSH 运行时预生成当日题签
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              type="time"
              className="btn"
              style={{ padding: '4px 8px' }}
              value={settings.schedule.dailyTime}
              onChange={(e) => e.target.value && store.updateSchedule({ dailyTime: e.target.value })}
            />
            <button
              type="button"
              role="switch"
              aria-checked={settings.schedule.dailyAutoPrompt}
              className={`switch-btn ${settings.schedule.dailyAutoPrompt ? 'on' : ''}`}
              onClick={() =>
                void store.updateSchedule({
                  dailyAutoPrompt: !settings.schedule.dailyAutoPrompt,
                })
              }
            >
              <span className="switch-knob" />
            </button>
          </div>
        </div>

        <div className="setting-row">
          <div>
            <div style={{ fontFamily: 'var(--font-literary)', fontSize: 16 }}>
              显示「今日题签」桌面浮卡
            </div>
            <div style={{ fontSize: 12, color: 'var(--graphite)', marginTop: 2 }}>
              每日定时出题后，在右下角弹出毛玻璃题签卡片提醒
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.schedule.desktopNotify}
            className={`switch-btn ${settings.schedule.desktopNotify ? 'on' : ''}`}
            onClick={() =>
              void store.updateSchedule({
                desktopNotify: !settings.schedule.desktopNotify,
              })
            }
          >
            <span className="switch-knob" />
          </button>
        </div>

        <div className="setting-row">
          <div>
            <div>出题时参考近期独写</div>
            <div className="setting-hint">开启后，手动和定时出题会将近期独写摘录交给 DSH 模型。月题最多 10 篇，日题最多 7 篇，每篇最多 220 字。共写内容始终排除。</div>
          </div>
          <button type="button" role="switch" aria-label="出题时参考近期独写"
            aria-checked={!!schedule.useRecentWriting}
            className={`switch-btn ${schedule.useRecentWriting ? 'on' : ''}`}
            onClick={() => store.updateSchedule({ useRecentWriting: !schedule.useRecentWriting })}>
            <span className="switch-knob" />
          </button>
        </div>

        <div style={{ marginTop: 16 }}>
          <label style={{ fontSize: 12, color: 'var(--graphite)' }}>主题与出题审美偏好</label>
          <input
            className="underline-input"
            maxLength={4000}
            value={settings.schedule.stylePreference}
            placeholder="如：大白话、自然接地气、贴近日常生活与真实感受"
            onChange={(e) => void store.updateSchedule({ stylePreference: e.target.value })}
          />
          <div style={{ marginTop: 6, fontSize: 11.5, color: 'var(--graphite)' }}>
            当前计划：{scheduleNote}
          </div>
        </div>
      </section>

      <MailSettings />

      {/* 4. AI 服务与本地备份 */}
      <section className="section-block">
        <h2 className="section-label">AI 服务与本地备份</h2>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 18,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: health.aiReady ? '#3b6e52' : 'var(--danger)',
                display: 'inline-block',
              }}
            />
            <span style={{ fontFamily: 'var(--font-literary)', fontSize: 15.5 }}>
              DSH Host AI：{health.aiReady ? '已连接就绪' : '离线（已降级为手动拟题模式）'}
            </span>
          </div>

          {health.mode === 'local-mock' && (
            <button
              type="button"
              className="btn ghost"
              style={{ fontSize: 12 }}
              onClick={() => {
                setMockAiEnabled(!isMockAiEnabled())
                void store.refreshHealth()
              }}
            >
              {health.aiReady ? '模拟 AI 离线测试' : '恢复 AI 在线'}
            </button>
          )}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
          <button
            type="button"
            className="btn"
            onClick={() => {
              const md = exportMonthlySheetMarkdown(db, targetMonth, null)
              downloadText(`${settings.title}-${targetMonth}-月纸.md`, md)
            }}
          >
            导出本月月纸 (.md)
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              const md = exportAllMarkdown(db)
              downloadText(`${settings.title}-全卷归档.md`, md)
            }}
          >
            导出全部书卷 (.md)
          </button>
        </div>
      </section>
    </div>
  )
}
