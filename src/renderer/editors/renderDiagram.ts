import DOMPurify from 'dompurify'
import { releaseMermaid, renderMermaid } from './renderMermaid'
import { releasePlantUml, renderPlantUml } from './renderPlantUml'
import type { DiagramKind } from './diagramSyntax'
export { diagramKind } from './diagramSyntax'
export type PreviewBlockKind = DiagramKind | 'math'

export const diagramTitle = (kind: DiagramKind) => (kind === 'mermaid' ? 'Mermaid' : 'PlantUML') + ' 图'
export const blockTitle = (kind: PreviewBlockKind) => kind === 'math' ? '公式块' : diagramTitle(kind)

const uniquePrefix = () => 'ymd-' + crypto.randomUUID().replaceAll('-', '')
const cacheLimit = 2_000_000
type Result = { svg: string; prefix: string }
type Consumer = { resolve: (result: Result) => void; reject: (error: unknown) => void }

// One active job per engine. Recycled widgets leave the queue immediately,
// while identical diagrams and print requests can share the same rendering.
function renderer(render: (code: string, prefix: string, signal: AbortSignal) => Promise<string>, releaseEngine: () => void) {
  const cache = new Map<string, Result>()
  const pending = new Map<string, Set<Consumer>>()
  let cacheSize = 0
  let active: Set<Consumer> | undefined
  let controller: AbortController | undefined
  let abandoned = 0

  // Keep the runtime warm through short scrolls and widget recycling. Once
  // the last view disappears, do not pin a second renderer for 30 seconds.
  let views = 0
  let idleTimer = 0
  function releaseWhenUnused() {
    if (views || pending.size || idleTimer) return
    idleTimer = window.setTimeout(() => {
      idleTimer = 0
      if (views || pending.size) return
      releaseEngine()
      cache.clear()
      cacheSize = 0
    }, 3_000)
  }

  function retain() {
    views++
    window.clearTimeout(idleTimer)
    idleTimer = 0
    return () => { views--; releaseWhenUnused() }
  }

  async function next() {
    if (active || !pending.size) return
    const [code, consumers] = pending.entries().next().value!
    active = consumers
    controller = new AbortController()
    try {
      const prefix = uniquePrefix()
      const raw = await render(code, prefix, controller.signal)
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
      window.clearTimeout(abandoned)
      controller = undefined
      pending.delete(code)
      active = undefined
      if (pending.size) void next()
      else releaseWhenUnused()
    }
  }

  async function request(code: string, signal?: AbortSignal) {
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
        if (!consumers.size) {
          if (consumers !== active) pending.delete(code)
          else {
            // Allow a recycled card to rejoin. A slow, abandoned job must
            // not block the newly visible graph until its 30-second timeout.
            abandoned = window.setTimeout(() => {
              if (consumers === active && !consumers.size) controller?.abort()
            }, 1_000)
          }
        }
        reject(signal?.reason)
      }
      const consumer: Consumer = {
        resolve: result => { signal?.removeEventListener('abort', cancel); resolve(result) },
        reject: error => { signal?.removeEventListener('abort', cancel); reject(error) },
      }
      signal?.addEventListener('abort', cancel, { once: true })
      if (consumers === active) window.clearTimeout(abandoned)
      consumers.add(consumer)
      void next()
    })
  }
  return { request, retain }
}

const renderers = { mermaid: renderer(renderMermaid, releaseMermaid), plantuml: renderer(renderPlantUml, releasePlantUml) }

export function retainDiagram(kind: DiagramKind) {
  return renderers[kind].retain()
}

export async function renderDiagram(kind: DiagramKind, code: string, signal?: AbortSignal) {
  const { svg, prefix } = await renderers[kind].request(code, signal)
  signal?.throwIfAborted()
  // Keep filter and marker references local to each SVG, including cache hits.
  if (kind === 'mermaid') return svg.replaceAll(prefix, uniquePrefix())
  const idPrefix = 'puml-' + crypto.randomUUID() + '-'
  return svg.replace(/\bid="([^"]+)"|url\(#([\w:.-]+)\)|\bhref="#([\w:.-]+)"/g, (_, id, url, href) =>
    id ? 'id="' + idPrefix + id + '"' : url ? 'url(#' + idPrefix + url + ')' : 'href="#' + idPrefix + href + '"')
}
