import { revisionOf } from '../data/sharedPrompt'
import { useState, type ChangeEvent } from 'react'
import { MotionModal } from './MotionPrimitives'
import { dshAdapter } from '../services/dshAdapter'
import { store, useStore } from '../data/store'
import type { Entry, Notebook } from '../data/types'

export interface SendMailModalProps {
  readonly notebook: Notebook
  readonly date: string
  readonly draftBody: string
  readonly onCommitAndClearDraft: (body?: string) => void
  readonly onClose: () => void
}

export function SendMailModal({
  notebook,
  date,
  draftBody,
  onCommitAndClearDraft,
  onClose,
}: SendMailModalProps) {
  const partnerEmail = notebook.partner.type === 'human' ? notebook.partner.email : ''
  const mailBody = draftBody.trim().replace(/&amp;/g, '&')
  const [to, setTo] = useState(partnerEmail)
  const [subject, setSubject] = useState(
    `${Array.from(notebook.name.replace(/\s+/g, ' ').trim() || '日笺').slice(0, 100).join('')} · ${date}`,
  )
  const [phase, setPhase] = useState<'idle' | 'sending' | 'accepted' | 'error'>('idle')
  const [note, setNote] = useState('')
  const locked = phase === 'sending' || phase === 'accepted'

  const [editableMailBody, setEditableMailBody] = useState(mailBody)

  const handleSend = async () => {
    setPhase('sending')
    setNote('')
    try {
      const topic = store.getState().db.prompts[`${notebook.id}:${date}`]
      const prompt = topic && to.trim().toLowerCase() === partnerEmail.trim().toLowerCase()
        ? { text: topic.text, revision: revisionOf(topic) } : undefined
      await dshAdapter.sendMail({ to: to.trim(), subject: subject.trim(), body: editableMailBody,
        collab: { date, prompt, notebook: notebook.name, bookId: notebook.id.startsWith('invite:') ? notebook.id : undefined } })
    } catch (error) {
      setPhase('error')
      setNote(error instanceof Error ? error.message : '邮件发送失败，请稍后重试')
      return
    }
    onCommitAndClearDraft(editableMailBody === mailBody && draftBody.trim() ? draftBody : editableMailBody)
    setPhase('accepted')
    setNote('发信服务器已接收邮件。')
  }

  return (
    <MotionModal onClose={onClose} disableBackdropClose={phase === 'sending'}>
        <h3 className="page-title" style={{ fontSize: 22, marginBottom: 6 }}>
          寄出尺素 · {notebook.partner.name}
        </h3>
        <div style={{ marginBottom: 16 }}>
          <label style={{ fontSize: 12, color: 'var(--graphite)', display: 'block', marginBottom: 6 }} htmlFor="co-writing-mail-body">正文</label>
          <textarea id="co-writing-mail-body"
            className="box-textarea"
            rows={7}
            disabled={locked}
            value={editableMailBody}
            placeholder="写下想寄出的正文…"
            onChange={(e) => setEditableMailBody(e.target.value)}
          />
        </div>

        <details style={{ marginBottom: 16 }}>
          <summary style={{ fontSize: 12, color: 'var(--graphite)', cursor: 'pointer' }}>收件信息</summary>
          <label style={{ display: 'block', marginTop: 8, fontSize: 12, color: 'var(--graphite)' }}>收件邮箱
            <input type="email" disabled={locked} className="underline-input" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <label style={{ display: 'block', marginTop: 8, fontSize: 12, color: 'var(--graphite)' }}>邮件主题
            <input className="underline-input" disabled={locked} maxLength={240}
              value={subject} onChange={(e) => setSubject(e.target.value)} />
          </label>
        </details>

        {note && (
          <p role={phase === 'error' ? 'alert' : 'status'} style={{ fontSize: 12.5, color: 'var(--accent)', marginBottom: 14 }}>{note}</p>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button type="button" className="btn ghost" disabled={phase === 'sending'} onClick={onClose}>
            关闭
          </button>
          {editableMailBody.trim() && !locked && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                onCommitAndClearDraft(editableMailBody === mailBody && draftBody.trim() ? draftBody : editableMailBody)
                onClose()
              }}
            >
              仅定稿
            </button>
          )}
          {phase !== 'accepted' && (
            <button type="button" className="btn primary" onClick={() => void handleSend()}
              disabled={phase === 'sending' || !to.trim() || !subject.trim() || !editableMailBody.trim()}>
              {phase === 'sending' ? '寄送中…' : to.trim().toLowerCase() === partnerEmail.trim().toLowerCase()
                ? `寄给 ${notebook.partner.name}` : '寄出正文'}
            </button>
          )}
        </div>
    </MotionModal>
  )
}

