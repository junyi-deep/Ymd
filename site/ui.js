export const $ = (selector, root = document) => root.querySelector(selector)
export const all = (selector, root = document) => [...root.querySelectorAll(selector)]
export const icon = (name) => '<svg aria-hidden="true"><use href="./assets/icons.svg#' + name + '"/></svg>'
export const reduced = matchMedia('(prefers-reduced-motion: reduce)')

let timer
export function notice(message) {
  const target = $('#notice')
  target.textContent = message
  target.classList.add('visible')
  clearTimeout(timer)
  timer = setTimeout(() => target.classList.remove('visible'), 2400)
}

export function tabs(selector, onChange) {
  const items = all(selector + ' [role=tab]')
  let current = -1
  function activate(index, focus = false) {
    if (current === index) return
    current = index
    for (const [i, item] of items.entries()) {
      item.setAttribute('aria-selected', String(index === i))
      item.tabIndex = i === index ? 0 : -1
    }
    const selected = items[index]
    document.getElementById(selected.getAttribute('aria-controls')).setAttribute('aria-labelledby', selected.id)
    if (focus) selected.focus({ preventScroll: true })
    onChange(selected.id, index)
  }
  items.forEach((item, i) => {
    item.addEventListener('click', () => activate(i))
    item.addEventListener('keydown', (e) => {
      const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: items.length - 1 }[e.key]
      if (next !== undefined) {
        e.preventDefault()
        activate((next + items.length) % items.length, true)
      }
    })
  })
  activate(0)
  return activate
}

export function tooltips() {
  const tip = document.createElement('div')
  tip.id = 'tip'
  tip.setAttribute('role', 'tooltip')
  tip.popover = 'manual'
  let target, timer
  const hide = () => {
    clearTimeout(timer)
    tip.remove()
    target = null
  }
  const prepare = (e) => {
    if (e.pointerType === 'touch') return
    const item = e.target.closest('[data-tip],button[aria-label],a[aria-label]')
    if (!item || item === target) return
    hide()
    target = item
    timer = setTimeout(
      () => {
        if (!item.isConnected) return
        tip.textContent = item.dataset.tip || item.ariaLabel
        const bounds = item.getBoundingClientRect()
        ;(item.closest('dialog') || document.body).append(tip)
        tip.showPopover?.()
        const w = tip.offsetWidth,
          h = tip.offsetHeight
        tip.style.left = Math.max(7, Math.min(innerWidth - w - 7, bounds.left + (bounds.width - w) / 2)) + 'px'
        tip.style.top = (bounds.bottom + h + 14 < innerHeight ? bounds.bottom + 7 : bounds.top - h - 7) + 'px'
      },
      e.type === 'focusin' ? 110 : 370
    )
  }
  document.addEventListener('pointerover', prepare)
  document.addEventListener('pointerout', (e) => {
    if (!target?.contains(e.relatedTarget)) hide()
  })
  document.addEventListener('focusin', (e) => {
    if (e.target.matches(':focus-visible')) prepare(e)
  })
  for (const event of ['keydown', 'pointerdown', 'focusout', 'scroll', 'close'])
    document.addEventListener(event, hide, true)
  window.addEventListener('blur', hide)
  window.addEventListener('resize', hide)
}
