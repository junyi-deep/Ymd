import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, CornerDownLeft, Search, X } from 'lucide-react'
import type { Entry, SearchHit } from '../shared/contracts'
import type { Session } from './documents'
import { DocumentIcon } from './FilesTree'

function highlight(text: string, query: string): ReactNode {
  const needle = query.toLowerCase()
  if (!needle) return text
  const parts: ReactNode[] = []
  const lower = text.toLowerCase()
  let start = 0
  for (let index = lower.indexOf(needle); index >= 0; index = lower.indexOf(needle, start)) {
    parts.push(text.slice(start, index), <mark key={index}>{text.slice(index, index + needle.length)}</mark>)
    start = index + needle.length
  }
  return [...parts, text.slice(start)]
}

function draftResult(document: Session, needle: string): SearchHit | undefined {
  const { path, name, kind, created, modified, opened, text } = document
  const index = kind === 'markdown' ? text.toLowerCase().indexOf(needle) : -1
  if (index < 0 && !name.toLowerCase().includes(needle)) return
  const offset = Math.max(0, index - 24)
  let line = 1
  for (let i = 0; i < index; i++) {
    if (text[i] === '\n' || text[i] === '\r' && text[i + 1] !== '\n') line++
  }
  return { path, name, kind, location: path.slice(0, path.length - name.length - 1), created, modified, opened, line: index < 0 ? undefined : line,
    snippet: index < 0 ? undefined : text.slice(offset, index + needle.length + 100).replace(/\s+/g, ' ').trim() }
}

const timeFormat = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

function recentResults(documents: Session[], history: Entry[]): SearchHit[] {
  const recent = new Map<string, SearchHit>()
  for (const file of [...documents].sort((a, b) => b.opened - a.opened)) {
    const { name, path, kind, created, modified, opened } = file
    recent.set(path, { name, path, kind, created, modified, opened, location: path.slice(0, -name.length - 1) })
  }
  for (const { name, path, kind } of history) {
    if (kind !== 'directory' && !recent.has(path)) recent.set(path, { name, path, kind, location: path.slice(0, -name.length - 1) })
  }
  return [...recent.values()].slice(0, 20)
}

function mergeResults(local: SearchHit[], disk: SearchHit[], dirty: Set<string>, needle: string) {
  const results = new Map(local.map(hit => [hit.path, hit]))
  for (const hit of disk) {
    if (!dirty.has(hit.path) && !results.has(hit.path)) results.set(hit.path, hit)
  }
  const rank = (hit: SearchHit) => hit.name.toLowerCase().includes(needle) ? 1 : 0
  return [...results.values()].sort((a, b) => rank(b) - rank(a) || (b.modified ?? 0) - (a.modified ?? 0)).slice(0, 100)
}

const SearchResult = memo(function SearchResult({ hit, index, active, needle, dirty, select, open }: {
  hit: SearchHit; index: number; active: boolean; needle: string; dirty: boolean
  select: (path: string) => void; open: (hit: SearchHit) => void
}) {
  return <div id={'search-row-' + index} role="option" aria-selected={active}
    className="search-result" onMouseMove={event => { if (event.movementX || event.movementY) select(hit.path) }} onClick={() => open(hit)}>
    <DocumentIcon kind={hit.kind} />
    <div className="min-w-0">
      <div className="search-hit-heading"><strong>{highlight(hit.name, needle)}</strong>
        {dirty && <span>未保存</span>}{hit.line && <span>第 {hit.line} 行</span>}
      </div>
      {hit.snippet && <p className="search-snippet">{highlight(hit.snippet, needle)}</p>}
      <small title={hit.path}>{hit.location}</small>
      <div className="search-result-times">
        {([['创建', hit.created], ['修改', hit.modified], ['打开', hit.opened]] as const).map(([label, value]) =>
          value ? <time key={label} dateTime={new Date(value).toISOString()}>{label} {timeFormat.format(value)}</time> : null)}
      </div>
    </div>
  </div>
})

