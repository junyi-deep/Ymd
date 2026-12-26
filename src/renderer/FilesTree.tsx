import { useEffect, useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from 'react'
import { Check, ChevronDown, ChevronRight, Ellipsis, FileText, Folder, FolderOpen, Minus, Plus, Shapes, Trash2 } from 'lucide-react'
import { RenameInput } from './RenameInput'
import type { Entry } from '../shared/contracts'

export const DocumentIcon = ({ kind }: { kind: Entry['kind'] }) => kind === 'drawing' ? <Shapes size={17} /> : <FileText size={17} />

type EntryAction = (entry: Entry, x: number, y: number) => void
export type TreeDrop = 'inside' | 'before' | 'after'
export interface TreeDrag {
  start: (entry: Entry, reorderable: boolean) => void
  end: () => void
  allowed: (target: Entry, place: TreeDrop) => boolean
  move: (target: Entry, place: TreeDrop) => void
}
const dragType = 'application/x-ymd-entry'
export interface TreeRename {
  path: string
  name: string
  busy: boolean
  change: (name: string) => void
  save: (name: string) => void
  cancel: () => void
}

export function FileTreeRow({ entry, depth, selected, menuOpen, open, onClick, onMenu, onRename, onCreate, checked, onCheck, rename, drag, onExpand, onDelete, onRemove, reorderable = false }: {
  entry: Entry
  depth: number
  selected?: boolean
  menuOpen?: boolean
  open?: boolean
  onClick: (event: MouseEvent<HTMLButtonElement>) => void
  onMenu: (x: number, y: number) => void
  onRename?: (entry: Entry) => void
  onCreate?: (x: number, y: number) => void
  checked?: boolean
  onCheck?: () => void
  rename?: TreeRename
  drag?: TreeDrag
  onExpand?: () => void
  onDelete?: () => void
  onRemove?: () => void
  reorderable?: boolean
}) {
  const folder = entry.kind === 'directory'
  const [dropTarget, setDropTarget] = useState<TreeDrop>()
  const [confirm, setConfirm] = useState(false)
  function dropPlace(event: DragEvent): TreeDrop | undefined {
    if (!drag || !event.dataTransfer.types.includes(dragType)) return
    const bounds = event.currentTarget.getBoundingClientRect()
    const ratio = (event.clientY - bounds.top) / bounds.height
    const place = reorderable && (!folder || ratio < .25 || ratio > .75)
      ? ratio < .5 ? 'before' : 'after' : 'inside'
    if ((folder || place !== 'inside') && drag.allowed(entry, place)) return place
  }
  function anchor(event: MouseEvent<HTMLButtonElement>, action: (x: number, y: number) => void) {
    const bounds = event.currentTarget.getBoundingClientRect()
    action(bounds.left, bounds.bottom + 4)
  }

  const glyph = folder ? <span className="tree-folder-glyph">
    {open ? <FolderOpen size={17} /> : <Folder size={17} />}
    {open ? <ChevronDown className="tree-disclosure" size={17} /> : <ChevronRight className="tree-disclosure" size={17} />}
  </span> : <DocumentIcon kind={entry.kind} />
  return <div className="tree-item" data-selected={selected || checked} data-menu-open={menuOpen} data-tree-path={entry.path} data-drop-target={dropTarget}
    style={{ paddingInlineStart: `min(${5 + depth * 17}px, max(5px, 100% - 99px))` }}
    onDragOver={event => {
      const place = dropPlace(event)
      setDropTarget(place)
      if (!place) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
    }}
    onDragLeave={event => {
      if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDropTarget(undefined)
    }}
    onDrop={event => {
      setDropTarget(undefined)
      const place = dropPlace(event)
      if (!place) return
      event.preventDefault()
      drag?.move(entry, place)
    }}
    onContextMenu={event => {
      event.preventDefault()
      onMenu(event.clientX, event.clientY)
    }}>
    {checked !== undefined && <input type="checkbox" checked={checked} aria-label={'选择 ' + entry.name} onChange={onCheck} />}
    {checked !== undefined && folder && <button type="button" className="icon-button tree-batch-folder"
      aria-label={(open ? '收起 ' : '展开 ') + entry.name} aria-expanded={open} onClick={onExpand}>{glyph}</button>}
    {rename ? <div className="tree-row tree-rename">{glyph}<RenameInput label="新名称" {...rename} /></div> :
      <button className="tree-row" title={entry.name} aria-current={selected ? 'page' : undefined}
        data-tip={folder && checked === undefined ? (open ? '收起 ' : '展开 ') + entry.name : undefined} aria-expanded={folder && checked === undefined ? open : undefined}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey) return
          if (event.key === 'F2' && onRename) { event.preventDefault(); onRename(entry) }
          if (folder && onExpand && ((event.key === 'ArrowRight' && !open) || (event.key === 'ArrowLeft' && open))) {
            event.preventDefault()
            onExpand()
          }
        }}
        draggable={!!drag} onDragStart={event => {
          if (!drag) return
          drag.start(entry, reorderable)
          event.dataTransfer.setData(dragType, entry.path)
          event.dataTransfer.effectAllowed = 'move'
        }} onDragEnd={() => drag?.end()} onClick={onClick}>
        {!(checked !== undefined && folder) && glyph}<span>{entry.name}</span>
      </button>}
    {checked === undefined && !rename && <div className="tree-row-actions">
      {onRemove && <button type="button" className="icon-button tree-row-action" aria-label={'移除 ' + entry.name} title="从本机文件移除"
        onClick={onRemove}><Minus size={15} /></button>}
      {onDelete && <button type="button" className="icon-button tree-row-action tree-delete" data-confirm={confirm}
        aria-label={(confirm ? '确认删除 ' : '删除 ') + entry.name} title={confirm ? '确认移到回收站' : '移到回收站'}
        onBlur={() => setConfirm(false)} onKeyDown={event => { if (event.key === 'Escape') setConfirm(false) }}
        onClick={() => { if (confirm) onDelete(); setConfirm(!confirm) }}>{confirm ? <Check size={15} /> : <Trash2 size={15} />}</button>}
      <button type="button" className="icon-button tree-row-action" aria-haspopup="menu"
        aria-label={'更多操作 ' + entry.name} title="更多操作" onClick={event => anchor(event, onMenu)}><Ellipsis size={15} /></button>
      {onCreate && <button type="button" className="icon-button tree-row-action" aria-haspopup="menu"
        aria-label={'新建于 ' + entry.name} title="新建" onClick={event => anchor(event, onCreate)}><Plus size={15} /></button>}
    </div>}
  </div>
}

