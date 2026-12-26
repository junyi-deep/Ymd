let worker: Worker | undefined
let workerAvailable = true
let nextRequest = 0
let idleTimer = 0

async function renderOnMain(code: string, prefix: string) {
  const { renderAsync } = await import('pele/lazy')
  return (await renderAsync(code, { responsive: true, links: false, images: false, idPrefix: prefix })).svg
}

export function releaseMermaid() {
  window.clearTimeout(idleTimer)
  if (worker) {
    worker.onmessage = worker.onerror = worker.onmessageerror = null
    worker.terminate()
  }
  worker = undefined
}

// renderDiagram serializes work per engine. A stuck worker can be discarded
// without failing other diagrams waiting in the document or print queue.
export function renderMermaid(code: string, prefix: string, signal: AbortSignal): Promise<string> {
  if (!workerAvailable) return renderOnMain(code, prefix)
  window.clearTimeout(idleTimer)
  try {
    worker ??= new Worker(new URL('./mermaidWorker.ts', import.meta.url), { type: 'module' })
  } catch {
    workerAvailable = false
    return renderOnMain(code, prefix)
  }
  const target = worker
  return new Promise<string>((resolve, reject) => {
    const id = ++nextRequest
    const timeout = window.setTimeout(() => {
      releaseMermaid()
      reject(new Error('Mermaid 渲染超时。'))
    }, 30_000)
    signal.addEventListener('abort', () => {
      window.clearTimeout(timeout)
      releaseMermaid()
      reject(signal.reason)
    }, { once: true })
    const failed = () => {
      window.clearTimeout(timeout)
      workerAvailable = false
      releaseMermaid()
      resolve(renderOnMain(code, prefix))
    }
    target.onmessage = (event: MessageEvent<{ id: number; svg?: string; error?: string }>) => {
      const { svg, error } = event.data
      if (event.data.id !== id) return
      window.clearTimeout(timeout)
      target.onmessage = target.onerror = target.onmessageerror = null
      idleTimer = window.setTimeout(releaseMermaid, 30_000)
      if (svg !== undefined) resolve(svg)
      else reject(new Error(error ?? '无法渲染 Mermaid 图。'))
    }
    target.onerror = target.onmessageerror = failed
    try { target.postMessage({ id, code, prefix }) }
    catch { failed() }
  })
}
