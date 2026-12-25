// One delegated tooltip also covers controls created by CodeMirror and SVG
// widgets. A manual popover shares Chromium's top layer with modal dialogs.
export function installTooltips() {
  const tip = document.createElement('div')
  tip.className = 'app-tip'
  tip.id = 'ymd-action-tip'
  tip.setAttribute('role', 'tooltip')
  tip.popover = 'manual'

  let target: HTMLElement | undefined
  let title = ''
  let timer = 0
  const visibility = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.target === target && !entry.isIntersecting)) hide()
  })

  function hide() {
    if (!target) return
    window.clearTimeout(timer)
    visibility.disconnect()
    if (title && !target.hasAttribute('title')) target.title = title
    if (target.getAttribute('aria-describedby') === tip.id) target.removeAttribute('aria-describedby')
    target = undefined
    title = ''
    if (tip.matches(':popover-open')) tip.hidePopover()
    tip.remove()
  }

  function control(node: EventTarget | null) {
    if (!(node instanceof Element)) return
    const button = node.closest<HTMLElement>('button, [role="button"], [role="menuitem"], [data-tip], .git-version-option')
    if (!button || button.matches('.outline-preview') || button.closest('.excalidraw')) return
    if (button.matches('[data-tip], [title], [aria-label], .icon-button, [role="menuitem"]') || button.querySelector('svg, img')) return button
  }

  function show(button: HTMLElement) {
    if (button !== target || !button.isConnected || !button.getClientRects().length) return hide()
    const text = button.dataset.tip || button.title || title || button.ariaLabel || button.textContent?.trim()
    if (!text) return hide()
    tip.textContent = text
    if (!button.hasAttribute('aria-describedby') && text !== button.ariaLabel && text !== button.textContent?.trim()) {
      button.setAttribute('aria-describedby', tip.id)
    }
    const owner = button.closest('dialog[open]') ?? document.body
    owner.appendChild(tip)
    tip.showPopover()
    const rect = button.getBoundingClientRect()
    const { width, height } = tip.getBoundingClientRect()
    const gap = 7
    let left = rect.left + (rect.width - width) / 2
    let top = rect.bottom + gap
    if (button.closest('[role="menu"]') && (rect.right + width + gap * 2 < innerWidth || rect.left > width + gap * 2)) {
      left = rect.right + width + gap * 2 < innerWidth ? rect.right + gap : rect.left - gap - width
      top = rect.top + (rect.height - height) / 2
    } else if (top + height + gap > innerHeight) top = rect.top - gap - height
    tip.style.left = Math.max(gap, Math.min(left, innerWidth - gap - width)) + 'px'
    tip.style.top = Math.max(gap, Math.min(top, innerHeight - gap - height)) + 'px'
    visibility.observe(button)
  }

  function schedule(button: HTMLElement, keyboard: boolean) {
    if (target === button) return
    hide()
    target = button
    // Suppress the duplicate, delayed system tooltip while the pointer is here.
    title = button.title || ''
    if (title) {
      if (!button.ariaLabel && !button.textContent?.trim()) button.ariaLabel = title
      button.removeAttribute('title')
    }
    timer = window.setTimeout(() => show(button), keyboard ? 90 : 350)
  }

  document.addEventListener('pointerover', event => {
    if (event.pointerType === 'touch' || event.buttons) return
    const button = control(event.target)
    if (button) schedule(button, false)
    else hide()
  }, true)
  document.addEventListener('pointerout', event => {
    if (target && !(event.relatedTarget instanceof Node && target.contains(event.relatedTarget))) hide()
  }, true)
  document.addEventListener('focusin', event => {
    const button = control(event.target)
    if (button?.matches(':focus-visible')) schedule(button, true)
  }, true)
  document.addEventListener('focusout', hide, true)
  document.addEventListener('keydown', hide, true)
  document.addEventListener('pointerdown', hide, true)
  document.addEventListener('scroll', hide, true)
  document.addEventListener('close', hide, true)
  window.addEventListener('resize', hide)
  window.addEventListener('blur', hide)
}
