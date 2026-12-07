document.documentElement.classList.add('js')

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')

// ——— 明暗主题切换（默认浅色，记忆用户选择）———
const themeToggle = document.getElementById('theme-toggle')
const themeColor = document.querySelector('meta[name="theme-color"]')
function syncThemeUI() {
  const dark = document.documentElement.dataset.theme === 'dark'
  themeToggle.setAttribute('aria-label', dark ? '切换到浅色模式' : '切换到深色模式')
  themeColor.setAttribute('content', dark ? '#060609' : '#f5f5f7')
}
themeToggle.addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme !== 'dark'
  if (dark) document.documentElement.dataset.theme = 'dark'
  else delete document.documentElement.dataset.theme
  try { localStorage.setItem('ymd-theme', dark ? 'dark' : 'light') } catch (e) {}
  syncThemeUI()
})
syncThemeUI()

// ——— 滚动动效：进入视口渐入，离开视口渐出 ———
const revealTargets = document.querySelectorAll('.reveal')
if ('IntersectionObserver' in window && !reduceMotion.matches) {
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      entry.target.classList.toggle('in', entry.isIntersecting)
    }
  }, { rootMargin: '0px 0px -8%', threshold: 0.08 })
  for (const target of revealTargets) observer.observe(target)
} else {
  for (const target of revealTargets) target.classList.add('in')
}

// ——— 减少动态偏好：暂停首页视频 ———
if (reduceMotion.matches) {
  for (const video of document.querySelectorAll('video[autoplay]')) {
    video.removeAttribute('autoplay')
    video.pause()
  }
}

// ——— 随滚动缩放的产品图（Apple 式 scroll-linked 动效）———
const zoomFigures = [...document.querySelectorAll('[data-zoom]')]
if (!reduceMotion.matches && zoomFigures.length) {
  const easeOutCubic = t => 1 - Math.pow(1 - t, 3)
  let ticking = false

  function updateZoom() {
    ticking = false
    const viewportHeight = window.innerHeight
    for (const figure of zoomFigures) {
      const rect = figure.getBoundingClientRect()
      if (rect.bottom < 0 || rect.top > viewportHeight) continue
      const progress = Math.min(Math.max((viewportHeight - rect.top) / (viewportHeight * 0.75), 0), 1)
      const eased = easeOutCubic(progress)
      figure.style.transform = `scale(${(0.9 + 0.1 * eased).toFixed(4)})`
      figure.style.opacity = (0.3 + 0.7 * eased).toFixed(3)
    }
  }

  function onScroll() {
    if (ticking) return
    ticking = true
    requestAnimationFrame(updateZoom)
  }

  addEventListener('scroll', onScroll, { passive: true })
  addEventListener('resize', onScroll)
  updateZoom()
}

// ——— Markdown 实时编辑打字机演示 ———
const sourceEl = document.getElementById('demo-source-code')
const renderedEl = document.getElementById('demo-rendered')

if (sourceEl && renderedEl) {
  const DEMO_TEXT = `# 从想法到方案

把散落的想法写下来，**整理成可以执行的下一步**

## 设计目标
- 写作：从一句话开始
- 整理：把同类想法放在一起
- 展开：画出主题之间的关系
`

  const escapeHtml = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const inline = s => escapeHtml(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')

  // 极简实时渲染：标题 / 加粗 / 列表 / 段落，随输入逐帧重排
  function renderMarkdown(src) {
    let html = ''
    let inList = false
    for (const line of src.split('\n')) {
      const isItem = line.startsWith('- ')
      if (inList && !isItem) { html += '</ul>'; inList = false }
      if (line.startsWith('# ')) html += `<h1>${inline(line.slice(2))}</h1>`
      else if (line.startsWith('## ')) html += `<h2>${inline(line.slice(3))}</h2>`
      else if (isItem) {
        if (!inList) { html += '<ul>'; inList = true }
        html += `<li>${inline(line.slice(2))}</li>`
      } else if (line.trim()) html += `<p>${inline(line)}</p>`
    }
    if (inList) html += '</ul>'
    return html
  }

  if (reduceMotion.matches) {
    // 减少动态：直接展示完整排版结果
    sourceEl.textContent = DEMO_TEXT
    renderedEl.innerHTML = renderMarkdown(DEMO_TEXT)
  } else {
    let index = 0
    let timer = null
    let running = false

    function tick() {
      if (!running) return
      index++
      const slice = DEMO_TEXT.slice(0, index)
      sourceEl.textContent = slice
      renderedEl.innerHTML = renderMarkdown(slice)
      if (index >= DEMO_TEXT.length) {
        // 完整展示片刻后重新开始
        timer = setTimeout(() => {
          if (!running) return
          index = 0
          sourceEl.textContent = ''
          renderedEl.innerHTML = ''
          timer = setTimeout(tick, 500)
        }, 4500)
        return
      }
      const ch = DEMO_TEXT[index - 1]
      timer = setTimeout(tick, ch === '\n' ? 180 : 45 + (index % 5) * 12)
    }

    const start = () => {
      if (running) return
      running = true
      tick()
    }
    const stop = () => {
      running = false
      clearTimeout(timer)
    }

    // 只在演示进入视口时打字，离开后暂停
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(entries => {
        if (entries[0].isIntersecting) start()
        else stop()
      }, { threshold: 0.15 }).observe(sourceEl.closest('.demo-window'))
    } else {
      start()
    }
  }
}
