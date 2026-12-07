import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react'
import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import Placeholder from '@tiptap/extension-placeholder'
import type { SaveStatus } from '../data/types'
import { countWords } from '../data/util'
import { manuscriptExtensions } from './manuscript'

export interface LiteraryEditorProps {
  readonly docKey: string
  readonly value: string
  readonly onChange: (markdown: string) => void
  readonly onTypingChange?: (typing: boolean) => void
  readonly onFocusChange?: (focused: boolean) => void
  readonly placeholder?: string
  readonly saveStatus: SaveStatus
  readonly onRetrySave: () => void
}

type Format = 'bold' | 'italic' | 'underline' | 'strike' | 'highlight' | 'code'
type LinkKind = 'link' | 'video'
type Action = { label: string; kind: string; badge?: string; run: () => void }
type Span = { from: number; to: number }

const formats: readonly [Format, string, string][] = [
  ['bold', 'B', '加粗'], ['italic', 'I', '斜体'], ['underline', 'U', '下划线'],
  ['strike', 'S', '删除线'], ['highlight', '荧', '高亮'], ['code', '〈〉', '行内代码'],
]
const levels = [1, 2, 3, 4, 5, 6] as const
const holdSelection = (event: MouseEvent) => event.preventDefault()
const bubbleOptions = { placement: 'top' } as const

function slashAt(editor: Editor) {
  const { empty, $from, from } = editor.state.selection
  if (!empty || !$from.parent.isTextblock || $from.parent.type.name === 'codeBlock') return null
  const before = $from.parent.textBetween(0, $from.parentOffset)
  if (/https?:\/\/[^\s]*$/i.test(before)) return null
  const match = /[／/]([^\s/／]*)$/.exec(before)
  if (!match) return null
  const prefix = before.slice(0, match.index)
  if (/:\/?$/.test(prefix)) return null
  return { from: from - match[0].length, to: from, query: match[1] }
}

async function uploadImage(file: File) {
  const base = window.__DSH_PLUGIN_BASE__
  if (!base) throw new Error('请在 DSH 中打开日笺后插入本地图片')
  if (file.size > 8 * 1024 * 1024) throw new Error('单张图片上限为 8 MB')
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('无法读取图片'))
    reader.readAsDataURL(file)
  })
  const response = await fetch(base + '/images', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ data: url.slice(url.indexOf(',') + 1) }),
  })
  const body = await response.json()
  if (!response.ok || typeof body.url !== 'string') throw new Error(body.error || '图片保存失败')
  return body.url as string
}

