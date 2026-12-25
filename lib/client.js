window.__ModuleLoader__.load({
  id: 'daily-book',
  factory(require) {
    const { createElement: h, useEffect, useRef, useState } = require('react')
    const base = '/plugins/daily-book'
    const PANEL = 'daily-book'
    const OPEN_EVT = 'daily-book:open'

    const listeners = new Set()
    let info = {}, pending, manager, reminder, installing = false
    function publish(change) {
      info = { ...info, ...change }
      for (const notify of listeners) notify(info)
    }
    function useUpdate() {
      const [value, set] = useState(info)
      useEffect(() => {
        listeners.add(set)
        set(info)
        return () => listeners.delete(set)
      }, [])
      return value
    }
    const delayKey = version => 'daily-book:later:' + version
    function showAfter(until) {
      clearTimeout(reminder)
      const remaining = Math.min(24 * 3600000, until - Date.now())
      if (remaining > 0) reminder = setTimeout(() => publish({ later: false }), remaining)
      return remaining > 0
    }
    function checkUpdate(manual = false) {
      if (installing) return
      if (pending) return pending
      publish({ checking: true })
      pending = (async () => {
        try {
          const response = await fetch(base + '/updates', manual
            ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' } : {})
          if (!response.ok) throw new Error()
          const data = await response.json()
          let until = 0
          if (data.update) {
            try { until = Number(localStorage.getItem(delayKey(data.update.version))) } catch {}
          }
          const changed = data.update?.sha !== info.update?.sha
          publish({ ...data, update: data.update, unavailable: !!data.unavailable,
            ...(changed && !installing ? { done: false, fallback: false, message: '' } : {}),
            later: data.update && showAfter(until) })
        } catch { publish({ unavailable: true }) }
        finally { pending = undefined; publish({ checking: false }) }
      })()
      return pending
    }

    const actionStyle = {
      border: 0, borderRadius: 18, padding: '6px 12px', font: 'inherit', fontSize: 13,
      color: '#754323', background: '#f2e9da', cursor: 'pointer', WebkitAppRegion: 'no-drag'
    }

    function UpdateControl({ frame }) {
      const { current, update, later, checking, unavailable, busy, done, message, fallback, supported } = useUpdate()
      const [opened, setOpened] = useState(false)
      useEffect(() => { void checkUpdate() }, [])
      const visible = opened || (update && !later) || busy
      const spec = update && 'git+https://github.com/wxxdao/rijian.git#' + update.sha

      function dismiss() {
        if (update) {
          const until = Date.now() + 24 * 3600000
          try { localStorage.setItem(delayKey(update.version), String(until)) } catch {}
          publish({ later: showAfter(until) })
        }
        setOpened(false)
      }

      async function install() {
        if (installing || !update || !/^[a-f0-9]{40}$/.test(update.sha)) return
        installing = true
        publish({ busy: true, message: '正在保存手稿…', fallback: false })
        try {
          const flush = frame.current?.contentWindow?.__RIJIAN_FLUSH__
          if (!flush || !await flush()) {
            publish({ message: '手稿尚未保存，更新已暂停。请先确认书稿已保存。' })
            return
          }
          if (!manager?.updateBundle) {
            publish({ fallback: true, message: '当前 DSH 未提供在线更新服务。' })
            return
          }
          publish({ message: 'DSH 正在更新日笺，请保持窗口打开。' })
          const answer = await manager.updateBundle('daily-book', update.version, { spec })
          const result = answer.ok && answer.value.step === 'install' && answer.value.result
          if (result?.application === 'applied' || result?.application === 'restart-required') {
            publish({ done: true, message: result.application === 'applied' ? '新版已安装。请重新展卷。' : '新版已安装，请重启 DSH。' })
          } else {
            publish({ fallback: true, message: 'DSH 未完成更新。请检查网络、安装来源和插件安装日志。' })
          }
        } catch {
          publish({ message: '未收到 DSH 的安装结果，请先到插件页核对版本。', fallback: true })
        } finally {
          installing = false
          publish({ busy: false })
        }
      }

      const button = (label, onClick, primary = false, disabled = false) =>
        h('button', { type: 'button', onClick, disabled, style: {
          ...actionStyle, ...(primary ? { color: '#fffaf0', background: '#88452a' } : {}),
          opacity: disabled ? 0.65 : 1
        } }, label)
      return h('div', { style: { WebkitAppRegion: 'no-drag', marginRight: 8 } },
        button(update && !done ? '新版 ' + update.version : '日笺 ' + (done ? update?.version : current || '· 检查更新'),
          () => { setOpened(true); void checkUpdate(true) }, false, busy),
        visible && h('aside', { 'aria-label': '日笺更新', style: {
          position: 'fixed', top: 48, right: 14, zIndex: 2, width: 'min(326px, calc(100vw - 68px))',
          padding: 18, maxHeight: 'calc(100vh - 110px)', overflow: 'auto', borderRadius: 14,
          color: '#463424', background: '#fffaf0', border: '1px solid #dfcfba',
          boxShadow: '0 10px 36px #40261425', fontFamily: 'Songti SC, serif', fontSize: 14, lineHeight: 1.7
        } },
        h('strong', null, update ? '日笺 ' + update.version + (done ? ' 已安装' : ' 可更新') : '日笺 · 检查更新'),
        h('p', { role: 'status', style: { margin: '8px 0 12px', overflowWrap: 'anywhere' } },
          busy || done ? message : checking ? '正在检查 GitHub…' : update ? update.notes || '有新版可用。'
          : unavailable ? '暂时无法连接 GitHub，请稍后重试。' : '当前已是最新版本。'),
        !busy && !done && update && h('div', null,
          h('a', { href: 'https://github.com/wxxdao/rijian/commit/' + update.sha, target: '_blank',
            rel: 'noopener noreferrer', style: { color: '#754323' } }, '查看 GitHub 提交'),
          h('p', { style: { fontSize: 13 } }, message || '安装前自动保存当前手稿。请先保存其他窗口的内容。'),
          (fallback || supported === false) && h('p', null, '若安装来源不支持直接更新，请在 DSH 插件页使用以下地址安装。',
            h('textarea', { readOnly: true, rows: 3, onFocus: e => e.target.select(), 'aria-label': '新版安装地址',
              value: spec, style: { width: '100%', fontSize: 12, color: '#463424', background: '#f6eee2' } }))),
        !busy && h('div', { style: { display: 'flex', gap: 8 } },
          update && !done && supported !== false && button('立即更新', install, true, checking),
          !update && unavailable && button('重新检查', () => void checkUpdate(true), true, checking),
          button(update && !done ? '稍后提醒' : '关闭', dismiss))))
    }

    // 侧栏中国风线装书 + 竖题签 + 印点 Logo（与 DSH 上方侧栏图标风格一致）
    function DailyBookIcon(props) {
      const { update, later, done } = useUpdate()
      const s = (props && props.size) || 18
      return h('svg', {
        width: s, height: s, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round'
      },
        h('path', { d: 'M5.5 3.5H17a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5.5a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1Z' }),
        h('path', { d: 'M8.6 3.5v17M4.5 7.6h4.1M4.5 12h4.1M4.5 16.4h4.1', strokeWidth: 1.3 }),
        h('rect', { x: 12.4, y: 6.2, width: 3.6, height: 7.4, rx: 0.7, strokeWidth: 1.25 }),
        h('circle', { cx: 14.2, cy: 16.7, r: 1.25, fill: 'currentColor', stroke: 'none' }),
        update && !later && !done && h('circle', { cx: 19, cy: 5, r: 4.5, fill: '#ce362b', stroke: '#fffaf0', strokeWidth: 1 }))
    }

    function DailyBookPanel() {
      const [fullOpen, setFullOpen] = useState(true)
      const frame = useRef(null)
      const { busy } = useUpdate()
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
          h(UpdateControl, { frame }),
          h('button', {
            type: 'button', title: '合卷，返回 DSH', 'aria-label': '合卷，返回 DSH',
            onClick: closeBook, disabled: closing || busy,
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
          inert: busy ? true : undefined, ref: frame, src: base + '/app',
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
      ctx.inject?.(['remote', 'remote.pluginManager'], scope => {
        scope.effect(() => {
          manager = scope.remote.pluginManager
          const active = manager
          void active.listBundles?.({ names: ['daily-book'] }).then(answer => {
            if (manager !== active || !answer.ok) return
            const book = answer.value.find(item => item.name === 'daily-book')
            if (book) publish({ supported: book.update === 'git' })
          }).catch(() => {})
          return () => { manager = undefined }
        })
      })
      ctx.effect(() => {
        void checkUpdate()
        const interval = setInterval(() => void checkUpdate(), 3600000)
        return () => { clearInterval(interval); clearTimeout(reminder) }
      })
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