interface Props {
  directory: Entry
  active?: string
  menuPath?: string
  revision: number
  depth?: number
  expanded?: boolean
  onOpen: (entry: Entry) => void
  onExpand?: (entry: Entry) => void
  expandedPaths: ReadonlySet<string>
  hiddenPaths?: ReadonlySet<string>
  onToggle: (entry: Entry, open: boolean) => void
  onDelete?: (entry: Entry) => void
  onRemove?: (entry: Entry) => void
  reorderable?: boolean
  onCreate?: EntryAction
  onMenu: EntryAction
  onRename?: (entry: Entry) => void
  selection?: ReadonlyMap<string, Entry>
  rename?: TreeRename
  drag?: TreeDrag
  onSelect?: (entry: Entry) => void
}

export function FilesTree({ directory, active, menuPath, revision, depth = 0, expanded = false, expandedPaths, hiddenPaths, onToggle,
  onOpen, onExpand, onCreate, onMenu, onRename, selection, onSelect, rename, drag, onDelete, onRemove, reorderable }: Props) {
  const open = expanded || expandedPaths.has(directory.path)
  const [entries, setEntries] = useState<Entry[]>()
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const toggleOpen = () => {
    if (!open) onExpand?.(directory)
    onToggle(directory, !open)
  }

  useEffect(() => {
    if (!open) return
    let alive = true
    setError(false)
    window.desktop.list(directory.path).then(result => {
      if (alive) {
        setEntries(result)
        setError(false)
      }
    }, () => { if (alive) setError(true) })
    return () => { alive = false }
  }, [directory.path, open, revision, retry])

  const visible = hiddenPaths?.size ? entries?.filter(entry => !hiddenPaths.has(entry.path)) : entries
  return <>
    {!expanded && <FileTreeRow entry={directory} depth={depth} open={open} onRename={onRename} menuOpen={menuPath === directory.path}
      rename={rename?.path === directory.path ? rename : undefined}
      drag={selection ? undefined : drag} onExpand={toggleOpen} reorderable={reorderable}
      onDelete={onDelete && (() => onDelete(directory))} onRemove={onRemove && (() => onRemove(directory))}
      checked={selection?.has(directory.path)} onCheck={() => onSelect?.(directory)}
      onClick={event => selection || event.shiftKey && onSelect ? onSelect?.(directory) : toggleOpen()}
      onMenu={(x, y) => onMenu(directory, x, y)} onCreate={onCreate && ((x, y) => {
        if (!open) onToggle(directory, true)
        onCreate(directory, x, y)
      })} />}
    {open && (error ? <p className="tree-empty" role="alert">无法读取目录 <button onClick={() => setRetry(value => value + 1)}>重试</button></p> :
      !visible ? <p className="tree-empty">正在读取…</p> : !visible.length ? (
        <p className="tree-empty" style={{ marginInlineStart: expanded ? 9 : 26 }}>{expanded ? '还没有文档' : '空文件夹'}</p>
      ) : renderTreePages(visible, expandedPaths, [active, menuPath, rename?.path], entry => {
        const level = expanded ? depth : depth + 1
        return entry.kind === 'directory'
          ? <FilesTree key={entry.path} directory={entry} depth={level}
            {...{ active, menuPath, revision, expandedPaths, hiddenPaths, onToggle, onOpen, onExpand, onCreate, onMenu, onRename, selection, onSelect, rename, drag, onDelete, onRemove }} />
          : <FileTreeRow key={entry.path} depth={level} entry={entry} onRename={onRename} selected={entry.path === active} menuOpen={menuPath === entry.path}
            drag={selection ? undefined : drag}
            onDelete={onDelete && (() => onDelete(entry))} onRemove={onRemove && (() => onRemove(entry))}
            rename={rename?.path === entry.path ? rename : undefined}
            checked={selection?.has(entry.path)} onCheck={() => onSelect?.(entry)}
            onClick={event => selection || event.shiftKey && onSelect ? onSelect?.(entry) : onOpen(entry)}
            onMenu={(x, y) => onMenu(entry, x, y)} />
      }))}
  </>
}

