import { $, all, icon, reduced, tooltips } from './ui.js'
import { notebook } from './notebook.js'
import { diagrams } from './diagrams.js'
import { flight } from './flight.js'

const root = document.documentElement
const toggle = $('#theme-toggle'),
  header = $('header'),
  menu = $('#menu')
function theme() {
  toggle.ariaLabel = root.dataset.theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'
  $('meta[name=theme-color]').content = getComputedStyle(root).getPropertyValue('--sky').trim()
  window.dispatchEvent(new Event('themechange'))
}
toggle.onclick = () => {
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark'
  try {
    localStorage.setItem('ymd-theme', root.dataset.theme)
  } catch {}
  theme()
}
theme()
function navigation(open) {
  header.classList.toggle('open', open)
  menu.setAttribute('aria-expanded', String(open))
  menu.ariaLabel = open ? '关闭导航' : '打开导航'
}
menu.onclick = (e) => {
  const open = !header.classList.contains('open')
  navigation(open)
  if (open && e.detail === 0) $('.links a').focus()
}
document.addEventListener('click', (e) => {
  if (!menu.contains(e.target)) navigation(false)
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && header.classList.contains('open')) {
    navigation(false)
    menu.focus()
  }
})
header.addEventListener('focusout', (e) => {
  if (e.relatedTarget && !header.contains(e.relatedTarget)) navigation(false)
})

const viewer = $('#viewer')
for (const [name, label] of Object.entries({
  markdown: 'Markdown',
  outline: '大纲',
  map: '思维导图',
  drawing: 'Excalidraw',
})) {
  const button = document.createElement('button')
  const image = new Image(1280, 800)
  image.loading = 'lazy'
  image.src = './assets/' + name + '.webp'
  image.alt = ''
  const caption = document.createElement('span')
  caption.innerHTML = label + ' ' + icon('Maximize2')
  button.dataset.tip = '放大查看 ' + label + ' 截图'
  button.append(image, caption)
  button.onclick = () => {
    const preview = $('img', viewer)
    preview.src = image.src
    preview.alt = 'Ymd ' + label + ' 界面'
    viewer.showModal()
  }
  $('#gallery').append(button)
}
viewer.onclick = (e) => {
  if (e.target === viewer || e.target.closest('button')) viewer.close()
}
tooltips()
const select = notebook()
const chart = diagrams()
const fly = flight(reduced)

const leaf = $('#leaf-content')
const chapters = all('details')
const leaves = [
  ['旅行笔记', '山间手记.md\n露营清单.md'],
  ['山间手记.md', '−  周六出发\n+  周日清晨出发'],
  ['恢复未保存的文档', '山间手记.md\n上次编辑的草稿'],
]
function chapter(index) {
  const [title, body] = leaves[index]
  const lines = document.createElement('small')
  lines.textContent = body
  leaf.replaceChildren(title, lines)
  if (!reduced.matches)
    leaf.animate(
      [
        { opacity: 0, transform: 'translateY(20px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 360 }
    )
}
chapters.forEach((d, i) =>
  d.addEventListener('toggle', () => {
    if (!d.open) return
    for (const other of chapters) if (other !== d) other.open = false
    chapter(i)
  })
)
chapter(0)

const reveal = new IntersectionObserver(
  (entries) => {
    for (const e of entries)
      if (e.isIntersecting) {
        e.target.classList.add('in')
        reveal.unobserve(e.target)
      }
  },
  { rootMargin: '0px 0px -6%' }
)
all('.reveal').forEach((item) => reveal.observe(item))

const clamp = (n) => Math.min(1, Math.max(0, n))
const story = $('.story'),
  book = $('#notebook'),
  hero = $('.hero')
const end = $('#download'),
  portfolio = $('.portfolio'),
  folder = $('.folder'),
  track = $('#progress')
const links = all('.links a[href^="#"]')
const sections = links.map((a) => $(a.hash))
const staged = matchMedia('(min-height:680px), (min-width:761px) and (min-height:621px)')
let frame = 0,
  section = -1,
  stop = -1
function paint() {
  frame = 0
  const rect = story.getBoundingClientRect(),
    height = innerHeight
  const nav = header.offsetHeight
  const progress = clamp(scrollY / Math.max(root.scrollHeight - height, 1))
  const visible = (el) => clamp((height - el.getBoundingClientRect().top) / Math.min(height, el.offsetHeight + 100))
  const diagram = visible(chart),
    fold = visible(portfolio),
    outro = visible(end)
  const current = sections.findLastIndex((el) => el.getBoundingClientRect().top < height * 0.4)
  const distance = rect.height - height
  const anchored = distance > 0 && staged.matches && !reduced.matches
  const step = anchored ? Math.min(2, Math.floor(3 * clamp((nav - rect.top) / (distance + nav)))) : 0
  const glide = clamp(scrollY / hero.offsetHeight)
  header.classList.toggle('past', scrollY > 6)
  track.style.transform = 'scaleX(' + progress + ')'
  if (section !== current) {
    section = current
    links.forEach((a, i) =>
      i === section ? a.setAttribute('aria-current', 'location') : a.removeAttribute('aria-current')
    )
  }
  if (anchored && stop !== step && !book.classList.contains('expanded')) {
    stop = step
    if (!book.contains(document.activeElement) || !document.activeElement.isContentEditable) select(step)
  }
  fly(glide)
  if (reduced.matches) return
  book.style.setProperty('--tilt', Math.max(0, rect.top / height) * 10 + 'deg')
  chart.style.setProperty('--draw', clamp((diagram - 0.08) * 1.65))
  portfolio.style.setProperty('--fold', fold)
  folder.style.transform =
    'rotateX(' + (27 - 16 * fold) + 'deg) rotateY(' + (-32 + 17 * fold) + 'deg) rotateZ(' + (14 - 8 * fold) + 'deg)'
  end.style.setProperty('--end', outro)
}
function schedule() {
  if (!frame) frame = requestAnimationFrame(paint)
}
function motion() {
  root.classList.toggle('motion', !reduced.matches)
  if (reduced.matches) for (const item of [book, chart, portfolio, folder, end]) item.removeAttribute('style')
  schedule()
}
window.addEventListener('scroll', schedule, { passive: true })
window.addEventListener('resize', schedule)
new ResizeObserver(schedule).observe(document.body)
reduced.addEventListener('change', motion)
motion()
