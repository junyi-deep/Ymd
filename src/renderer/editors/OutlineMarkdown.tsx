import { memo, useLayoutEffect, useRef } from 'react'
import { parser as markdownParser } from '@lezer/markdown'
import { Marked, marked, type Links } from 'marked'
import { markdownBody } from './markdownExtras'
import { sanitizeMarkdownHtml } from './markdownHtml'
import { compactMarkdownLinks } from './markdownLinks'
import { decodeImageAttribute, markdownImageLine, readHtmlImage } from './markdownImageSyntax'
import { createMarkdownImage, displayMath, mountBlockPreview, type PreviewImage } from './markdownPreviewMedia'
import { diagramKind, type PreviewBlockKind } from './renderDiagram'
import { outlineDiagramEditEvent } from './mediaPreview'

const previews = new WeakMap<HTMLElement, { observer: IntersectionObserver; pending: Map<Element, () => void> }>()

function deferPreview(scroll: HTMLElement, view: HTMLElement, render: () => void) {
  let queue = previews.get(scroll)
  if (!queue) {
    const pending = new Map<Element, () => void>()
    const observer = new IntersectionObserver(items => {
      for (const item of items) {
        if (!item.isIntersecting) continue
        observer.unobserve(item.target)
        const paint = pending.get(item.target)
        pending.delete(item.target)
        paint?.()
      }
    }, { root: scroll, rootMargin: '450px 0px' })
    queue = { observer, pending }
    previews.set(scroll, queue)
  }
  queue.pending.set(view, render)
  queue.observer.observe(view)
  return () => {
    queue.observer.unobserve(view)
    queue.pending.delete(view)
    if (!queue.pending.size) {
      queue.observer.disconnect()
      if (previews.get(scroll) === queue) previews.delete(scroll)
    }
  }
}

export function outlineReferences(text: string) {
  return text.includes(']:') ? JSON.stringify(marked.lexer(markdownBody(text)).links) : ''
}

function highlightMatch(output: DocumentFragment, source: string, { from, to }: { from: number; to: number }) {
  const text = source.slice(from, to)
  if (!text) return false
  if (source.indexOf(text) !== from || source.lastIndexOf(text) !== from) {
    let node = markdownParser.parse(source).resolveInner(from, 1)
    while (node.name !== 'Link' && node.parent) node = node.parent
    const [open, close] = node.getChildren('LinkMark')
    if (node.name !== 'Link' || !open || !close || from < open.to || to > close.from) return false
  }
  const iterator = document.createTreeWalker(output, NodeFilter.SHOW_TEXT)
  let hit: { node: Text; offset: number } | undefined
  for (let node = iterator.nextNode() as Text | null; node; node = iterator.nextNode() as Text | null) {
    const offset = node.data.indexOf(text)
    if (offset < 0) continue
    if (hit || node.data.lastIndexOf(text) !== offset) return false
    hit = { node, offset }
  }
  if (!hit) return false
  const range = document.createRange()
  range.setStart(hit.node, hit.offset)
  range.setEnd(hit.node, hit.offset + text.length)
  range.surroundContents(document.createElement('mark'))
  return true
}

