import { $, tabs, notice, reduced } from './ui.js'

const snippets = {
  mermaid: 'flowchart LR\n  A[山脚] --> B[松林]\n  B --> C[观景台]\n  B --> D[溪谷]\n  C --> E[营地]\n  D --> E',
  plantuml: '@startuml\n旅人 -> 向导 : 现在出发？\n向导 --> 旅人 : 等雾散开\n旅人 -> 向导 : 山顶见！\n@enduml',
}
function diagram(flow) {
  const box = (x, y, text, main = false) =>
    '<rect x="' +
    (x - 49) +
    '" y="' +
    (y - 24) +
    '" width="98" height="48" class="' +
    (main ? 'main' : '') +
    '"/><text x="' +
    x +
    '" y="' +
    (y + 6) +
    '" class="' +
    (main ? 'invert' : '') +
    '">' +
    text +
    '</text>'
  const line = (d) => '<path class="trace" pathLength="1" d="' + d + '"/>'
  const body = flow
    ? box(57, 150, '山脚') +
      box(211, 150, '松林', true) +
      box(384, 74, '观景台') +
      box(384, 226, '溪谷') +
      box(543, 150, '营地') +
      line('M107 150H159l-8 -6m8 6l-8 6') +
      [74, 226]
        .map(
          (y) =>
            line('M260 150C308 150 287 ' + y + ' 331 ' + y + 'l-8 -6m8 6l-8 6') +
            line('M433 ' + y + 'C476 ' + y + ' 452 150 490 150l-8 -6m8 6l-8 6')
        )
        .join('')
    : box(100, 38, '旅人') +
      box(500, 38, '向导', true) +
      '<path class="guide" d="M100 62V288M500 62V288"/>' +
      [120, 190, 260]
        .map(
          (y, i) =>
            '<text x="300" y="' +
            (y - 12) +
            '">' +
            ['现在出发？', '等雾散开', '山顶见！'][i] +
            '</text>' +
            (i === 1
              ? '<path stroke-dasharray="8 5" d="M500 190H100l10 -6m-10 6l10 6"/>'
              : line('M100 ' + y + 'H500l-10 -6m10 6l-10 6'))
        )
        .join('')
  return (
    '<svg viewBox="0 0 600 300" role="img" aria-label="' +
    (flow ? '从山脚出发，在松林分为两路，最后在营地汇合' : '旅人与向导商量出发时间') +
    '">' +
    body +
    '</svg>'
  )
}

function sketch() {
  const canvas = $('.sketch canvas')
  const ctx = canvas.getContext('2d')
  const strokes = []
  let current,
    frame = 0
  function render() {
    const box = canvas.getBoundingClientRect()
    if (!box.width) return
    const dpr = Math.min(2, devicePixelRatio)
    const w = Math.round(box.width * dpr),
      h = Math.round(box.height * dpr)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, box.width, box.height)
    ctx.strokeStyle = getComputedStyle(canvas).color
    ctx.lineCap = ctx.lineJoin = 'round'
    ctx.lineWidth = 2
    const scale = Math.min(box.width / 600, box.height / 325)
    ctx.save()
    ctx.translate((box.width - 600 * scale) / 2, (box.height - 280 * scale) / 2)
    ctx.scale(scale, scale)
    ctx.stroke(
      new Path2D(
        'M35 231L151 78L240 188L356 29L415 102L446 78L573 227 M48 225L152 84L243 191 M247 181L354 30L417 104 M113 128L138 118L156 134L175 112 M303 103L348 80L365 96L390 74 M23 232 Q275 227 578 231 M110 179L82 214L130 213Z M109 216V233 M499 161L464 204L533 204Z M499 204V228 M227 230L260 179L298 230 M261 183L260 227 M263 188L314 189L349 230'
      )
    )
    ctx.strokeStyle = '#ea602e'
    ctx.stroke(new Path2D('M236 75a20 20 0 1 0 -1 0M236 84a29 29 0 1 0 -1 0'))
    ctx.restore()
    ctx.lineWidth = 3
    for (const points of strokes) {
      ctx.beginPath()
      for (const [x, y] of points) ctx.lineTo(x * box.width, y * box.height)
      ctx.stroke()
    }
    $('#erase').disabled = !strokes.length
  }
  const add = (e) => {
    if (current !== e.pointerId) return
    const box = canvas.getBoundingClientRect()
    strokes.at(-1).push([e.offsetX / box.width, e.offsetY / box.height])
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0
        render()
      })
  }
  canvas.onpointerdown = (e) => {
    if (e.button !== 0 || current !== undefined) return
    current = e.pointerId
    canvas.setPointerCapture(current)
    strokes.push([])
    add(e)
  }
  canvas.onpointermove = add
  canvas.onlostpointercapture = (e) => {
    if (current === e.pointerId) current = undefined
  }
  $('#erase').onclick = () => {
    current = undefined
    strokes.pop()
    render()
  }
  $('#replay').onclick = () => {
    current = undefined
    strokes.length = 0
    render()
  }
  new ResizeObserver(render).observe(canvas)
  window.addEventListener('themechange', render)
}
export function diagrams() {
  const area = $('.visual'),
    graph = $('#graph')
  let code
  tabs('.switches', (name) => {
    const drawing = name === 'drawing'
    $('.sketch').hidden = !drawing
    $('.code').hidden = graph.hidden = drawing
    if (drawing) return
    code = snippets[name]
    const [first, ...rest] = code.split('\n')
    const label = document.createElement('b')
    label.textContent = first
    $('#snippet').replaceChildren(label, '\n' + rest.join('\n'))
    graph.innerHTML = diagram(name === 'mermaid')
    if (!reduced.matches)
      graph.animate(
        [
          { opacity: 0, transform: 'translateY(12px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 400 }
      )
  })
  $('#copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(code)
      notice('已复制图表代码')
    } catch {
      const range = document.createRange()
      range.selectNodeContents($('#snippet'))
      getSelection().removeAllRanges()
      getSelection().addRange(range)
      notice('代码已选中，请使用系统复制命令')
    }
  }
  sketch()
  return area
}
