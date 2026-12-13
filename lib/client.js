window.__ModuleLoader__.load({
  id: 'daily-book',
  factory(require) {
    const { createElement: h, useEffect, useRef, useState } = require('react')
    const base = '/plugins/daily-book'
    const PANEL = 'daily-book'
    const OPEN_EVT = 'daily-book:open'

    // 侧栏中国风线装书 + 竖题签 + 印点 Logo（与 DSH 上方侧栏图标风格一致）
    function DailyBookIcon(props) {
      const s = (props && props.size) || 18
      return h('svg', {
        width: s, height: s, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round'
      },
        h('path', { d: 'M5.5 3.5H17a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5.5a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1Z' }),
        h('path', { d: 'M8.6 3.5v17M4.5 7.6h4.1M4.5 12h4.1M4.5 16.4h4.1', strokeWidth: 1.3 }),
        h('rect', { x: 12.4, y: 6.2, width: 3.6, height: 7.4, rx: 0.7, strokeWidth: 1.25 }),
        h('circle', { cx: 14.2, cy: 16.7, r: 1.25, fill: 'currentColor', stroke: 'none' }))
    }

    function DailyBookPanel() {
      const [fullOpen, setFullOpen] = useState(true)
      const frame = useRef(null)
      const [closing, setClosing] = useState(false)
      async function closeBook() {
        setClosing(true)
        try {
          const flush = frame.current?.contentWindow?.__RIJIAN_FLUSH__
          if (!flush || await flush()) setFullOpen(false)
        } finally { setClosing(false) }
      }
      const desktop = window.location.protocol === 'dsh-app:'
      const windowsTitlebar = desktop && document.documentElement.hasAttribute('data-windows-titlebar')

      useEffect(() => {
        const reopen = () => setFullOpen(true)
        window.addEventListener(OPEN_EVT, reopen)
        // 如果已在 daily-book 面板但曾点过「合卷」，再次点击左侧「日笺」入口立即全屏展开
        const onDocClick = (e) => {
          const btn = e.target && e.target.closest ? e.target.closest('button, [role="button"], a') : null
          if (btn && btn.textContent && btn.textContent.trim() === '日笺') {
            setFullOpen(true)
          }
        }
        document.addEventListener('click', onDocClick, true)
        return () => {
          window.removeEventListener(OPEN_EVT, reopen)
          document.removeEventListener('click', onDocClick, true)
        }
      }, [])

      if (!fullOpen) {
        return h('div', {
          style: {
            width: '100%', height: '100%', display: 'flex', flexDirection: 'column',
            alignItems: 'center', justifyContent: 'center', gap: 16,
            background: '#faf7ef', color: '#4a4035',
            fontFamily: '"Noto Serif SC", "Songti SC", "STSong", Georgia, serif'
          }
        },
          h('div', { style: { fontSize: 15, letterSpacing: '0.08em', color: '#7a6e5f' } }, '已合卷 · 可在左侧切换会话'),
          h('button', {
            type: 'button',
            onClick: () => setFullOpen(true),
            style: {
              border: 0, borderRadius: 999, padding: '8px 20px', cursor: 'pointer',
              background: '#8f4a28', color: '#fbf7ef', fontFamily: 'inherit',
              fontSize: 13.5, letterSpacing: '0.08em',
              boxShadow: '0 2px 10px rgba(143, 74, 40, 0.22)'
            }
          }, '重新展卷'))
      }

      return h('section', {
        'aria-label': '日笺',
        style: {
          display: 'grid', gridTemplateRows: 'auto minmax(0, 1fr)',
          position: 'fixed', inset: 0, zIndex: 8000,
          background: 'var(--dsh-color-background, #faf7ef)'
        }
      },
        h('header', {
          style: {
            display: 'flex', alignItems: 'center', justifyContent: 'flex-end',
            minHeight: desktop ? 40 : 34,
            padding: windowsTitlebar ? '0 152px 0 18px' : '0 18px',
            background: '#faf7ef',
            WebkitAppRegion: desktop ? 'drag' : 'no-drag'
          }
        },
          h('button', {
            type: 'button', title: '合卷，返回 DSH', 'aria-label': '合卷，返回 DSH',
            onClick: closeBook, disabled: closing,
            style: {
              display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 8px',
              border: 0, background: 'transparent', color: '#74513c', cursor: 'pointer',
              fontFamily: '"Noto Serif SC", "Songti SC", "STSong", serif', fontSize: 13,
              lineHeight: '19px', letterSpacing: '.14em', whiteSpace: 'nowrap',
              WebkitAppRegion: 'no-drag'
            }
          },
            h('svg', {
              width: 13, height: 13, viewBox: '0 0 13 13', fill: 'none', 'aria-hidden': true
            }, h('path', {
              d: 'M8.2 2.8L4.5 6.5L8.2 10.2', stroke: 'currentColor', strokeWidth: 1.3,
              strokeLinecap: 'round', strokeLinejoin: 'round'
            })),
            closing ? '保存中…' : '合卷')),
        h('iframe', {
          ref: frame, src: base + '/app',
          title: '日笺',
          allow: 'fullscreen',
          style: {
            width: '100%', height: '100%', minHeight: 0, border: 0, display: 'block',
            background: '#faf7ef', WebkitAppRegion: 'no-drag'
          }
        }))
    }

    function openMainPanel() {
      const buttons = document.querySelectorAll('button, [role="button"], a')
      for (const el of buttons) {
        if (el.textContent && el.textContent.trim() === '日笺') {
          el.click()
          break
        }
      }
      window.dispatchEvent(new Event(OPEN_EVT))
    }

    function NoticeOverlay() {
      const [notice, setNotice] = useState('')

      function openFromNotice() {
        setNotice('')
        openMainPanel()
      }

      useEffect(() => {
        const controller = new AbortController()
        let lastDate = ''
        async function check() {
          try {
            const response = await fetch(base + '/schedule/today', { signal: controller.signal })
            if (!response.ok) return
            const { date, text } = await response.json()
            if (!text) {
              setNotice('')
              return
            }
            if (lastDate === date) return
            lastDate = date
            try {
              const key = 'daily-book:notice-date'
              if (localStorage.getItem(key) === date) return
              localStorage.setItem(key, date)
            } catch { /* A session-local guard still applies if storage is unavailable. */ }
            setNotice(text)
            if (window.Notification?.permission === 'granted') {
              try {
                const notification = new Notification('日笺 · 今日题签', { body: text, tag: 'daily-book:' + date })
                notification.onclick = () => { window.focus(); openFromNotice() }
              } catch { /* The DSH notice remains available. */ }
            }
          } catch { /* A later poll can retry without affecting writing. */ }
        }
        void check()
        const interval = setInterval(check, 30_000)
        return () => {
          controller.abort()
          clearInterval(interval)
        }
      }, [])

      if (!notice) return null

      return h('aside', {
        role: 'status',
        style: {
          position: 'fixed', bottom: 20, right: 20, zIndex: 8001, width: 332, maxWidth: 'calc(100vw - 32px)',
          padding: '18px 20px 16px',
          borderRadius: 16,
          background: 'rgba(251, 247, 239, 0.78)',
          backdropFilter: 'blur(22px) saturate(1.12)',
          WebkitBackdropFilter: 'blur(22px) saturate(1.12)',
          border: '1px solid rgba(255, 255, 255, 0.65)',
          boxShadow: '0 18px 46px rgba(34, 26, 18, 0.12), 0 2px 10px rgba(34, 26, 18, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.65)',
          color: '#2c251d',
          fontFamily: '"Noto Serif SC", "Songti SC", "STSong", Georgia, serif',
          WebkitAppRegion: 'no-drag'
        }
      },
      h('div', {
        style: {
          display: 'flex', alignItems: 'center', gap: 7,
          fontSize: 12.5, letterSpacing: '0.08em', color: '#8f4a28', fontWeight: 500
        }
      },
        h('span', {
          'aria-hidden': true,
          style: { width: 5, height: 5, borderRadius: '50%', background: '#8f4a28', flexShrink: 0 }
        }),
        '日笺 · 今日题签'),
      h('p', {
        style: {
          margin: '10px 0 16px', fontSize: 14.5, lineHeight: 1.78, color: '#2c251d',
          letterSpacing: '0.02em'
        }
      }, notice),
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
        h('button', {
          type: 'button', onClick: openFromNotice,
          style: {
            border: 0, borderRadius: 999, padding: '6px 16px', cursor: 'pointer',
            background: '#8f4a28', color: '#fbf7ef',
            fontFamily: 'inherit', fontSize: 12.5, letterSpacing: '0.06em',
            boxShadow: '0 2px 10px rgba(143, 74, 40, 0.22)'
          }
        }, '打开日笺'),
        h('button', {
          type: 'button', onClick: () => setNotice(''),
          style: {
            border: 0, borderRadius: 999, padding: '6px 14px', cursor: 'pointer',
            background: 'rgba(44, 37, 29, 0.06)', color: '#6b5e50',
            fontFamily: 'inherit', fontSize: 12.5, letterSpacing: '0.05em'
          }
        }, '关闭')))
    }

    function apply(ctx) {
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register({ name: 'sidebar.panellist', id: PANEL, order: 7, label: () => '日笺' }, DailyBookIcon))
      ctx.slots.inject('main', () =>
        ctx.slots.register({ name: 'main', key: PANEL }, DailyBookPanel))
      ctx.slots.inject('shell.overlay', () =>
        ctx.slots.register({ name: 'shell.overlay', id: 'daily-book-notice', order: 51 }, NoticeOverlay))
    }

    return { apply, inject: ['slots'] }
  }
})
