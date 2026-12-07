import { useMemo } from 'react'
import { manuscriptHtml } from './manuscript'

export function ManuscriptPreview({ body, className = '' }: { body: string; className?: string }) {
  const html = useMemo(() => {
    try { return manuscriptHtml(body) }
    catch { return '' }
  }, [body])
  if (!html) return <div className={className}>{body}</div>
  return <div className={`${className} manuscript-prose`} onClick={event => {
    if (event.target instanceof Element && event.target.closest('a')) event.stopPropagation()
  }} dangerouslySetInnerHTML={{ __html: html }} />
}
