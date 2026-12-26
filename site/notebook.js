import { $, all, icon, reduced, notice, tabs } from './ui.js'

// All three views edit the same little tree. The sample never leaves this page.
const samples = [
  [
    '山间手记',
    ['清晨出发', '沿着 **溪流** 走进松林', '在石桥边听鸟鸣'],
    ['午后登顶', '等一阵风吹散薄雾', '拍下远处的雪线'],
    ['傍晚返程', '在山脚寄一张明信片', '记下今天的路线'],
  ],
  [
    '露营清单',
    ['搭营', '双人帐篷', '地垫与睡袋'],
    ['晚餐', '咖啡和热可可', '野餐炉具'],
    ['夜观', '头灯与充电宝', '北半球星图'],
  ],
  [
    '摄影计划',
    ['器材', '35 mm 定焦镜头', '轻量脚架'],
    ['取景', '逆光下的林间小径', '蓝调时刻的山谷'],
    ['整理', '挑选六张照片', '打印旅行相册'],
  ],
]
const narrow = matchMedia('(max-width:760px)')
const hints = ['直接写下文字，边写边看排版。', '折叠细节，把注意力留给主线。', '沿着分支，看看想法之间的联系。']
const page = $('#page'),
  desk = $('#notebook'),
  files = $('#files'),
  sidebar = $('#sidebar')
const library = structuredClone(samples)
const backup = new Map()
let file = 0,
  mode = 'markdown',
  data,
  entry,
  connections
