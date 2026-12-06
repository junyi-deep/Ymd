document.documentElement.classList.add('js')

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')

// ——— 滚动淡入 ———
const revealTargets = document.querySelectorAll('.reveal')
if ('IntersectionObserver' in window && !reduceMotion.matches) {
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      entry.target.classList.add('in')
      observer.unobserve(entry.target)
    }
  }, { rootMargin: '0px 0px -8%', threshold: 0.08 })
  for (const target of revealTargets) observer.observe(target)
} else {
  for (const target of revealTargets) target.classList.add('in')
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
      // 图片从进入视口底部开始，滚动到视口约 3/4 处完成放大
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
