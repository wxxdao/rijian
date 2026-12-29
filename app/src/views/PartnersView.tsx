import { useEffect, useState } from 'react'
import { AnimatePresence } from 'motion/react'
import { MotionDrawer, MotionModal, SmoothCollapse } from '../components/MotionPrimitives'
import { AI_PERSONA_TEMPLATES } from '../data/seed'
import { store, useStore } from '../data/store'
import type { Notebook } from '../data/types'
import { dshAdapter, type CollabInvitation } from '../services/dshAdapter'
import { exportMonthlySheetMarkdown, downloadText, monthOf, today } from '../data/util'

export interface PartnersViewProps {
  readonly openDrawerInitially?: boolean
  readonly onClearInitialDrawer?: () => void
  readonly onEnterCollab: (notebookId: string) => void
}

export function PartnersView({
  openDrawerInitially,
  onClearInitialDrawer,
  onEnterCollab,
}: PartnersViewProps) {
  const { db } = useStore()
  const [drawerOpen, setDrawerOpen] = useState(Boolean(openDrawerInitially))
  const [editingNb, setEditingNb] = useState<Notebook | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const [discarding, setDiscarding] = useState<CollabInvitation | null>(null)
  const [confirmDeleteNb, setConfirmDeleteNb] = useState<Notebook | null>(null)
  const [invitations, setInvitations] = useState<CollabInvitation[]>([])
  const [accepting, setAccepting] = useState<CollabInvitation | null>(null)
  const [myPenName, setMyPenName] = useState('')
  const [mySeal, setMySeal] = useState('')
  const [mailBusy, setMailBusy] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)

  // 表单状态
  const [partnerType, setPartnerType] = useState<'human' | 'ai'>('human')
  const [partnerName, setPartnerName] = useState('')
  const [monogram, setMonogram] = useState('')
  const [email, setEmail] = useState('')
  const [persona, setPersona] = useState<string>(AI_PERSONA_TEMPLATES[0].persona)
  const [sharedTheme, setSharedTheme] = useState('')
  const [bookTitle, setBookTitle] = useState('')
  const sendingInvite = !editingNb && partnerType === 'human'
  const invitedBook = editingNb?.id.startsWith('invite:') ?? false
  const isHost = Boolean(window.__DSH_PLUGIN_BASE__)

  useEffect(() => {
    if (!isHost) return
    let active = true
    const refresh = () => {
      void dshAdapter.loadInvitations().then(result => {
        if (active) setInvitations(result.invitations)
      }).catch(() => {})
    }
    refresh()
    const timer = window.setInterval(refresh, 15_000)
    return () => { active = false; window.clearInterval(timer) }
  }, [isHost])

  async function runMail(work: () => Promise<void>) {
    setMailBusy(true)
    setNotice(null)
    try { await work() }
    catch (error) {
      setNotice({ text: error instanceof Error ? error.message : '共写邀请暂不可用，请重试', error: true })
    } finally { setMailBusy(false) }
  }

  async function reloadInvitations() {
    const result = await dshAdapter.loadInvitations()
    setInvitations(result.invitations)
    await store.refreshInbox()
  }

  async function sendInvitation(values: { email: string; theme: string; title: string }) {
    await runMail(async () => {
      if (!await store.flush()) throw new Error('请先保存书稿后再发起邀请')
      await dshAdapter.submitInvitation({ action: 'send', ...values })
      closeDrawer()
      await reloadInvitations()
      setNotice({ text: '邀请已寄出，等对方填写笔名并确认。' })
    })
  }

  async function acceptInvitation() {
    if (!accepting) return
    await runMail(async () => {
      await dshAdapter.submitInvitation({ action: 'accept', id: accepting.id, penName: myPenName, monogram: mySeal })
      setAccepting(null)
      await reloadInvitations()
      setNotice({ text: '确认已寄出，共写卷已建立。' })
    })
  }

  const openForCreate = () => {
    setNotice(null)
    setEditingNb(null)
    setPartnerType('human')
    setPartnerName('')
    setMonogram('')
    setEmail('')
    setPersona(AI_PERSONA_TEMPLATES[0].persona)
    setSharedTheme('')
    setBookTitle('')
    setDrawerOpen(true)
  }

  const openForEdit = (nb: Notebook) => {
    setEditingNb(nb)
    setPartnerType(nb.partner.type)
    setPartnerName(nb.partner.name)
    setMonogram(nb.partner.monogram)
    setBookTitle(nb.name)
    setSharedTheme(nb.theme)
    if (nb.partner.type === 'human') {
      setEmail(nb.partner.email)
    } else {
      setPersona(nb.partner.persona)
    }
    setDrawerOpen(true)
  }

  const closeDrawer = () => {
    setDrawerOpen(false)
    onClearInitialDrawer?.()
  }

  const handleSavePartner = () => {
    if (sendingInvite) {
      return void sendInvitation({ email: email.trim(), theme: sharedTheme.trim(), title: bookTitle.trim() })
    }
    if (!partnerName.trim()) return
    const seal = (monogram.trim() || partnerName.trim()[0] || '友').slice(0, 1)
    const partnerObj =
      partnerType === 'human'
        ? ({
            type: 'human',
            name: partnerName.trim(),
            monogram: seal,
            email: email.trim() || 'friend@example.com',
          } as const)
        : ({
            type: 'ai',
            name: partnerName.trim(),
            monogram: seal,
            persona: persona.trim() || AI_PERSONA_TEMPLATES[0].persona,
          } as const)

    const nbTitle = bookTitle.trim() || `与${partnerName.trim()}共写卷`

    if (editingNb) {
      store.updateNotebook(editingNb.id, {
        name: nbTitle,
        partner: partnerObj,
        theme: sharedTheme.trim(),
      })
    } else {
      const newId = store.addNotebook({
        name: nbTitle,
        partner: partnerObj,
        theme: sharedTheme.trim(),
      })
      if (sharedTheme.trim()) {
        const curM = monthOf(today())
        store.setMonthTheme({
          key: `${newId}:${curM}`,
          month: curM,
          text: sharedTheme.trim(),
          source: 'manual',
        })
      }
    }
    closeDrawer()
  }

  const countCoWriteDays = (nbId: string): number => {
    const dates = new Set(
      db.entries.filter((e) => e.notebookId === nbId && e.body.trim()).map((e) => e.date),
    )
    return dates.size
  }

  const activeList = db.notebooks.filter((n) => !n.archived)
  const archivedList = db.notebooks.filter((n) => n.archived)
  const tabName = db.settings.navLabels.partners || '同砚'

  return (
    <div className="column-page">
      <header className="page-head">
        <div>
          <h1 className="page-title">{tabName}</h1>
        </div>
        <button type="button" className="btn primary" onClick={openForCreate}>
          + 结交新{tabName}
        </button>
      </header>

      {isHost && (
        <section className="section-block" aria-label="共写邀请">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <h2 className="section-label">共写邀请</h2>
            <button type="button" className="btn" disabled={mailBusy} onClick={() => void runMail(async () => {
              const result = await dshAdapter.syncInbox()
              await reloadInvitations()
              const updates = [
                result.invitations ? `收到了 ${result.invitations} 封邀请` : '',
                result.confirmations ? `收到了 ${result.confirmations} 封确认` : '',
              ].filter(Boolean)
              setNotice({ text: !result.enabled ? '请先到「案头 → 共写邮箱」开启自动收录。'
                : updates.length ? updates.join('，') + '。'
                  : '收件箱里没有新的共写邀请或确认。如果邮件在垃圾箱或其他文件夹，请移回收件箱后再收取。' })
            })}>收取邀请</button>
          </div>
          {invitations.map(invite => (
            <div key={invite.id} className="partner-card" style={{ marginTop: 10 }}>
              <div>
                <div className="partner-name">{invite.title}</div>
                <div className="partner-meta">{invite.theme} · {invite.direction === 'incoming'
                  ? `${invite.penName}（${invite.email}）` : invite.email}</div>
              </div>
              {invite.direction === 'incoming'
                ? <button type="button" className="btn primary" disabled={mailBusy} onClick={() => {
                  setNotice(null)
                  setMyPenName('')
                  setMySeal('')
                  setAccepting(invite)
                }}>回应邀请</button>
                : <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                  {invite.status === 'sent' && <span className="partner-meta">等待对方确认</span>}
                  <button type="button" className="btn" disabled={mailBusy} onClick={() => void runMail(async () => {
                    await dshAdapter.submitInvitation({ action: 'resend', id: invite.id })
                    await reloadInvitations()
                    setNotice({ text: '邀请已重新寄出。' })
                  })}>重新发送</button>
                  <button type="button" className="btn" disabled={mailBusy}
                    onClick={() => setDiscarding(invite)}>删除邀请</button>
                </div>}
            </div>
          ))}
        </section>
      )}
      {notice && !drawerOpen && !accepting && !confirmDeleteNb &&
        <p role={notice.error ? 'alert' : 'status'} className="page-sub">{notice.text}</p>}

      {activeList.length === 0 ? (
        <div
          style={{
            padding: '48px 24px',
            textAlign: 'center',
            background: 'var(--paper)',
            border: '1px solid var(--sand)',
            borderRadius: 4,
          }}
        >
          <p style={{ fontFamily: 'var(--font-literary)', fontSize: 17, marginBottom: 14 }}>
            尚未建立共写卷。发一封邀请，或添加 AI 同砚。
          </p>
          <button type="button" className="btn primary" onClick={openForCreate}>
            + 添加第一位合作人
          </button>
        </div>
      ) : (
        <div className="partner-grid">
          {activeList.map((nb) => (
            <div key={nb.id} className="partner-card hover-lift-card">
              <div className="partner-card-left">
                <div className="partner-avatar">{nb.partner.monogram}</div>
                <div>
                  <div className="partner-name-row">
                    <span className="partner-name">{nb.partner.name}</span>
                    <span className="badge-subtle">
                      {nb.partner.type === 'human' ? '真人书信' : 'AI 同砚'}
                    </span>
                    <span style={{ fontSize: 12, color: 'var(--graphite)' }}>《{nb.name}》</span>
                  </div>
                  <div className="partner-meta">
                    {nb.partner.type === 'human' ? nb.partner.email : nb.partner.persona}
                  </div>
                  <div className="partner-meta" style={{ marginTop: 6 }}>
                    共同主题：{nb.theme || '随心漫谈'} · 已共写 {countCoWriteDays(nb.id)} 天
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                <div className="card-hover-actions">
                  <button type="button" className="btn ghost" onClick={() => openForEdit(nb)}>
                    修订
                  </button>
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() => store.updateNotebook(nb.id, { archived: true })}
                  >
                    归档
                  </button>
                  <button
                    type="button"
                    className="btn ghost danger"
                    onClick={() => setConfirmDeleteNb(nb)}
                  >
                    删除
                  </button>
                </div>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => onEnterCollab(nb.id)}
                >
                  展卷共写
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {archivedList.length > 0 && (
        <div style={{ marginTop: 28 }}>
          <button
            type="button"
            className="prompt-act-btn"
            style={{ fontSize: 13 }}
            onClick={() => setShowArchived((v) => !v)}
          >
            {showArchived ? '▾' : '▸'} 已归档书卷 ({archivedList.length})
          </button>

          <SmoothCollapse show={showArchived}>
            <div className="partner-grid" style={{ marginTop: 12, opacity: 0.85 }}>
              {archivedList.map((nb) => (
                <div key={nb.id} className="partner-card hover-lift-card">
                  <div className="partner-card-left">
                    <div className="partner-avatar">{nb.partner.monogram}</div>
                    <div>
                      <div className="partner-name">{nb.partner.name}</div>
                      <div className="partner-meta">已归档 · 共写 {countCoWriteDays(nb.id)} 天</div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => store.updateNotebook(nb.id, { archived: false })}
                    >
                      启封恢复
                    </button>
                    <button
                      type="button"
                      className="btn ghost danger"
                      onClick={() => setConfirmDeleteNb(nb)}
                    >
                      彻底删除
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </SmoothCollapse>
        </div>
      )}

      {/* 右侧滑出抽屉：添加 / 编辑合作人 */}
      <AnimatePresence>
        {drawerOpen && (
          <MotionDrawer onClose={() => { if (!mailBusy) closeDrawer() }}>
            <h2 className="page-title" style={{ fontSize: 24, marginBottom: 6 }}>
              {editingNb ? '修订同砚信息' : `结交新${tabName}`}
            </h2>
            <p className="page-sub" style={{ marginBottom: 20 }}>
              {sendingInvite ? '对方会在自己的日笺里填笔名，确认后共写卷才会建立。' : '设置共写卷的名称与主题。'}
            </p>

            {!invitedBook && <div className="segmented" style={{ marginBottom: 22, alignSelf: 'flex-start' }}>
              <button
                type="button"
                className={partnerType === 'human' ? 'on' : ''}
                onClick={() => setPartnerType('human')}
              >
                真人书信搭档
              </button>
              <button
                type="button"
                className={partnerType === 'ai' ? 'on' : ''}
                onClick={() => setPartnerType('ai')}
              >
                AI 唱和同砚
              </button>
            </div>}

            {!sendingInvite && !invitedBook && <div className="two-col" style={{ gap: 16, marginBottom: 16 }}>
              <div>
                <label style={{ fontSize: 12, color: 'var(--graphite)' }}>对方称呼 / 笔名 *</label>
                <input
                  className="underline-input"
                  placeholder="如：林溪、夜航船"
                  value={partnerName}
                  onChange={(e) => setPartnerName(e.target.value)}
                />
              </div>
              <div>
                <label style={{ fontSize: 12, color: 'var(--graphite)' }}>印章首字 / Logo 字</label>
                <input
                  className="underline-input"
                  maxLength={2}
                  placeholder="默认取首字"
                  value={monogram}
                  onChange={(e) => setMonogram(e.target.value)}
                />
              </div>
            </div>}

            {partnerType === 'human' ? !invitedBook && (
              <div style={{ marginBottom: 16 }}>
                <label style={{ fontSize: 12, color: 'var(--graphite)' }}>对方收信邮箱 *</label>
                <input
                  type="email"
                  className="underline-input"
                  placeholder="friend@example.com"
                  value={email}
                  disabled={mailBusy}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            ) : (
              <div style={{ marginBottom: 16 }}>
                <label
                  style={{ fontSize: 12, color: 'var(--graphite)', display: 'block', marginBottom: 8 }}
                >
                  内置文学人设模板（点击套用）
                </label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
                  {AI_PERSONA_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.label}
                      type="button"
                      className="btn"
                      style={{ padding: '4px 10px', fontSize: 12 }}
                      onClick={() => {
                        if (!partnerName.trim()) setPartnerName(tpl.label)
                        setMonogram(tpl.monogram)
                        setPersona(tpl.persona)
                      }}
                    >
                      {tpl.label}
                    </button>
                  ))}
                </div>
                <label
                  style={{ fontSize: 12, color: 'var(--graphite)', display: 'block', marginBottom: 6 }}
                >
                  说话风格与人设描述
                </label>
                <textarea
                  className="box-textarea"
                  rows={4}
                  value={persona}
                  onChange={(e) => setPersona(e.target.value)}
                />
              </div>
            )}

            <div style={{ marginBottom: 16 }}>
              <label style={{ fontSize: 12, color: 'var(--graphite)' }}>共写卷名称（选填）</label>
              <input
                className="underline-input"
                placeholder="如：冬日通信集、甲板夜话"
                value={bookTitle}
                onChange={(e) => setBookTitle(e.target.value)}
              />
            </div>

            <div style={{ marginBottom: 24 }}>
              <label style={{ fontSize: 12, color: 'var(--graphite)' }}>{sendingInvite ? '共同月主题 *' : '共同月主题（选填）'}</label>
              <input
                className="underline-input"
                placeholder="如：秘密、日常微光"
                value={sharedTheme}
                maxLength={sendingInvite ? 120 : undefined}
                disabled={mailBusy}
                onChange={(e) => setSharedTheme(e.target.value)}
              />
            </div>

            {notice && <p role={notice.error ? 'alert' : 'status'} className="page-sub">{notice.text}</p>}
            <div style={{ marginTop: 'auto', display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn ghost" disabled={mailBusy} onClick={closeDrawer}>
                取消
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={mailBusy || (sendingInvite ? !email.trim() || !sharedTheme.trim() : !partnerName.trim())}
                onClick={handleSavePartner}
              >
                {sendingInvite ? mailBusy ? '寄送中…' : '保存并寄出邀请' : editingNb ? '保存修订' : '结为同砚'}
              </button>
            </div>
          </MotionDrawer>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {discarding && <MotionModal onClose={() => setDiscarding(null)}>
          <h3 className="page-title" style={{ fontSize: 22 }}>删除《{discarding.title}》的邀请？</h3>
          <p className="page-sub" style={{ marginBlock: 16, overflowWrap: 'anywhere' }}>
            删除后，本机将忽略 {discarding.email} 对这封邀请的确认。已投递的邮件无法撤回。
          </p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" onClick={() => setDiscarding(null)}>取消</button>
            <button type="button" className="btn primary" disabled={mailBusy} onClick={() => void runMail(async () => {
              setDiscarding(null)
              await dshAdapter.submitInvitation({ action: 'discard', id: discarding.id })
              setInvitations(items => items.filter(item => item.id !== discarding.id))
              setNotice({ text: '已删除邀请。' })
            })}>确认删除</button>
          </div>
        </MotionModal>}
        {accepting && <MotionModal onClose={() => { if (!mailBusy) setAccepting(null) }} disableBackdropClose={mailBusy}>
          <h3 className="page-title" style={{ fontSize: 22 }}>接受共写邀请</h3>
          <p className="page-sub" style={{ marginBottom: 16 }}>{accepting.penName} 邀请你共写《{accepting.title}》</p>
          <p className="page-sub" style={{ marginBottom: 16 }}>共写主题　{accepting.theme}</p>
          <div className="two-col" style={{ gap: 12, marginBottom: 20 }}>
            <label>我的笔名 *
              <input className="underline-input" value={myPenName} maxLength={48} disabled={mailBusy}
                onChange={event => setMyPenName(event.target.value)} />
            </label>
            <label>我的印章字
              <input className="underline-input" value={mySeal} placeholder="默认取笔名首字" maxLength={2} disabled={mailBusy}
                onChange={event => setMySeal(event.target.value)} />
            </label>
          </div>
          {notice && <p role={notice.error ? 'alert' : 'status'} className="page-sub">{notice.text}</p>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn ghost" disabled={mailBusy} onClick={() => setAccepting(null)}>稍后再说</button>
            <button type="button" className="btn primary" disabled={!myPenName.trim() || mailBusy}
              onClick={() => void acceptInvitation()}>{mailBusy ? '正在寄回确认…' : '确认并寄回'}</button>
          </div>
        </MotionModal>}
      </AnimatePresence>

      {/* 删除二次确认弹窗 */}
      <AnimatePresence>
        {confirmDeleteNb && (
          <MotionModal onClose={() => setConfirmDeleteNb(null)}>
            <h3 className="page-title" style={{ fontSize: 21, marginBottom: 8 }}>
              确认删除「{confirmDeleteNb.partner.name}」共写卷？
            </h3>
            <p className="page-sub" style={{ marginBottom: 20 }}>
              删除后该共写卷内的往来手稿也将一并移除。建议删除前先导出备份。
            </p>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  const md = exportMonthlySheetMarkdown(db, monthOf(today()), confirmDeleteNb)
                  downloadText(`${confirmDeleteNb.name}-备份.md`, md)
                }}
              >
                先导出本月备份 (.md)
              </button>
              <div style={{ display: 'flex', gap: 8 }}>
                {notice && <p role={notice.error ? 'alert' : 'status'} className="page-sub">{notice.text}</p>}
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => setConfirmDeleteNb(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="btn primary"
                  style={{ background: 'var(--danger)', borderColor: 'var(--danger)' }}
                  disabled={mailBusy}
                  onClick={() => void runMail(async () => {
                    await store.deleteNotebook(confirmDeleteNb.id)
                    setConfirmDeleteNb(null)
                  })}
                >
                  确认删除
                </button>
              </div>
            </div>
          </MotionModal>
        )}
      </AnimatePresence>
    </div>
  )
}
