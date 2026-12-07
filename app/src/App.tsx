import { useEffect, useState } from 'react'
import { AnimatePresence, MotionConfig } from 'motion/react'
import { MotionModal, PageFade } from './components/MotionPrimitives'
import { TopNav, type AppRoute } from './components/TopNav'
import { initCustomFonts } from './data/customFonts'
import { store, useStore } from './data/store'
import type { Entry } from './data/types'
import { monthOf, today } from './data/util'
import { MonthlyWriteView } from './views/MonthlyWriteView'
import { PartnersView } from './views/PartnersView'
import { RecordsView } from './views/RecordsView'
import { SettingsView } from './views/SettingsView'
import { ThemesView } from './views/ThemesView'

const CUSTOM_CSS_KEYS = [
  '--frame',
  '--frame-subtle',
  '--paper',
  '--paper-tint',
  '--ink',
  '--ink-soft',
  '--graphite',
  '--graphite-faint',
  '--sand',
  '--sand-soft',
  '--accent',
  '--accent-hover',
  '--accent-wash',
  '--accent-on',
] as const

export default function App() {
  const { db, ready } = useStore()
  const [route, setRoute] = useState<AppRoute>('write')
  const [activeDate, setActiveDate] = useState<string>(today())
  const [activeNotebookId, setActiveNotebookId] = useState<string | null>(null)
  const [focusMode, setFocusMode] = useState(false)
  const [editorFocused, setEditorFocused] = useState(false)
  const [openPartnerDrawerOnMount, setOpenPartnerDrawerOnMount] = useState(false)

  useEffect(() => {
    void initCustomFonts().catch(() => {})
  }, [])

  useEffect(() => {
    if (!ready || !window.__DSH_PLUGIN_BASE__) return
    const refresh = () => { void store.refreshInbox().catch(() => {}) }
    refresh()
    const timer = window.setInterval(refresh, 15_000)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [ready])

  useEffect(() => {
    if (!focusMode) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFocusMode(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focusMode])

  // 同步预设或自调纸墨主题、文学字体、字号到根元素
  useEffect(() => {
    const root = document.documentElement
    root.dataset.theme = db.settings.theme
    root.dataset.font = db.settings.fontFamily
    root.dataset.size = db.settings.fontSize
    document.title = db.settings.title || '日笺'

    if (db.settings.theme === 'custom' && db.settings.customPalette) {
      const pal = db.settings.customPalette
      root.style.setProperty('--frame', pal.frame)
      root.style.setProperty('--frame-subtle', `color-mix(in srgb, ${pal.frame} 90%, ${pal.ink})`)
      root.style.setProperty('--paper', pal.paper)
      root.style.setProperty('--paper-tint', `color-mix(in srgb, ${pal.paper} 93%, ${pal.ink})`)
      root.style.setProperty('--ink', pal.ink)
      root.style.setProperty('--ink-soft', `color-mix(in srgb, ${pal.ink} 82%, ${pal.paper})`)
      root.style.setProperty('--graphite', `color-mix(in srgb, ${pal.ink} 54%, ${pal.paper})`)
      root.style.setProperty('--graphite-faint', `color-mix(in srgb, ${pal.ink} 34%, ${pal.paper})`)
      root.style.setProperty('--sand', `color-mix(in srgb, ${pal.ink} 16%, ${pal.frame})`)
      root.style.setProperty('--sand-soft', `color-mix(in srgb, ${pal.ink} 10%, ${pal.paper})`)
      root.style.setProperty('--accent', pal.accent)
      root.style.setProperty('--accent-hover', `color-mix(in srgb, ${pal.accent} 85%, ${pal.ink})`)
      root.style.setProperty('--accent-wash', `color-mix(in srgb, ${pal.accent} 16%, ${pal.paper})`)
      root.style.setProperty('--accent-on', pal.paper)
    } else {
      for (const k of CUSTOM_CSS_KEYS) {
        root.style.removeProperty(k)
      }
    }
  }, [
    db.settings.theme,
    db.settings.customPalette,
    db.settings.fontFamily,
    db.settings.fontSize,
    db.settings.title,
  ])

  if (!ready) return null

  const handleOpenEntryFromRecords = (entry: Entry) => {
    setActiveDate(entry.date)
    if (entry.kind === 'personal') {
      setActiveNotebookId(null)
    } else {
      setActiveNotebookId(entry.notebookId ?? null)
    }
    setRoute('write')
  }

  const ambientFocusEnabled = db.settings.ambientFocus ?? true

  return (
    <MotionConfig reducedMotion="user">
      <div
        className={
          ambientFocusEnabled && editorFocused && route === 'write' && !focusMode
            ? 'ambient-writing'
            : ''
        }
      >
        <TopNav
          activeRoute={route}
          onNavigate={(next) => {
            setFocusMode(false)
            setEditorFocused(false)
            setRoute(next)
          }}
          focusMode={focusMode}
          onToggleFocus={() => setFocusMode((v) => !v)}
          activeNotebookId={activeNotebookId}
          onSelectNotebook={setActiveNotebookId}
          onGoAddPartner={() => {
            setEditorFocused(false)
            setOpenPartnerDrawerOnMount(true)
            setRoute('partners')
          }}
        />

        <main>
          <PageFade viewKey={route}>
            {route === 'write' && (
              <MonthlyWriteView
                activeDate={activeDate}
                onSelectDate={setActiveDate}
                activeNotebookId={activeNotebookId}
                focusMode={focusMode}
                onExitFocus={() => setFocusMode(false)}
                onEditorFocusChange={setEditorFocused}
              />
            )}

            {route === 'themes' && (
              <ThemesView
                onApplyPromptAndOpenDate={(targetDate, scopeKey) => {
                  setActiveDate(targetDate)
                  setActiveNotebookId(scopeKey === 'personal' ? null : scopeKey)
                  setRoute('write')
                }}
              />
            )}

            {route === 'records' && <RecordsView onOpenEntry={handleOpenEntryFromRecords} />}

            {route === 'partners' && (
              <PartnersView
                openDrawerInitially={openPartnerDrawerOnMount}
                onClearInitialDrawer={() => setOpenPartnerDrawerOnMount(false)}
                onEnterCollab={(nbId) => {
                  setActiveNotebookId(nbId)
                  setActiveDate(today())
                  setRoute('write')
                }}
              />
            )}

            {route === 'settings' && (
              <SettingsView
                activeMonth={monthOf(activeDate)}
                onGoThemesWorkshop={() => setRoute('themes')}
              />
            )}
          </PageFade>
        </main>

        <AnimatePresence>
          {!db.settings.onboarded && (
            <MotionModal onClose={() => store.updateSettings({ onboarded: true })}>
              <h2 className="page-title" style={{ fontSize: 24, marginBottom: 8 }}>
                展卷 · {db.settings.title || '日笺'}
              </h2>
              <p className="page-sub" style={{ lineHeight: 1.8, marginBottom: 20 }}>
                每月一卷长纸，每日一道题签。可独坐自书，亦可与挚友或 AI 同砚在同页唱和。
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => store.updateSettings({ onboarded: true })}
                >
                  展卷落笔
                </button>
              </div>
            </MotionModal>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  )
}
