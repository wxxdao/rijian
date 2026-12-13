import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { PAPER_EASE, PaperTooltip } from './MotionPrimitives'
import { store, useStore } from '../data/store'
import type { ThemeMode } from '../data/types'

export type AppRoute = 'write' | 'themes' | 'records' | 'partners' | 'settings'

export interface TopNavProps {
  readonly activeRoute: AppRoute
  readonly onNavigate: (route: AppRoute) => void
  readonly focusMode: boolean
  readonly onToggleFocus: () => void
  readonly activeNotebookId: string | null
  readonly onSelectNotebook: (id: string | null) => void
  readonly onGoAddPartner: () => void
}

const QUICK_THEME_DOTS: readonly { mode: ThemeMode; label: string; dotClass: string }[] = [
  { mode: 'paper', label: '温润宣纸', dotClass: 'dot-paper' },
  { mode: 'eyecare', label: '竹青护眼', dotClass: 'dot-eyecare' },
  { mode: 'night', label: '寒夜松炭', dotClass: 'dot-night' },
]

export function TopNav({
  activeRoute,
  onNavigate,
  focusMode,
  onToggleFocus,
  activeNotebookId,
  onSelectNotebook,
  onGoAddPartner,
}: TopNavProps) {
  const { db } = useStore()
  const { title, penName, navLabels, theme } = db.settings
  const sealName = penName.trim() || '墨客'
  const [partnerMenuOpen, setPartnerMenuOpen] = useState(false)
  const switcherRef = useRef<HTMLDivElement>(null)

  const activeNotebooks = useMemo(
    () => db.notebooks.filter((n) => !n.archived),
    [db.notebooks],
  )
  const currentNotebook = useMemo(
    () => db.notebooks.find((n) => n.id === activeNotebookId) ?? null,
    [db.notebooks, activeNotebookId],
  )

  useEffect(() => {
    if (!partnerMenuOpen) return
    const onDown = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setPartnerMenuOpen(false)
      }
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [partnerMenuOpen])

  const tabs: readonly [AppRoute, string][] = [
    ['write', navLabels.write || '落笔'],
    ['themes', navLabels.themes || '题笺'],
    ['records', navLabels.records || '岁时'],
    ['partners', navLabels.partners || '同砚'],
    ['settings', navLabels.settings || '案头'],
  ]

  return (
    <>
      <header className="top-header">
        <div className="top-header-inner">
          <div className="brand-group">
            <button
              type="button"
              className="brand-btn"
              onClick={() => onNavigate('write')}
            >
              <svg
                className="brand-logo"
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
              >
                {/* 线装书外廓 */}
                <path
                  d="M5.5 3.5H17a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5.5a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1Z"
                  stroke="currentColor"
                  strokeWidth="1.45"
                  strokeLinejoin="round"
                />
                {/* 书脊与线装三订线 */}
                <path
                  d="M8.6 3.5v17M4.5 7.6h4.1M4.5 12h4.1M4.5 16.4h4.1"
                  stroke="currentColor"
                  strokeWidth="1.25"
                  strokeLinecap="round"
                />
                {/* 封面竖式题签框 */}
                <rect
                  x="12.4"
                  y="6.2"
                  width="3.6"
                  height="7.4"
                  rx="0.7"
                  stroke="currentColor"
                  strokeWidth="1.2"
                />
                {/* 右下朱砂印点 */}
                <circle cx="14.2" cy="16.7" r="1.35" fill="var(--accent)" />
              </svg>
              <span>{title || '日笺'}</span>
            </button>
            <nav className="nav-tabs" aria-label="主导航">
              {tabs.map(([route, label]) => {
                const isActive = activeRoute === route
                return (
                  <button
                    key={route}
                    type="button"
                    aria-current={isActive ? 'page' : undefined}
                    className={`nav-tab ${isActive ? 'active' : ''}`}
                    onClick={() => onNavigate(route)}
                  >
                    {label}
                    {isActive && (
                      <motion.span
                        layoutId="nav-ink-line"
                        className="nav-ink-line"
                        transition={{ duration: 0.26, ease: PAPER_EASE }}
                      />
                    )}
                  </button>
                )
              })}
            </nav>
          </div>

          <div className="header-actions">
            {activeRoute === 'write' && (
              <>
                <div ref={switcherRef} className="mode-switch-wrap">
                  <div className="mode-switch-track" role="tablist" aria-label="书写身份切换">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={!currentNotebook}
                      className={`mode-switch-btn ${!currentNotebook ? 'is-active' : ''}`}
                      onClick={() => {
                        onSelectNotebook(null)
                        setPartnerMenuOpen(false)
                      }}
                    >
                      {!currentNotebook && (
                        <motion.span
                          layoutId="write-mode-pill"
                          className="mode-switch-pill"
                          transition={{ duration: 0.24, ease: PAPER_EASE }}
                        />
                      )}
                      <span className="mode-switch-label">独写</span>
                    </button>

                    <button
                      type="button"
                      role="tab"
                      aria-selected={Boolean(currentNotebook)}
                      aria-expanded={partnerMenuOpen}
                      className={`mode-switch-btn ${currentNotebook ? 'is-active' : ''}`}
                      onClick={() => setPartnerMenuOpen((v) => !v)}
                    >
                      {currentNotebook && (
                        <motion.span
                          layoutId="write-mode-pill"
                          className="mode-switch-pill"
                          transition={{ duration: 0.24, ease: PAPER_EASE }}
                        />
                      )}
                      <span className="mode-switch-label">
                        {currentNotebook ? (
                          <>
                            <span className="mode-partner-dot" aria-hidden="true" />
                            <span>{currentNotebook.partner.name}</span>
                          </>
                        ) : (
                          <span>同砚共写</span>
                        )}
                        <svg
                          className={`mode-chevron ${partnerMenuOpen ? 'is-open' : ''}`}
                          width="10"
                          height="10"
                          viewBox="0 0 10 10"
                          fill="none"
                          aria-hidden="true"
                        >
                          <path
                            d="M2.2 3.7L5 6.5L7.8 3.7"
                            stroke="currentColor"
                            strokeWidth="1.25"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </span>
                    </button>
                  </div>

                  <AnimatePresence>
                    {partnerMenuOpen && (
                      <motion.div
                        className="partner-menu-pop"
                        initial={{ opacity: 0, y: -4, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -4, scale: 0.98 }}
                        transition={{ duration: 0.18, ease: PAPER_EASE }}
                      >
                        {activeNotebooks.map((nb) => (
                          <button
                            key={nb.id}
                            type="button"
                            className={`partner-menu-item ${currentNotebook?.id === nb.id ? 'is-current' : ''}`}
                            onClick={() => {
                              onSelectNotebook(nb.id)
                              setPartnerMenuOpen(false)
                            }}
                          >
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                              <span className="mini-monogram">{nb.partner.monogram}</span>
                              <span>{nb.partner.name}</span>
                            </span>
                            <span style={{ fontSize: 11, color: 'var(--graphite)' }}>
                              {nb.partner.type === 'ai' ? 'AI 同砚' : '书信同砚'}
                            </span>
                          </button>
                        ))}
                        <div style={{ borderTop: '1px solid var(--sand)', margin: '4px 0' }} />
                        <button
                          type="button"
                          className="partner-menu-item accent"
                          onClick={() => {
                            setPartnerMenuOpen(false)
                            onGoAddPartner()
                          }}
                        >
                          <span>+ 结交新同砚</span>
                        </button>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
                <span className="topnav-divider" aria-hidden="true" />
              </>
            )}

            <div className="theme-dots" role="group" aria-label="快捷切换主题">
              {QUICK_THEME_DOTS.map((opt) => (
                <PaperTooltip key={opt.mode} label={`纸色 · ${opt.label}`}>
                  <button
                    type="button"
                    className={`theme-dot ${opt.dotClass} ${theme === opt.mode ? 'active' : ''}`}
                    aria-pressed={theme === opt.mode}
                    aria-label={`切换至${opt.label}`}
                    onClick={() => store.updateSettings({ theme: opt.mode })}
                  />
                </PaperTooltip>
              ))}
            </div>

            {activeRoute === 'write' && (
              <PaperTooltip label="毛玻璃聚光，只留当前书写界面">
                <button type="button" className="icon-btn" onClick={onToggleFocus}>
                  专注
                </button>
              </PaperTooltip>
            )}

            <PaperTooltip
              label={`执笔：${sealName} · 点击前往${navLabels.settings || '案头'}`}
              align="right"
            >
              <button
                type="button"
                className="pen-seal"
                onClick={() => onNavigate('settings')}
              >
                <span>{sealName}</span>
              </button>
            </PaperTooltip>
          </div>
        </div>
      </header>

      <AnimatePresence>
        {focusMode && (
          <motion.button
            key="focus-exit"
            type="button"
            className="focus-exit-fab"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: PAPER_EASE }}
            onClick={onToggleFocus}
          >
            退出专注 · Esc
          </motion.button>
        )}
      </AnimatePresence>
    </>
  )
}