export function SearchDialog({ documents, history, onOpen, onClose }: {
  history: Entry[]
  documents: Session[]
  onOpen: (hit: SearchHit) => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const options = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string>()
  const [settled, setSettled] = useState('')
  const largeSession = useMemo(() => documents.reduce((size, item) =>
    item.kind === 'markdown' ? size + item.text.length : size, 0) > 256 * 1024, [documents])
  const [remote, setRemote] = useState<{ query: string; hits: SearchHit[]; error?: boolean }>()
  const needle = query.trim().toLowerCase()
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    input.current?.focus()
    return () => element.close()
  }, [])
  useEffect(() => {
    setRemote(undefined)
    setSettled('')
    if (!needle) return
    let current = true
    const timer = window.setTimeout(() => {
      if (largeSession) setSettled(needle)
      window.desktop.search(needle).then(
        hits => { if (current) setRemote({ query: needle, hits }) },
        () => { if (current) setRemote({ query: needle, hits: [], error: true }) },
      )
    }, 130)
    return () => {
      current = false
      window.clearTimeout(timer)
      void window.desktop.cancelSearch()
    }
  }, [needle, largeSession])
  // Preserve keyboard selection by path when slower disk results arrive.
  const dirty = useMemo(() => new Set(documents.filter(item => item.text !== item.saved).map(item => item.path)), [documents])
  const local = useMemo(() => {
    if (!needle) return recentResults(documents, history)
    if (largeSession && needle !== settled) return []
    return documents.flatMap(item => draftResult(item, needle) ?? [])
  }, [documents, history, needle, settled, largeSession])
  const pending = !!needle && remote?.query !== needle
  const hits = useMemo(() => needle ? mergeResults(local, pending ? [] : remote?.hits ?? [], dirty, needle) : local,
    [local, remote, pending, needle, dirty])
  const active = Math.max(0, hits.findIndex(hit => hit.path === selected))
  useLayoutEffect(() => {
    const list = options.current
    if (!list) return
    if (selected === undefined) list.scrollTop = 0
    else list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active, selected, needle, hits])
  function reset() {
    setQuery('')
    setSelected(undefined)
    input.current?.focus()
  }
  return <dialog ref={dialog} className="search-dialog" aria-label="搜索文档"
    onCancel={event => { event.preventDefault(); onClose() }}
    onClick={event => {
      if (event.target !== event.currentTarget) return
      const rect = event.currentTarget.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose()
    }}>
    <div className="search-input"><Search size={19} /><input ref={input} aria-label="搜索文件名或正文" role="combobox"
      aria-controls="search-results" aria-expanded="true" aria-autocomplete="list"
      aria-activedescendant={hits[active] ? 'search-row-' + active : undefined} placeholder="搜索文件名或正文" maxLength={256} value={query}
      onChange={event => { setQuery(event.target.value); setSelected(undefined) }} onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return
        if (event.key === 'Enter' && hits[active]) { event.preventDefault(); onOpen(hits[active]) }
        if (event.key === 'Escape') { event.preventDefault(); onClose(); return }
        if (!hits.length) return
        const direction = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
        const page = event.key === 'PageDown' ? 1 : event.key === 'PageUp' ? -1 : 0
        if (!direction && !page) return
        event.preventDefault()
        const row = page ? options.current?.querySelector<HTMLElement>('[aria-selected="true"]') : null
        const step = row ? Math.max(1, Math.floor((options.current?.clientHeight ?? 0) / row.offsetHeight)) : 1
        const next = page ? Math.max(0, Math.min(hits.length - 1, active + page * step)) : (active + direction + hits.length) % hits.length
        setSelected(hits[next].path)
      }} />
      {query && <button className="icon-button" aria-label="清空搜索" onClick={reset}><X size={16} /></button>}
    </div>
    <div id="search-results" ref={options} className="search-results" role="listbox" aria-label={needle ? '搜索结果' : '最近浏览'}>
      {!needle && <p className="search-label">最近浏览</p>}
      {hits.map((hit, index) => <SearchResult key={hit.path} hit={hit} index={index} active={index === active}
        needle={needle} dirty={dirty.has(hit.path)} select={setSelected} open={onOpen} />)}
      {!hits.length && <p className="search-empty" role="status">{!needle ? '还没有浏览记录' : remote?.query !== needle
        ? '正在搜索…' : remote.error ? '无法完成磁盘搜索' : '没有匹配的文档'}</p>}
    </div>
    <div className="search-footer">
      {needle && <span role="status">{pending ? '搜索中…' : remote?.error ? '磁盘搜索失败' : hits.length === 100 ? '前 100 项' : hits.length + ' 项'}</span>}
      <span><ArrowUp size={13} /><ArrowDown size={13} /> 选择</span><span><CornerDownLeft size={13} /> 打开</span><kbd>Esc 关闭</kbd></div>
  </dialog>
}