export const OutlineMarkdown = memo(function OutlineMarkdown({ text, path, remoteImages, links, className, block, match }: {
  text: string; path: string; remoteImages: boolean; links?: Links; className?: string; block?: boolean; match?: { from: number; to: number }
}) {
  const root = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const view = root.current!
    const outline = view.closest<HTMLElement>('.outline-editor')
    const scroll = block ? outline : null
    const cancelDiagrams: (() => void)[] = []
    const populate = () => {
      const markdown = text.replace(/^\uFEFF/, '')
      const source = block && /^\[[ xX]\]\s/.test(markdown) ? '- ' + markdown : markdown
      const images = new Map<string, PreviewImage>()
      const diagrams = new Map<string, { code: string; kind: PreviewBlockKind; index: number }>()
      const prefix = crypto.randomUUID() + '-'
      let diagramCount = 0
      const imagePlaceholder = (image: PreviewImage) => {
        const id = prefix + images.size
        images.set(id, image)
        return `<span data-preview-image="${id}"></span>`
      }
      const blockPlaceholder = (code: string, kind: PreviewBlockKind) => {
        const id = prefix + diagrams.size
        diagrams.set(id, { code, kind, index: kind === 'math' ? -1 : diagramCount++ })
        return `<figure data-preview-block="${id}"></figure>`
      }
      const parser = new Marked({ gfm: true, breaks: true }, {
        tokenizer: {
          html(source) {
            const image = markdownImageLine(source)
            return image ? { type: 'html', block: true, pre: false, ...image } : false
          },
        },
        renderer: {
          image(token) {
            const text = this.parser.parseInline(token.tokens, this.parser.textRenderer)
            return imagePlaceholder({ source: decodeImageAttribute(token.href), label: decodeImageAttribute(text),
              title: token.title == null ? undefined : decodeImageAttribute(token.title), sizing: {} })
          },
          html(token) {
            const image = readHtmlImage(token.text.trim())
            return image ? imagePlaceholder(image) : false
          },
          code(token) {
            const kind = diagramKind(token.lang)
            return kind && token.text.trim() ? blockPlaceholder(token.text, kind) : false
          },
          paragraph(token) {
            const math = displayMath.exec(token.text)
            return math ? blockPlaceholder(math[1], 'math') : false
          },
        },
      })
      const lexer = new parser.Lexer(parser.defaults)
      Object.assign(lexer.tokens.links, links)
      const template = document.createElement('template')
      template.innerHTML = source ? sanitizeMarkdownHtml(parser.parser(lexer.lex(source))) : '&nbsp;'
      const output = template.content
      compactMarkdownLinks(output)
      if (match && !highlightMatch(output, markdown, match)) {
        const mark = document.createElement('mark')
        mark.textContent = markdown.slice(match.from, match.to)
        view.replaceChildren(markdown.slice(0, match.from), mark, markdown.slice(match.to))
        return
      }
      for (const table of output.querySelectorAll('table')) {
        const viewport = document.createElement('div')
        viewport.className = 'outline-table-scroll'
        table.replaceWith(viewport)
        viewport.append(table)
      }
      for (const placeholder of output.querySelectorAll<HTMLElement>('[data-preview-image]')) {
        const image = images.get(placeholder.dataset.previewImage ?? '')
        if (!image) continue
        const parent = placeholder.parentElement
        const standalone = !parent || parent.localName === 'p' && parent.childElementCount === 1 && !parent.textContent?.trim()
        placeholder.replaceWith(createMarkdownImage(path, image, remoteImages, standalone, undefined, !!outline))
      }
      for (const figure of output.querySelectorAll<HTMLElement>('figure[data-preview-block]')) {
        const preview = diagrams.get(figure.dataset.previewBlock ?? '')
        if (!preview) continue
        delete figure.dataset.previewBlock
        cancelDiagrams.push(mountBlockPreview(figure, preview.code, preview.kind,
          outline ?? view.closest('.map-remainder .document-remainder-body'), {
            showSourceOnError: true, viewer: !!outline,
            editDiagram: outline ? () => figure.dispatchEvent(new CustomEvent(outlineDiagramEditEvent, {
              bubbles: true, detail: preview.index,
            })) : undefined,
          }))
      }
      view.replaceChildren(output)
    }
    const cancelPreview = scroll && !match && !view.hasChildNodes() ? deferPreview(scroll, view, populate) : undefined
    if (!cancelPreview) populate()
    return () => { cancelPreview?.(); cancelDiagrams.forEach(cancel => cancel()) }
  }, [text, path, remoteImages, links, block, match])

  return <div ref={root} className={[className, match && 'outline-find-source'].filter(Boolean).join(' ') || undefined} />
})
