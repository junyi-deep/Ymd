import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Scan } from 'lucide-react'
import { renderDiagram, retainDiagram, blockTitle, type PreviewBlockKind } from './renderDiagram'
import { diagramPreview, openMediaPreview } from './mediaPreview'
import { applyImageSizing, imageHasSizing, isEmbeddedMarkdownImage, isRemoteMarkdownImage,
  type ImageSizing } from './markdownImageSyntax'

export type PreviewImage = { source: string; label: string; title?: string; sizing: ImageSizing }

export function createMarkdownImage(file: string, { label, source, title, sizing }: PreviewImage,
  loadRemote: boolean, standalone: boolean, onLoad?: () => void, viewer = false) {
  const wrapper = document.createElement('span')
  const fallback = label || '图像'
  wrapper.className = 'md-image'
  if (standalone) wrapper.dataset.standalone = 'true'
  if (imageHasSizing(sizing)) wrapper.dataset.sized = 'true'
  const display = (url: string) => {
    const image = document.createElement('img')
    image.alt = label
    if (title) image.title = title
    image.referrerPolicy = 'no-referrer'
    applyImageSizing(image, sizing)
    if (onLoad) image.addEventListener('load', onLoad, { once: true })
    image.addEventListener('error', () => { wrapper.textContent = fallback + ' · 无法读取图像' }, { once: true })
    wrapper.replaceChildren(image)
    if (viewer) image.addEventListener('load', () => {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'icon-button md-visual-open'
      button.title = button.ariaLabel = '查看图片'
      button.innerHTML = renderToStaticMarkup(createElement(Scan, { size: 16, 'aria-hidden': true }))
      button.addEventListener('click', event => {
        event.stopPropagation()
        openMediaPreview(wrapper, { type: 'image', title: label || '图片', src: image.currentSrc || url })
      })
      wrapper.append(button)
    }, { once: true })
    image.src = url
  }
  if (isRemoteMarkdownImage(source)) {
    if (loadRemote) display(source)
    else {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = fallback + ' · 加载网络图像'
      button.addEventListener('click', () => display(source))
      wrapper.append(button)
    }
  } else if (isEmbeddedMarkdownImage(source)) display(source)
  else {
    wrapper.textContent = fallback
    void window.desktop.readMarkdownImage(file, source).then(url => {
      if (url) display(url)
      else wrapper.textContent = fallback + ' · 找不到图像'
    }, () => { wrapper.textContent = fallback + ' · 无法读取图像' })
  }
  return wrapper
}

export const displayMath = /^\$\$[ \t]*\n([\s\S]+)\n\$\$[ \t]*$/

type VisibilityChange = (visible: boolean) => void
const observers = new WeakMap<Element, { observer: IntersectionObserver; jobs: Map<Element, VisibilityChange> }>()

function observePreview(root: Element, content: HTMLElement, change: VisibilityChange) {
  let group = observers.get(root)
  if (!group) {
    const jobs = new Map<Element, VisibilityChange>()
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) jobs.get(entry.target)?.(entry.isIntersecting)
    }, { root, rootMargin: '320px 0px' })
    group = { observer, jobs }
    observers.set(root, group)
    // CodeMirror attaches its first widgets in a single update. Start the first
    // nearby one as soon as it is attached, without waiting for the next paint.
    if (root.classList.contains('cm-scroller')) queueMicrotask(() => {
      if (!content.isConnected || !jobs.has(content) || root.scrollTop) return
      const box = content.getBoundingClientRect()
      const viewport = root.getBoundingClientRect()
      if (box.height && box.top < viewport.bottom + 320 && box.bottom > viewport.top) change(true)
    })
  }
  group.jobs.set(content, change)
  group.observer.observe(content)
  return () => {
    group.observer.unobserve(content)
    group.jobs.delete(content)
    if (!group.jobs.size) {
      group.observer.disconnect()
      observers.delete(root)
    }
  }
}

