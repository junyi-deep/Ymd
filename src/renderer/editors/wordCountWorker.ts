import { marked, Renderer } from 'marked'
import { wordCount } from './wordCount'

const escapes: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }

// Only strip markup emitted by Marked itself. User HTML and general HTML
// entities require the same DOM sanitization/decoding as plain-text copy.
function countMarkdown(text: string) {
  let requiresDOM = false
  const renderer = new Renderer()
  const originalHtml = renderer.html.bind(renderer)
  renderer.html = token => { requiresDOM = true; return originalHtml(token) }
  const html = marked.parse(text, { renderer, gfm: true, breaks: true, async: false })
  if (requiresDOM) return html
  const plain = html.replace(/<[^>]*>/g, '').replace(/&(#?\w+);/g, (source, name: string) => {
    if (Object.hasOwn(escapes, name)) return escapes[name]
    requiresDOM = true
    return source
  })
  return requiresDOM ? html : wordCount(plain)
}

self.onmessage = (event: MessageEvent<string>) => {
  self.postMessage(countMarkdown(event.data))
}
