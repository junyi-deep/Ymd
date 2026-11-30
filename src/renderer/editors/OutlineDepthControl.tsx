import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { Layers } from 'lucide-react'

export function OutlineDepthControl({ max, visible, allExpanded, setDepth }: {
  max: number; visible: number; allExpanded: boolean; setDepth: (value: number) => void
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const id = useId()
  useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    window.addEventListener('pointerdown', dismiss)
    return () => window.removeEventListener('pointerdown', dismiss)
  }, [open])

  return <div className="menu-anchor" ref={root} onKeyDown={event => {
    if (!open || event.key !== 'Escape') return
    event.stopPropagation()
    event.preventDefault()
    setOpen(false)
    button.current?.focus()
  }}>
    <button type="button" className="icon-button" ref={button} aria-label="显示层级" title="显示层级"
      aria-expanded={open && max > 1} aria-controls={open && max > 1 ? id : undefined} disabled={max < 2}
      onClick={() => setOpen(!open)}><Layers size={16} /></button>
    {open && max > 1 && <div className="document-menu outline-level-popover" id={id}>
      <div className="outline-level-label"><strong>显示层级</strong><output>{allExpanded ? '全部展开' : visible === max ? '部分折叠' : `第 ${visible} 层`}</output></div>
      <div className="outline-depth" style={{ '--outline-depth-progress': `${(visible - 1) / (max - 1) * 100}%` } as CSSProperties}>
        <div className="outline-depth-marks" aria-hidden="true">{max <= 12 && Array.from({ length: max }, (_, index) =>
          <i key={index} data-passed={index + 1 <= visible} />)}</div>
        <input type="range" min={1} max={max} step={1} value={visible} autoFocus aria-label="展开到指定层级"
          aria-valuetext={allExpanded ? `全部 ${max} 层` : `最深显示到第 ${visible} 层，共 ${max} 层`}
          onChange={event => setDepth(event.currentTarget.valueAsNumber)} />
      </div>
      <div className="outline-level-label"><span>1 层</span><button type="button" title="展开全部层级" onClick={() => setDepth(max)}>全部 {max} 层</button></div>
    </div>}
  </div>
}