export function LiteraryEditor({
  docKey, value, onChange, onTypingChange, onFocusChange, placeholder, saveStatus, onRetrySave,
}: LiteraryEditorProps) {
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const onTypingRef = useRef(onTypingChange)
  onTypingRef.current = onTypingChange
  const onFocusRef = useRef(onFocusChange)
  onFocusRef.current = onFocusChange

  const [isTyping, setIsTyping] = useState(false)
  const [toolbarHovered, setToolbarHovered] = useState(false)
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const markTyping = () => {
    setIsTyping(true)
    onTypingRef.current?.(true)
    clearTimeout(idleTimerRef.current)
    idleTimerRef.current = setTimeout(() => {
      setIsTyping(false)
      onTypingRef.current?.(false)
    }, 2200)
  }

  useEffect(() => {
    return () => {
      clearTimeout(idleTimerRef.current)
      onTypingRef.current?.(false)
      onFocusRef.current?.(false)
    }
  }, [docKey])

  const fileInput = useRef<HTMLInputElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const slashHandlerRef = useRef<(event: globalThis.KeyboardEvent) => boolean>(() => false)
  const lastPointerRef = useRef<{ x: number; y: number }>({ x: -1, y: -1 })
  const [dismissed, setDismissed] = useState('')
  const [selected, setSelected] = useState(0)
  const [link, setLink] = useState<{ kind: LinkKind; span: Span; url: string } | null>(null)
  const hasLinkDialog = link !== null
  const showBubble = useCallback(({ editor: current, from, to }: { editor: Editor; from: number; to: number }) =>
    current.isFocused && from !== to && !hasLinkDialog && !current.isActive('image'), [hasLinkDialog])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const editor = useEditor({
    extensions: [...manuscriptExtensions, Placeholder.configure({
      placeholder: placeholder ?? '在此落笔，输入 / 插入内容',
    })],
    content: value,
    contentType: 'markdown',
    shouldRerenderOnTransaction: true,
    editorProps: {
      attributes: { 'aria-label': '手稿正文' },
      handleKeyDown: (_view, event) => {
        if (slashHandlerRef.current(event)) return true
        markTyping()
        return false
      },
      handlePaste(_view, event) {
        const image = Array.from(event.clipboardData?.files ?? []).find(file => file.type.startsWith('image/'))
        if (!image) return false
        void addImages([image])
        return true
      },
      handleDrop(view, event, _slice, moved) {
        if (moved) return false
        const images = Array.from(event.dataTransfer?.files ?? []).filter(file => file.type.startsWith('image/'))
        if (!images.length) return false
        event.preventDefault()
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY })
        if (at) editor?.commands.setTextSelection(at.pos)
        void addImages(images)
        return true
      },
    },
    onUpdate: ({ editor: active }) => {
      markTyping()
      onChangeRef.current(active.getMarkdown())
    },
    onFocus: () => {
      onFocusRef.current?.(true)
    },
    onBlur: () => {
      setIsTyping(false)
      onTypingRef.current?.(false)
      onFocusRef.current?.(false)
    },
  }, [docKey])

  async function addImages(files: File[]) {
    if (!editor || editor.isDestroyed || busy || files.length === 0) return
    setError('')
    setBusy(true)
    try {
      for (const file of files) {
        const src = await uploadImage(file)
        if (editor.isDestroyed) return
        editor.chain().focus().insertContent([
          { type: 'image', attrs: { src, alt: file.name.replace(/\.[^.]+$/, '') } },
          { type: 'paragraph' },
        ]).run()
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '图片保存失败')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    const activeEl = menuRef.current?.querySelector('.menu-preview-item.active') as HTMLElement | null
    activeEl?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  if (!editor) return null
  const chain = () => editor.chain().focus()
  function openLink(kind: LinkKind) {
    if (!editor) return
    setError('')
    setLink({ kind, span: { from: editor.state.selection.from, to: editor.state.selection.to },
      url: kind === 'link' ? editor.getAttributes('link').href || '' : '' })
  }

  const actions: Action[] = [
    { label: '正文', kind: 'paragraph', badge: 'P', run: () => { chain().setParagraph().run() } },
    ...levels.map(level => ({
      label: `${level} 级标题`,
      kind: `h${level}`,
      badge: `H${level}`,
      run: () => { chain().setHeading({ level }).run() },
    })),
    { label: '引用', kind: 'quote', badge: '❝', run: () => { chain().toggleBlockquote().run() } },
    { label: '项目符号', kind: 'bullet', badge: '•', run: () => { chain().toggleBulletList().run() } },
    { label: '编号列表', kind: 'ordered', badge: '1.', run: () => { chain().toggleOrderedList().run() } },
    { label: '分隔线', kind: 'hr', badge: '—', run: () => { chain().setHorizontalRule().run() } },
    { label: '代码块', kind: 'code', badge: '</>', run: () => { chain().toggleCodeBlock().run() } },
    { label: '链接', kind: 'link', badge: '↗', run: () => openLink('link') },
    { label: '本地图片', kind: 'image', badge: '图', run: () => fileInput.current?.click() },
    { label: '视频链接', kind: 'video', badge: '▶', run: () => openLink('video') },
  ]
  const match = slashAt(editor)
  const identity = match ? `${match.from}:${match.query}` : ''
  const slash = match && identity !== dismissed ? match : null
  const options = slash ? actions.filter(action => action.label.includes(slash.query)) : []
  const active = Math.min(selected, options.length - 1)
  const coords = slash ? editor.view.coordsAtPos(slash.from) : null
  const toolbarQuiet = isTyping && !toolbarHovered && !slash && !link
  const surfaceRect = coords ? surface.current?.getBoundingClientRect() : null

  function choose(action: Action) {
    if (slash) chain().deleteRange(slash).run()
    setSelected(0)
    action.run()
  }

  slashHandlerRef.current = (event: globalThis.KeyboardEvent) => {
    if (!slash || event.isComposing || event.keyCode === 229) return false
    if (event.key === 'Escape') {
      setDismissed(identity)
      event.preventDefault()
      return true
    }
    if (!options.length) return false
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      setSelected((active + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length)
      event.preventDefault()
      return true
    }
    if (event.key === 'Enter') {
      choose(options[active])
      event.preventDefault()
      return true
    }
    setSelected(0)
    return false
  }

  function button(label: string, icon: string, run: () => void, active?: boolean, disabled?: boolean) {
    return <button key={label} type="button" className={`tb-btn${active ? ' active' : ''}`}
      title={label} aria-label={label} aria-pressed={active} disabled={disabled} onMouseDown={holdSelection} onClick={run}>
      {icon}
    </button>
  }

  function formatButtons(list: readonly [Format, string, string][]) {
    return list.map(([mark, icon, label]) => button(label, icon, () => chain().toggleMark(mark).run(), editor?.isActive(mark)))
  }

  function applyLink() {
    if (!link) return
    const text = link.url.trim()
    let url: URL
    try { url = new URL(text) } catch { setError('请输入完整的 http 或 https 链接'); return }
    if (!['http:', 'https:'].includes(url.protocol)) { setError('链接须使用 http 或 https'); return }
    const command = chain().setTextSelection(link.span)
    if (link.kind === 'video' || link.span.from === link.span.to) {
      command.insertContent({
        type: 'text', text: link.kind === 'video' ? '观看视频' : url.href,
        marks: [{ type: 'link', attrs: { href: url.href } }],
      }).run()
    } else command.setLink({ href: url.href }).run()
    setError('')
    setLink(null)
  }

  return (
    <div className="manuscript-editor">
      <div className={`literary-toolbar${toolbarQuiet ? ' is-quiet' : ''}`} role="toolbar" aria-label="手稿排版"
        onMouseEnter={() => {
          setToolbarHovered(true)
          setIsTyping(false)
          onTypingRef.current?.(false)
        }}
        onMouseLeave={() => setToolbarHovered(false)}>
        <div className="tb-left">
          {button('撤销', '↶', () => chain().undo().run(), undefined, !editor.can().undo())}
          {button('重做', '↷', () => chain().redo().run(), undefined, !editor.can().redo())}
          <select className="tb-btn" aria-label="段落样式" value={levels.find(level => editor.isActive('heading', { level })) ?? 0}
            onChange={event => {
              const level = levels.find(candidate => candidate === Number(event.target.value))
              if (level) chain().setHeading({ level }).run()
              else chain().setParagraph().run()
            }}>
            <option value={0}>正文</option>
            {levels.map(level => <option key={level} value={level}>{level} 级标题</option>)}
          </select>
          {formatButtons(formats)}
          {button('项目符号', '•', () => chain().toggleBulletList().run(), editor.isActive('bulletList'))}
          {button('编号列表', '1.', () => chain().toggleOrderedList().run(), editor.isActive('orderedList'))}
          {button('引用', '❝', () => chain().toggleBlockquote().run(), editor.isActive('blockquote'))}
          {button('链接', '链接', () => openLink('link'))}
          {button('插入本地图片', '图片', () => fileInput.current?.click(), undefined, busy)}
          {button('打开插入菜单', '插入 /', () => {
            const current = slashAt(editor)
            setDismissed('')
            setSelected(0)
            if (!current) {
              const { $from } = editor.state.selection
              const command = chain()
              if ($from.parent.type.name !== 'paragraph' || $from.parent.content.size) {
                command.insertContentAt($from.after(), { type: 'paragraph', content: [{ type: 'text', text: '/' }] }).run()
                return
              }
              command.insertContent('/').run()
            }
          })}
        </div>
      </div>
      <input ref={fileInput} type="file" hidden multiple accept="image/png,image/jpeg,image/gif,image/webp" aria-label="选择本地图片"
        onChange={event => {
          const files = Array.from(event.currentTarget.files ?? [])
          event.currentTarget.value = ''
          void addImages(files)
        }} />
      {link && <form className="manuscript-link" onSubmit={event => { event.preventDefault(); applyLink() }}>
        <input autoFocus type="url" aria-label={link.kind === 'video' ? '视频链接地址' : '链接地址'} value={link.url}
          onChange={event => setLink({ ...link, url: event.target.value })} placeholder="https://…" />
        <button className="tb-btn" type="submit">插入</button>
        <button className="tb-btn" type="button" onClick={() => { setLink(null); setError(''); editor.commands.focus() }}>取消</button>
        {link.kind === 'link' && editor.isActive('link') && <button className="tb-btn" type="button" onClick={() => {
          chain().setTextSelection(link.span).extendMarkRange('link').unsetLink().run()
          setLink(null)
        }}>移除链接</button>}
      </form>}
      {error && <p className="manuscript-error" role="alert">{error}</p>}
      {busy && <p role="status">图片保存中…</p>}
      <div ref={surface} className="ed-surface" onClick={() => {
        if (!editor.isFocused) editor.commands.focus('end')
      }}>
        <EditorContent editor={editor} className="manuscript-prose" />
        {slash && coords && surfaceRect && <div ref={menuRef} className="manuscript-menu" aria-label="插入内容" role="group"
          style={{ top: coords.bottom - surfaceRect.top + 6, left: Math.min(coords.left - surfaceRect.left, Math.max(0, surfaceRect.width - 256)) }}>
          {options.length ? options.map((action, index) => (
            <button
              key={action.label}
              type="button"
              className={`menu-preview-item kind-${action.kind}${index === active ? ' active' : ''}`}
              onMouseDown={holdSelection}
              onMouseMove={(e) => {
                if (e.clientX === lastPointerRef.current.x && e.clientY === lastPointerRef.current.y) return
                lastPointerRef.current = { x: e.clientX, y: e.clientY }
                if (selected !== index) setSelected(index)
              }}
              onClick={() => choose(action)}
            >
              <span className="menu-preview-sample">
                {action.kind === 'hr' ? (
                  <span className="menu-hr-sample">
                    <span>分隔线</span>
                    <span className="menu-hr-line" />
                  </span>
                ) : action.kind === 'bullet' ? (
                  <span>• 项目符号</span>
                ) : action.kind === 'ordered' ? (
                  <span>1. 编号列表</span>
                ) : (
                  action.label
                )}
              </span>
              {action.badge && <span className="menu-preview-badge">{action.badge}</span>}
            </button>
          )) : <span className="menu-empty-hint">没有匹配的项目</span>}
        </div>}
      </div>
      <footer className="manuscript-footer" aria-label="手稿字数和保存状态">
        <span>{countWords(value)} 字</span>
        <span>·</span>
        {saveStatus === 'saving' && <span>落墨保存中…</span>}
        {saveStatus === 'saved' && <span>已保存</span>}
        {saveStatus === 'error' && <button type="button" className="prompt-act-btn" onClick={onRetrySave}>保存失败，重试</button>}
      </footer>
      <BubbleMenu editor={editor} options={bubbleOptions} shouldShow={showBubble}>
        <div className="manuscript-bubble" role="toolbar" aria-label="选中文字排版">
          {formatButtons(formats.slice(0, 5))}
          {button('为选中文字添加链接', '链接', () => openLink('link'))}
        </div>
      </BubbleMenu>
    </div>
  )
}
