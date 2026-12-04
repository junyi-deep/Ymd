const minimumWidth = 68

export function setColumnWidths(table: HTMLTableElement, widths?: number[]) {
  table.toggleAttribute('data-resized', !!widths)
  table.style.width = widths ? widths.reduce((total, width) => total + width, 0) + 'px' : ''
  table.querySelectorAll('col').forEach((column, index) => {
    column.style.width = widths ? widths[index] + 'px' : ''
  })
}

export function columnResizeHandle(table: HTMLTableElement, column: number, save: (widths: number[]) => void, layoutChanged: () => void) {
  const handle = document.createElement('button')
  handle.type = 'button'
  handle.className = 'markdown-table-resize'
  handle.ariaLabel = '调整第 ' + (column + 1) + ' 列列宽'
  handle.title = handle.ariaLabel + '（拖动或按左右方向键）'

  const measure = () => Array.from(table.rows[0].cells, cell => cell.getBoundingClientRect().width)
  const resize = (initial: number[], delta: number) => {
    const widths = [...initial]
    widths[column] = Math.max(minimumWidth, Math.round(initial[column] + delta))
    return widths
  }
  let drag: { pointer: number; x: number; initial: number[]; wasResized: boolean; widths?: number[] } | undefined
  handle.addEventListener('click', event => event.stopPropagation())
  handle.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag) return
    event.preventDefault()
    event.stopPropagation()
    drag = { pointer: event.pointerId, x: event.clientX, initial: measure(), wasResized: table.hasAttribute('data-resized') }
    handle.setPointerCapture(event.pointerId)
    handle.setAttribute('data-dragging', '')
  })
  handle.addEventListener('pointermove', event => {
    if (drag?.pointer !== event.pointerId || (!drag.widths && event.clientX === drag.x)) return
    drag.widths = resize(drag.initial, event.clientX - drag.x)
    setColumnWidths(table, drag.widths)
    layoutChanged()
  })
  const finish = (event: PointerEvent, commit: boolean) => {
    if (drag?.pointer !== event.pointerId) return
    const { widths, wasResized, initial } = drag
    drag = undefined
    handle.removeAttribute('data-dragging')
    if (!widths) return
    if (commit) save(widths)
    else setColumnWidths(table, wasResized ? initial : undefined)
    layoutChanged()
  }
  handle.addEventListener('pointerup', event => finish(event, true))
  handle.addEventListener('lostpointercapture', event => finish(event, false))
  handle.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' || event.altKey || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    event.stopPropagation()
    save(resize(measure(), event.key === 'ArrowLeft' ? -12 : 12))
    layoutChanged()
  })
  return handle
}