// Closed folders have the same height as files. Keep a page's identity
// through expansion so focus and drag state survive the switch to natural
// height, and never detach a branch containing expanded descendants.
const pageSize = 32
export function renderTreePages(entries: Entry[], expandedPaths: ReadonlySet<string>,
  retained: (string | undefined)[], render: (entry: Entry) => ReactNode) {
  if (entries.length < pageSize * 4) return entries.map(render)
  const pages: ReactNode[] = []
  for (let start = 0; start < entries.length; start += pageSize) {
    const page = entries.slice(start, start + pageSize)
    const expanded = page.some(item => item.kind === 'directory' && expandedPaths.has(item.path))
    const keep = !start || start + pageSize >= entries.length || page.some(item => retained.includes(item.path))
    pages.push(<TreePage key={start} entries={page} render={render} expanded={expanded} retained={keep} />)
  }
  return pages
}

function TreePage({ entries, render, retained, expanded }: {
  entries: Entry[]
  render: (entry: Entry) => ReactNode
  retained: boolean
  expanded: boolean
}) {
  const root = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [focused, setFocused] = useState(false)
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    const element = root.current!
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), {
      root: element.closest('.sidebar-scroll'), rootMargin: '850px 0px',
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return <div className="tree-page" ref={root} style={expanded ? undefined : { height: 'calc(var(--file-row-height) * ' + entries.length + ')' }}
    onFocus={() => setFocused(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false) }}
    onDragStart={() => setDragging(true)} onDragEnd={() => setDragging(false)}>
    {(near || expanded || retained || focused || dragging) && entries.map(render)}
  </div>
}