function scheduleBlockPreview(content: HTMLElement, code: string, kind: PreviewBlockKind, root: Element | null,
  ready: () => void, failed: (error: unknown) => void) {
  const release = kind !== 'math' ? retainDiagram(kind) : undefined
  let request: AbortController | undefined
  let rendered = false
  let large = false
  let disposed = false
  let eviction = 0
  let restore = 0
  let scrollLeft = 0
  const loading = content.textContent

  async function draw(signal: AbortSignal) {
    try {
      if (kind === 'math') {
        const [katex] = await Promise.all([import('katex'), import('katex/dist/katex.min.css')])
        if (signal.aborted || !content.isConnected) return
        katex.default.render(code, content, { displayMode: true, trust: false, maxExpand: 1000 })
      } else {
        const svg = await renderDiagram(kind, code, signal)
        if (signal.aborted || !content.isConnected) return
        large = svg.length >= 16_384
        content.innerHTML = svg
        content.style.removeProperty('height')
        content.style.removeProperty('width')
        if (scrollLeft) content.scrollLeft = scrollLeft
      }
      rendered = true
      ready()
    } catch (error) {
      if (signal.aborted || !content.isConnected) return
      content.style.removeProperty('height')
      content.style.removeProperty('width')
      large = false
      rendered = true
      failed(error)
    } finally {
      if (request?.signal === signal) request = undefined
    }
  }

  // Unlike CodeMirror's virtualized widgets, outline rows can stay mounted
  // throughout a session. Keep the box, not thousands of offscreen SVG nodes.
  function suspend() {
    eviction = 0
    if (!content.isConnected || !rendered) return
    const box = content.getBoundingClientRect()
    if (!box.width || !box.height) return
    scrollLeft = content.scrollLeft
    content.style.height = box.height + 'px'
    content.style.width = box.width + 'px'
    content.setAttribute('aria-busy', 'true')
    content.textContent = loading
    rendered = false
  }

  function start() {
    if (disposed || rendered || request || !content.isConnected) return
    request = new AbortController()
    void draw(request.signal)
  }

  function visibility(visible: boolean) {
    if (disposed) return
    window.clearTimeout(eviction)
    window.clearTimeout(restore)
    if (!visible) {
      request?.abort()
      request = undefined
      if (rendered && large) eviction = window.setTimeout(suspend, 450)
    } else if (!rendered && !request) {
      // A fast jump can cross dozens of large cards before the next paint.
      // First views start immediately. Restore a measured box only if it stays near.
      if (large) restore = window.setTimeout(start, 70)
      else start()
    }
  }
  const unobserve = root && observePreview(root, content, visibility)
  if (!root) queueMicrotask(() => visibility(true))
  return () => {
    disposed = true
    window.clearTimeout(eviction)
    window.clearTimeout(restore)
    unobserve?.()
    request?.abort()
    release?.()
  }
}

export function mountBlockPreview(figure: HTMLElement, code: string, kind: PreviewBlockKind, root: Element | null, options?: {
  actions?: HTMLElement[]
  editDiagram?: () => void
  measure?: () => void
  showSourceOnError?: boolean
  viewer?: boolean
}) {
  const title = blockTitle(kind)
  figure.className = 'mermaid-preview'
  figure.setAttribute('aria-label', title)
  const tools = document.createElement('div')
  tools.className = 'mermaid-tools'
  if (options?.actions) tools.append(...options.actions)
  const content = document.createElement('div')
  content.className = 'mermaid-content'
  content.setAttribute('aria-busy', 'true')
  content.textContent = kind === 'math' ? '正在渲染公式…' : '正在绘制 ' + title + '…'
  if (kind !== 'math' && options?.editDiagram) content.addEventListener('dblclick', event => {
    if (!(event.target instanceof Element) || !event.target.closest('svg')) return
    event.preventDefault()
    event.stopPropagation()
    options.editDiagram?.()
  })
  figure.replaceChildren(tools, content)
  let viewer: HTMLButtonElement | undefined
  const cancel = scheduleBlockPreview(content, code, kind, root, () => {
    content.removeAttribute('aria-busy')
    if (!viewer && options?.viewer !== false && kind !== 'math' && content.querySelector('svg')) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'icon-button'
      button.title = button.ariaLabel = '查看 ' + title
      button.innerHTML = renderToStaticMarkup(createElement(Scan, { size: 16, 'aria-hidden': true }))
      button.addEventListener('click', event => {
        event.stopPropagation()
        const svg = content.querySelector('svg')
        if (svg) openMediaPreview(figure, diagramPreview(svg, title))
      })
      viewer = button
      tools.append(button)
    }
    options?.measure?.()
  }, error => {
    content.removeAttribute('aria-busy')
    viewer?.remove()
    content.classList.add('mermaid-error')
    content.textContent = title + '无法渲染。' + (error instanceof Error ? error.message : '')
    if (options?.showSourceOnError) {
      const raw = document.createElement('pre')
      raw.textContent = code
      figure.append(raw)
    }
    options?.measure?.()
  })
  return () => { cancel(); figure.replaceChildren() }
}
