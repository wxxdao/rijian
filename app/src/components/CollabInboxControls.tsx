import { useEffect, useState } from 'react'
import { store, useStore } from '../data/store'
import { dshAdapter } from '../services/dshAdapter'

export function CollabInboxControls({ notebookId }: { readonly notebookId: string }) {
  const { inboxSchedule } = useStore()
  const [now, setNow] = useState(Date.now)
  const [checking, setChecking] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)

  useEffect(() => {
    const refresh = () => { void store.refreshInbox().catch(() => {}) }
    refresh()
    let lastRefresh = Date.now()
    const timer = window.setInterval(() => {
      const timestamp = Date.now()
      setNow(timestamp)
      const status = store.getState().inboxSchedule
      const due = status?.enabled && (status.checking || status.nextSyncAt !== null && timestamp >= status.nextSyncAt)
      if (due && timestamp - lastRefresh >= 2500) {
        lastRefresh = timestamp
        refresh()
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [])

  async function collect() {
    setChecking(true)
    setNotice(null)
    const known = new Set(store.getState().db.entries.map(entry => entry.id))
    try {
      const result = await dshAdapter.syncInbox()
      await store.refreshInbox()
      setNow(Date.now())
      const count = store.getState().db.entries.filter(entry =>
        entry.notebookId === notebookId && entry.id.startsWith('mail:') && !known.has(entry.id)).length
      setNotice({ text: !result.enabled ? '请在「案头 → 共写邮箱」配置 IMAP 收信。'
        : count ? `已收取 ${count} 封回信。` : '这卷暂时没有新回信。' })
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : '收取回信失败，请重试', error: true })
    } finally { setChecking(false) }
  }

  const dueAt = inboxSchedule?.nextSyncAt
  const seconds = dueAt == null ? null : Math.max(0, Math.ceil((dueAt - now) / 1000))
  const status = !inboxSchedule ? '' : !inboxSchedule.enabled ? '自动收取未开启'
    : inboxSchedule.checking || seconds === 0 ? '正在收取回信…'
      : seconds === null ? '自动收取已开启' : `${seconds} 秒后自动收取`

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
      <button type="button" className="btn" disabled={checking} onClick={() => void collect()}>
        {checking ? '收取中…' : '立即收取回信'}
      </button>
      {status && <span style={{ fontSize: 12, color: 'var(--graphite)' }}>{status}</span>}
      {notice && <span role={notice.error ? 'alert' : 'status'}
        style={{ fontSize: 12, color: notice.error ? 'var(--danger)' : 'var(--graphite)' }}>{notice.text}</span>}
    </div>
  )
}