function list(open) {
  files.hidden = !open
  sidebar.setAttribute('aria-expanded', String(open))
  sidebar.ariaLabel = open ? '收起文档列表' : '打开文档列表'
}
function field(record, index, label) {
  const node = document.createElement('span')
  node.setAttribute('role', 'textbox')
  node.setAttribute('aria-label', label)
  node.dataset.label = label
  node.className = 'field'
  node.contentEditable = 'plaintext-only'
  function show() {
    if (!record[index]) {
      node.replaceChildren()
      return
    }
    const chunks = record[index].split(/(\*\*[^*]+\*\*)/g)
    node.replaceChildren(
      ...chunks.map((chunk, i) => {
        if (!(i % 2)) return chunk
        const b = document.createElement('strong')
        b.textContent = chunk.slice(2, -2)
        return b
      })
    )
  }
  show()
  node.addEventListener('focus', () => {
    if (!node.firstElementChild) return
    const selection = window.getSelection()
    const selected =
      selection &&
      !selection.isCollapsed &&
      node.contains(selection.anchorNode) &&
      selection.toString() === node.textContent
    node.textContent = record[index]
    if (selected) selection.selectAllChildren(node)
  })
  node.addEventListener('input', () => {
    record[index] = node.textContent.replace(/[\r\n]+/g, ' ')
    backup.delete(file)
    $('#reset').ariaLabel = '还原当前示例'
    $('#hint').textContent = '修改仅保留在当前页面，可导出 .md'
    if (node.classList.contains('topic')) updateName()
  })
  node.addEventListener('blur', show)
  node.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return
    if (e.key === 'Enter' || e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      node.blur()
    }
  })
  return node
}
function connect() {
  if (mode !== 'map' || !entry) return
  const root = entry.getBoundingClientRect()
  const paths = connections.querySelectorAll('path')
  let count = 0
  const link = (a, b) => {
    const p = a.getBoundingClientRect(),
      q = b.getBoundingClientRect()
    const x = p.right - root.left,
      y = p.top + p.height / 2 - root.top,
      r = q.left - root.left,
      s = q.top + q.height / 2 - root.top
    const mid = (x + r) / 2
    const path =
      paths[count++] || connections.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'path'))
    path.setAttribute('pathLength', '1')
    path.setAttribute('d', 'M' + x + ' ' + y + ' C' + mid + ' ' + y + ' ' + mid + ' ' + s + ' ' + r + ' ' + s)
  }
  for (const branch of all('.branch', entry)) {
    const head = $('.field', branch)
    link($('.topic', entry), head)
    for (const node of all('.twig', branch)) link(head, node)
  }
}
const observer = new ResizeObserver(() => {
  if (
    !entry
      ?.getAnimations({ subtree: true })
      .some((animation) => animation.effect?.target?.classList.contains('field'))
  )
    connect()
})
function updateName() {
  const title = (data[0].replaceAll('**', '').trim() || '未命名') + '.md'
  $('#filename').textContent = title
  const item = $('#shelf').children[file]
  $('span', item).textContent = title
  item.dataset.tip = '打开示例 ' + title
}
function open(index) {
  file = index
  data = library[index]
  $('#reset').ariaLabel = backup.has(file) ? '撤销还原' : '还原当前示例'
  $('#hint').textContent = '点击文字试写，切换视图查看变化'
  all('#shelf button').forEach((item, i) => {
    if (i === index) item.setAttribute('aria-current', 'page')
    else item.removeAttribute('aria-current')
  })
  updateName()
  observer.disconnect()
  entry = document.createElement('div')
  entry.className = 'entry'
  const title = field(data, 0, '笔记标题')
  title.classList.add('topic')
  entry.append(title)
  for (const [index, items] of data.slice(1).entries()) {
    const branch = document.createElement('div')
    branch.className = 'branch'
    const toggle = document.createElement('button')
    toggle.className = 'fold icon'
    toggle.innerHTML = icon('ChevronDown')
    toggle.setAttribute('aria-expanded', 'true')
    toggle.ariaLabel = '折叠第 ' + (index + 1) + ' 组'
    toggle.onclick = () => {
      const closed = toggle.getAttribute('aria-expanded') === 'false'
      toggle.setAttribute('aria-expanded', String(closed))
      toggle.ariaLabel = (closed ? '折叠' : '展开') + '第 ' + (index + 1) + ' 组'
    }
    const twigs = document.createElement('div')
    twigs.className = 'twigs'
    items.slice(1).forEach((_, i) => {
      const twig = document.createElement('div')
      twig.className = 'twig'
      twig.append(field(items, i + 1, '第 ' + (index + 1) + ' 组笔记 ' + (i + 1)))
      twigs.append(twig)
    })
    branch.append(toggle, field(items, 0, '第 ' + (index + 1) + ' 组标题'), twigs)
    entry.append(branch)
  }
  connections = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  connections.setAttribute('aria-hidden', 'true')
  connections.classList.add('wires')
  entry.append(connections)
  page.replaceChildren(entry)
  page.scrollTop = 0
  for (const node of all('.field', page)) observer.observe(node)
  observer.observe(entry)
  if (narrow.matches) list(false)
  connect()
}
function view(name, index) {
  const nodes = all('.field', page)
  for (const node of nodes) for (const animation of node.getAnimations()) animation.cancel()
  const animate = !reduced.matches && mode !== name
  const rects = animate ? nodes.map((node) => node.getBoundingClientRect()) : []
  mode = name
  page.dataset.mode = name
  page.scrollTop = 0
  $('#step-label').textContent = hints[index]
  all('.steps i').forEach((item, i) => item.classList.toggle('active', i === index))
  if (narrow.matches) list(false)
  if (mode === 'map') connect()
  else connections.replaceChildren()
  if (animate)
    nodes.forEach((node, i) => {
      const a = rects[i],
        b = node.getBoundingClientRect()
      if (!a.width || !b.width) return
      node.animate(
        [
          { transform: 'translate(' + (a.left - b.left) + 'px,' + (a.top - b.top) + 'px)', opacity: 0.42 },
          { transform: 'none', opacity: 1 },
        ],
        { duration: 420, delay: Math.min(i * 11, 85), easing: 'cubic-bezier(.18,.73,.22,1)' }
      )
    })
  if (animate && mode === 'map') requestAnimationFrame(() => setTimeout(connect, 520))
}
function save() {
  const lines = ['# ' + data[0], '']
  for (const [head, ...items] of data.slice(1)) lines.push('- ' + head, ...items.map((text) => '  - ' + text))
  const href = URL.createObjectURL(new Blob([lines.join('\n') + '\n'], { type: 'text/markdown;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = href
  a.download = $('#filename').textContent.replace(/[<>:"/\\|?*]/g, '_')
  a.click()
  setTimeout(() => URL.revokeObjectURL(href), 30000)
}
export function notebook() {
  library.forEach(([title], i) => {
    const item = document.createElement('button')
    item.innerHTML = icon('FileText') + '<span>' + title + '.md</span>'
    item.dataset.tip = '打开示例 ' + title + '.md'
    item.onclick = () => open(i)
    $('#shelf').append(item)
  })
  list(!narrow.matches)
  narrow.addEventListener('change', () => list(!narrow.matches))
  sidebar.onclick = () => list(files.hidden)
  page.addEventListener('pointerdown', () => {
    if (narrow.matches) list(false)
  })
  $('#save').onclick = save
  $('#reset').onclick = () => {
    if (backup.has(file)) {
      library[file] = backup.get(file)
      backup.delete(file)
      notice('已撤销还原')
    } else {
      backup.set(file, data)
      library[file] = structuredClone(samples[file])
      notice('已还原，再点一次可撤销')
    }
    open(file)
  }
  open(0)
  const select = tabs('.modes', view)
  const focus = $('#focus')
  focus.onclick = () => {
    const full = desk.classList.toggle('expanded')
    focus.ariaLabel = full ? '退出放大' : '放大体验区'
    for (const element of all('header,.hero,.block,.showcase,#download,footer,.caption')) element.inert = full
    window.dispatchEvent(new Event('resize'))
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.isComposing) {
      if (narrow.matches && !files.hidden) list(false)
      else if (desk.classList.contains('expanded')) focus.click()
    }
  })
  return select
}
