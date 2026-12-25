import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowUpDown } from 'lucide-react'

const builtIn = [['system-ui', '系统默认'], ['serif', '系统衬线'], ['monospace', '系统等宽']] as const
let systemFonts: readonly string[] | undefined

export function FontPicker({ label, value, change, inline = false }: { label: string; value: string; change: (value: string) => void; inline?: boolean }) {
  const picker = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(-1)
  const listId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const [fonts, setFonts] = useState(systemFonts)
  const [failed, setFailed] = useState(false)
  const shown = builtIn.find(([font]) => font === value)?.[1] ?? value
  const matches = useMemo(() => {
    if (!open) return []
    const needle = query.trim().toLocaleLowerCase()
    const result: [string, string][] = []
    for (const [font, name] of builtIn) if ((font + ' ' + name).toLocaleLowerCase().includes(needle)) result.push([font, name])
    for (const name of fonts ?? []) {
      if (name.toLocaleLowerCase().includes(needle)) result.push([name, name])
      if (result.length === 80) break
    }
    return result
  }, [open, fonts, query])

  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }

  function choose(font: string) {
    change(font)
    close()
  }

  useEffect(() => {
    if (open && active >= 0) document.getElementById(listId + '-' + active)?.scrollIntoView({ block: 'nearest' })
    else if (open) document.getElementById(listId)?.scrollTo(0, 0)
  }, [open, active, listId, query])

  useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !picker.current?.contains(event.target)) setOpen(false)
    }
    window.addEventListener('pointerdown', dismiss)
    return () => window.removeEventListener('pointerdown', dismiss)
  }, [open])

  async function toggle() {
    setOpen(!open)
    setActive(-1)
    setQuery('')
    if (open || fonts) return
    try {
      if (!window.queryLocalFonts) throw new Error()
      const local = await window.queryLocalFonts()
      systemFonts = [...new Set(local.map(font => font.family).filter(Boolean))]
        .sort((left, right) => left.localeCompare(right))
      setFonts(systemFonts)
      setFailed(false)
    } catch { setFailed(true) }
  }

  return <div ref={picker} className={inline ? "map-font-picker interface-font-picker" : "map-font-picker"} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }} onKeyDown={event => {
    if (!open || event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  }}>
    <label>{!inline && label}<button type="button" className="tool-button" ref={trigger} aria-haspopup="listbox" aria-label={label + ' ' + shown} aria-expanded={open}
      onClick={() => void toggle()}><span>{shown}</span><ArrowUpDown size={13} /></button></label>
    {open && <div className="map-font-options">
      <input type="search" autoFocus aria-label={'搜索' + label} value={query} placeholder="搜索系统字体"
        role="combobox" aria-controls={listId} aria-expanded="true" aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? listId + '-' + active : undefined}
        onChange={event => { setQuery(event.currentTarget.value); setActive(-1) }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229 || !matches.length) return
          if (event.key === 'Enter' && matches[active]) {
            event.preventDefault()
            choose(matches[active][0])
          }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            const delta = event.key === 'ArrowDown' ? 1 : -1
            setActive(active < 0 ? (delta > 0 ? 0 : matches.length - 1) : (active + delta + matches.length) % matches.length)
          }
        }} />
      {!fonts && <p>{failed ? '无法读取系统字体。' : '正在读取系统字体…'}</p>}
      {fonts && !matches.length && <p>没有匹配的字体</p>}
      <div id={listId} role="listbox" aria-label={label}>{matches.map(([font, name], index) =>
        <button className="tree-row" key={font} id={listId + '-' + index} role="option" type="button" tabIndex={-1}
          aria-selected={font === value} data-selected={index === active} title={name}
          onMouseDown={event => event.preventDefault()} onClick={() => choose(font)}>{name}</button>)}</div>
    </div>}
  </div>
}
