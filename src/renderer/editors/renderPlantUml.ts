type Job = { id: number; code: string; resolve: (svg: string) => void; reject: (error: Error) => void }
let job: Job | undefined
// The packaged engine runs on its own origin. Vite serves both pages on localhost.
const frameOrigin = location.protocol === 'ymd:' ? 'ymd://plantuml' : location.origin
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
  if (job) frame?.contentWindow?.postMessage({ type: 'ymd:plantuml-render', id: job.id, code: job.code }, frameOrigin)
}

function onFrameMessage(event: MessageEvent) {
  if (!job || event.source !== frame?.contentWindow || event.origin !== frameOrigin || typeof event.data?.type !== 'string') return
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

export function renderPlantUml(code: string, _prefix: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    job = { id: ++sequence, code, resolve, reject }
    signal.addEventListener('abort', () => resetFrame('PlantUML 渲染已取消。'), { once: true })
    window.clearTimeout(timer)
    timer = window.setTimeout(() => resetFrame('PlantUML 渲染超时。'), 30_000)
    if (frame) { send(); return }
    frame = document.createElement('iframe')
    frame.hidden = true
    frame.title = 'PlantUML'
    frame.src = frameOrigin + '/plantuml.html'
    window.addEventListener('message', onFrameMessage)
    document.body.append(frame)
  })
}

export function releasePlantUml() {
  if (!job) resetFrame()
}