export interface ReceiveReplyModalProps {
  readonly notebook: Notebook
  readonly defaultDate: string
  readonly promptText: string
  readonly existingPartnerEntries: readonly Entry[]
  readonly onClose: () => void
}

export function ReceiveReplyModal({
  notebook,
  defaultDate,
  promptText,
  existingPartnerEntries,
  onClose,
}: ReceiveReplyModalProps) {
  const [targetDate, setTargetDate] = useState(defaultDate)
  const [content, setContent] = useState('')
  const [conflictMode, setConflictMode] = useState<'append' | 'replace'>('append')
  const [fileErr, setFileErr] = useState<string | null>(null)

  const handleFileImport = async (e: ChangeEvent<HTMLInputElement>) => {
    setFileErr(null)
    const file = e.target.files?.[0]
    if (!file) return
    if (!/\.(txt|md|markdown)$/i.test(file.name)) {
      setFileErr('仅支持导入 .txt 或 .md 文本文件，亦可直接粘贴回信正文。')
      return
    }
    try {
      const text = await file.text()
      setContent(text)
    } catch {
      setFileErr('文件读取失败，请直接手动粘贴正文。')
    }
  }

  const handleConfirm = () => {
    if (!content.trim()) return
    const replaceId =
      conflictMode === 'replace' && existingPartnerEntries.length > 0
        ? existingPartnerEntries[existingPartnerEntries.length - 1].id
        : undefined

    store.appendStreamEntry({
      notebookId: notebook.id,
      date: targetDate,
      author: 'partner',
      authorName: notebook.partner.name,
      title: promptText,
      body: content.trim(),
      replaceEntryId: replaceId,
    })
    onClose()
  }

  return (
    <MotionModal onClose={onClose}>
        <h3 className="page-title" style={{ fontSize: 22, marginBottom: 6 }}>
          收录回信 · {notebook.partner.name}
        </h3>
        <p className="page-sub" style={{ marginBottom: 18 }}>
          确认后将直接以「{notebook.partner.name}」署名追加至对应日期的正文流中。
        </p>

        <div className="two-col" style={{ marginBottom: 14 }}>
          <div>
            <label style={{ fontSize: 12, color: 'var(--graphite)' }}>归入日期</label>
            <input
              type="date"
              className="underline-input"
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
            />
          </div>
          <div>
            <label style={{ fontSize: 12, color: 'var(--graphite)', display: 'block', marginBottom: 6 }}>
              从文件导入 (.txt / .md)
            </label>
            <input type="file" accept=".txt,.md,.markdown" onChange={handleFileImport} />
          </div>
        </div>

        {fileErr && <p style={{ fontSize: 12, color: 'var(--danger)' }}>{fileErr}</p>}

        {existingPartnerEntries.length > 0 && targetDate === defaultDate && (
          <div style={{ marginBottom: 14 }}>
            <span style={{ fontSize: 12, color: 'var(--graphite)', marginRight: 10 }}>
              当日已有 {existingPartnerEntries.length} 段回稿：
            </span>
            <div className="segmented">
              <button
                type="button"
                className={conflictMode === 'append' ? 'on' : ''}
                onClick={() => setConflictMode('append')}
              >
                并存顺延追加
              </button>
              <button
                type="button"
                className={conflictMode === 'replace' ? 'on' : ''}
                onClick={() => setConflictMode('replace')}
              >
                替换上一段回稿
              </button>
            </div>
          </div>
        )}

        <div style={{ marginBottom: 18 }}>
          <label style={{ fontSize: 12, color: 'var(--graphite)', display: 'block', marginBottom: 6 }}>
            回信正文
          </label>
          <textarea
            className="box-textarea"
            rows={7}
            placeholder={`在此粘贴 ${notebook.partner.name} 的回信内容…`}
            value={content}
            onChange={(e) => setContent(e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button type="button" className="btn ghost" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={!content.trim()}
            onClick={handleConfirm}
          >
            收入月纸正文
          </button>
        </div>
    </MotionModal>
  )
}

export interface AiReplyModalProps {
  readonly notebook: Notebook
  readonly date: string
  readonly promptText: string
  readonly myCombinedContent: string
  readonly onCommitMyDraftFirst: () => void
  readonly onClose: () => void
}

export function AiReplyModal({
  notebook,
  date,
  promptText,
  myCombinedContent,
  onCommitMyDraftFirst,
  onClose,
}: AiReplyModalProps) {
  const { db } = useStore()
  const [mode, setMode] = useState<'same-prompt' | 'respond-to-mine'>(
    myCombinedContent.trim() ? 'respond-to-mine' : 'same-prompt',
  )
  const [preview, setPreview] = useState('')
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const handleGenerate = async () => {
    setLoading(true)
    setErr(null)
    try {
      const text = await dshAdapter.generatePartnerReply({
        notebook,
        mode,
        promptText,
        myContent: myCombinedContent,
        penName: db.settings.penName,
      })
      setPreview(text)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'AI 暂不可用')
    } finally {
      setLoading(false)
    }
  }

  const handleAccept = () => {
    if (!preview.trim()) return
    onCommitMyDraftFirst()
    store.appendStreamEntry({
      notebookId: notebook.id,
      date,
      author: 'ai',
      authorName: notebook.partner.name,
      title: promptText,
      body: preview.trim(),
    })
    onClose()
  }

  return (
    <MotionModal onClose={onClose}>
        <h3 className="page-title" style={{ fontSize: 22, marginBottom: 6 }}>
          请 {notebook.partner.name}（AI 同砚）落笔
        </h3>
        <p className="page-sub" style={{ marginBottom: 16 }}>
          {notebook.partner.type === 'ai' ? notebook.partner.persona : ''}
        </p>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
          <div className="segmented">
            <button
              type="button"
              className={mode === 'same-prompt' ? 'on' : ''}
              onClick={() => setMode('same-prompt')}
            >
              同题写一篇
            </button>
            <button
              type="button"
              className={mode === 'respond-to-mine' ? 'on' : ''}
              disabled={!myCombinedContent.trim()}
              onClick={() => setMode('respond-to-mine')}
            >
              读我的稿再回信
            </button>
          </div>
          <button type="button" className="btn" disabled={loading} onClick={handleGenerate}>
            {loading ? '构思中…' : preview ? '重新生成' : '生成回信预览'}
          </button>
        </div>

        {err && <p style={{ fontSize: 12.5, color: 'var(--danger)' }}>{err}</p>}

        <textarea
          className="box-textarea"
          rows={7}
          placeholder="点击上方「生成回信预览」，可在此审阅或微调后再收入月纸…"
          value={preview}
          onChange={(e) => setPreview(e.target.value)}
        />

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
          <button type="button" className="btn ghost" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={!preview.trim()}
            onClick={handleAccept}
          >
            以「{notebook.partner.name} · AI」署名收入月纸
          </button>
        </div>
    </MotionModal>
  )
}
