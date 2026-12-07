import { generateHTML, Mark, Node, resolveExtensions } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Markdown, MarkdownManager } from '@tiptap/markdown'

const localImage = /^\/plugins\/daily-book\/images\/[a-f0-9]{64}\.(png|jpg|gif|webp)$/

const ManuscriptImage = Node.create({
  name: 'image',
  inline: true,
  group: 'inline',
  atom: true,
  draggable: true,
  addAttributes() {
    return { src: { default: '' }, alt: { default: '' } }
  },
  parseHTML() {
    return [{
      tag: 'img[src]',
      getAttrs: element => localImage.test(element.getAttribute('src') ?? '') ? null : false,
    }]
  },
  renderHTML({ node }) {
    if (!localImage.test(node.attrs.src)) return ['span', {}, node.attrs.alt || '图片']
    return ['img', { src: node.attrs.src, alt: node.attrs.alt, loading: 'lazy', class: 'manuscript-image' }]
  },
  parseMarkdown(token, helpers) {
    if (localImage.test(token.href ?? '')) return helpers.createNode('image', { src: token.href, alt: token.text ?? '' })
    return { type: 'text', text: token.text || '图片' }
  },
  renderMarkdown(node) {
    const alt = String(node.attrs?.alt ?? '').replace(/[\[\]\\]/g, '\\$&').replace(/[\r\n]/g, ' ')
    return `![${alt}](${node.attrs?.src ?? ''})`
  },
})

const Highlight = Mark.create({
  name: 'highlight',
  parseHTML: () => [{ tag: 'mark' }],
  renderHTML: () => ['mark', 0],
  markdownTokenizer: {
    name: 'highlight',
    level: 'inline',
    start: source => source.indexOf('=='),
    tokenize(source, _tokens, lexer) {
      const match = /^==([^=\r\n]+)==/.exec(source)
      if (!match) return
      return { type: 'highlight', raw: match[0], tokens: lexer.inlineTokens(match[1]) }
    },
  },
  parseMarkdown(token, helpers) {
    return helpers.applyMark('highlight', helpers.parseInline(token.tokens ?? []))
  },
  renderMarkdown(node, helpers) {
    return `==${helpers.renderChildren(node)}==`
  },
})

export const manuscriptExtensions = [
  StarterKit.configure({ link: { openOnClick: false } }),
  ManuscriptImage,
  Highlight,
  Markdown,
]

const reader = new MarkdownManager({ extensions: resolveExtensions(manuscriptExtensions) })

export function manuscriptHtml(markdown: string) {
  return generateHTML(reader.parse(markdown), manuscriptExtensions)
}
