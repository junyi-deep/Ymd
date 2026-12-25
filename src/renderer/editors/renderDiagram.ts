import DOMPurify from 'dompurify'
import { renderMermaid } from './renderMermaid'
import type { DiagramKind } from './diagramSyntax'
export { diagramKind } from './diagramSyntax'
export type PreviewBlockKind = DiagramKind | 'math'

export const diagramTitle = (kind: DiagramKind) => (kind === 'mermaid' ? 'Mermaid' : 'PlantUML') + ' 图'
export const blockTitle = (kind: PreviewBlockKind) => kind === 'math' ? '公式块' : diagramTitle(kind)

type Job = { id: number; code: string; resolve: (svg: string) => void; reject: (error: Error) => void }
let job: Job | undefined
let frame: HTMLIFrameElement | undefined
let sequence = 0
let timer = 0

function resetFrame(error?: string) {
  frame?.remove()
  frame = undefined
  window.removeEventListener('message', onFrameMessage)
  window.clearTimeout(timer)
  if (error) job?.reject(new Error(error))
  job = undefined
}

function send() {
  if (job) frame?.contentWindow?.postMessage({ type: 'ymd:plantuml-render', id: job.id, code: job.code }, location.origin)
}

function onFrameMessage(event: MessageEvent) {
  if (!job || event.source !== frame?.contentWindow || event.origin !== location.origin || typeof event.data?.type !== 'string') return
  const { type, id, svg, error } = event.data
  if (type === 'ymd:plantuml-ready') {
    if (error) { resetFrame(error); return }
    send()
  } else if (type === 'ymd:plantuml-result' && id === job.id) {
    if (typeof svg === 'string') job.resolve(svg)
    else job.reject(new Error(error ?? 'PlantUML 无法渲染。'))
    job = undefined
    window.clearTimeout(timer)
    timer = window.setTimeout(() => resetFrame(), 30_000)
  }
}

function renderPlantUml(code: string): Promise<string> {
  return new Promise((resolve, reject) => {
    job = { id: ++sequence, code, resolve, reject }
    window.clearTimeout(timer)
    timer = window.setTimeout(() => resetFrame('PlantUML 渲染超时。'), 30_000)
    if (frame) { send(); return }
    frame = document.createElement('iframe')
    frame.hidden = true
    frame.title = 'PlantUML'
    frame.src = new URL('plantuml.html', document.baseURI).href
    window.addEventListener('message', onFrameMessage)
    document.body.append(frame)
  })
}

const uniquePrefix = () => 'ymd-' + crypto.randomUUID().replaceAll('-', '')
const cacheLimit = 2_000_000
type Result = { svg: string; prefix: string }
type Consumer = { resolve: (result: Result) => void; reject: (error: unknown) => void }

// One active job per engine. Recycled widgets leave the queue immediately,
// while identical diagrams and print requests can share the same rendering.
function renderer(render: (code: string, prefix: string) => Promise<string>) {
  const cache = new Map<string, Result>()
  const pending = new Map<string, Set<Consumer>>()
  let cacheSize = 0
  let active: Set<Consumer> | undefined

  async function next() {
    if (active || !pending.size) return
    const [code, consumers] = pending.entries().next().value!
    active = consumers
    try {
      const prefix = uniquePrefix()
      const raw = await render(code, prefix)
      if (!consumers.size) return
      const svg = DOMPurify.sanitize(raw, {
        USE_PROFILES: { svg: true, svgFilters: true },
        FORBID_TAGS: ['style', 'foreignObject', 'a', 'image'],
      })
      const result = { prefix, svg }
      const size = code.length + svg.length
      if (size <= cacheLimit) {
        while (cache.size && (cache.size >= 24 || cacheSize + size > cacheLimit)) {
          const [key, old] = cache.entries().next().value!
          cache.delete(key)
          cacheSize -= key.length + old.svg.length
        }
        cache.set(code, result)
        cacheSize += size
      }
      for (const consumer of consumers) consumer.resolve(result)
    } catch (error) {
      for (const consumer of consumers) consumer.reject(error)
    } finally {
      pending.delete(code)
      active = undefined
      void next()
    }
  }

  return async (code: string, signal?: AbortSignal) => {
    signal?.throwIfAborted()
    const cached = cache.get(code)
    if (cached) {
      cache.delete(code)
      cache.set(code, cached)
      return cached
    }
    const consumers = pending.get(code) ?? new Set<Consumer>()
    pending.set(code, consumers)
    return new Promise<Result>((resolve, reject) => {
      const cancel = () => {
        consumers.delete(consumer)
        if (!consumers.size && consumers !== active) pending.delete(code)
        reject(signal?.reason)
      }
      const consumer: Consumer = {
        resolve: result => { signal?.removeEventListener('abort', cancel); resolve(result) },
        reject: error => { signal?.removeEventListener('abort', cancel); reject(error) },
      }
      signal?.addEventListener('abort', cancel, { once: true })
      consumers.add(consumer)
      void next()
    })
  }
}

const renderers = { mermaid: renderer(renderMermaid), plantuml: renderer(renderPlantUml) }

export async function renderDiagram(kind: DiagramKind, code: string, signal?: AbortSignal) {
  const { svg, prefix } = await renderers[kind](code, signal)
  signal?.throwIfAborted()
  // Keep filter and marker references local to each SVG, including cache hits.
  if (kind === 'mermaid') return svg.replaceAll(prefix, uniquePrefix())
  const idPrefix = 'puml-' + crypto.randomUUID() + '-'
  return svg.replace(/\bid="([^"]+)"|url\(#([\w:.-]+)\)|\bhref="#([\w:.-]+)"/g, (_, id, url, href) =>
    id ? 'id="' + idPrefix + id + '"' : url ? 'url(#' + idPrefix + url + ')' : 'href="#' + idPrefix + href + '"')
}
