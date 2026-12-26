import { memo, useEffect, useRef, useState, type Dispatch, type MouseEvent, type SetStateAction } from 'react'
import { AppWindow, CalendarDays, Check, ChevronDown, ChevronRight, CircleAlert, Copy, FilePlus2, FileText, FolderInput, Folders, ListChecks, LocateFixed, Minus, Pencil, Pin, Plus, Settings2, Shapes, Star, Trash2, X } from 'lucide-react'
import type { Entry, FileKind, Preferences, Scope, TreeMutation } from '../shared/contracts'
import { FileTreeRow, FilesTree, renderTreePages, type TreeDrag, type TreeRename } from './FilesTree'
import { IconButton } from './IconButton'
import { MarkdownMenu, type MenuItem } from './editors/MarkdownMenu'
import { PaneResize } from './PaneResize'
import type { useFileMarks } from './useFileMarks'

type Setter<T> = Dispatch<SetStateAction<T>>

// Selection and inline rename survive collapsing the sidebar or opening settings.
export function useSidebarState() {
  const [batch, setBatch] = useState<Map<string, Entry>>()
  const [batchScope, setBatchScope] = useState<'library' | 'local'>('library')
  const [revealLocalPath, setRevealLocalPath] = useState<string>()
  const [renamingEntry, setRenamingEntry] = useState<{ entry: Entry; name: string }>()
  return { batch, setBatch, batchScope, setBatchScope, renamingEntry, setRenamingEntry, revealLocalPath, setRevealLocalPath }
}

interface SidebarProps extends ReturnType<typeof useSidebarState> {
  library: Entry
  recent: Entry[]
  setRecent: Setter<Entry[]>
  revision: number
  activePath?: string
  viewingJournal: boolean
  preferences: Preferences
  platform: string
  marks: ReturnType<typeof useFileMarks>
  availableUpdate?: string
  modalOpen: boolean
  busy: boolean
  run: (action: () => Promise<unknown>) => void
  scopeOf: (path: string) => Scope
  within: (entry: Entry, path: string) => boolean
  updatePreferences: (patch: Partial<Preferences>) => void
  openPath: (path: string, scope?: Scope) => void
  openJournal: () => void
  openFile: () => void
  openDirectory: () => void
  openSettings: (page: '外观' | '应用更新') => void
  create: (kind: FileKind, directory: Entry, inlineRename: boolean) => void
  createFolder: (directory: Entry, inlineRename: boolean) => void
  startTreeRename: (entry: Entry) => void
  saveTreeRename: (entry: Entry, name: string) => void
  confirmTrash: (entries: Entry[]) => void
  mutateEntries: (operation: TreeMutation['operation'], entries: Entry[], name?: string, clearSelection?: boolean, destination?: string) => void
  removeLocalEntries: (entries: Entry[], clearSelection?: boolean) => void
}

export const WorkspaceSidebar = memo(function WorkspaceSidebar({
  library, recent, setRecent, revision, activePath, viewingJournal, preferences, platform, marks, availableUpdate, modalOpen, busy,
  batch, setBatch, batchScope, setBatchScope, renamingEntry, setRenamingEntry, revealLocalPath, setRevealLocalPath,
  run, scopeOf, within, updatePreferences, openPath, openJournal, openFile, openDirectory, openSettings, create, createFolder,
  startTreeRename, saveTreeRename, confirmTrash, mutateEntries, removeLocalEntries,
}: SidebarProps) {
  const [treeMenu, setTreeMenu] = useState<{ kind: 'create' | 'open' | 'entry' | 'batch'; target?: Entry; x: number; y: number; recent?: boolean; anchor?: HTMLButtonElement }>()
  const draggingEntry = useRef<{ entry: Entry; reorderable: boolean }>(undefined)
  useEffect(() => {
    if (!batch || modalOpen || treeMenu) return
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented &&
          !(event.target instanceof Element && event.target.closest('input:not([type="checkbox"]), textarea, [contenteditable]'))) {
        event.preventDefault()
        setBatch(undefined)
      }
    }
    window.addEventListener('keydown', onEscape, true)
    return () => window.removeEventListener('keydown', onEscape, true)
  }, [batch, modalOpen, treeMenu])

  function startBatch(scope: 'library' | 'local') {
    setBatchScope(scope)
    setBatch(new Map())
    if (scope === 'library' && preferences.libraryCollapsed) updatePreferences({ libraryCollapsed: false })
    if (scope === 'local' && preferences.localCollapsed) updatePreferences({ localCollapsed: false })
  }

  function toggleBatch(entry: Entry) {
    setBatch(current => {
      const next = new Map(current)
      if (next.has(entry.path)) next.delete(entry.path)
      else next.set(entry.path, entry)
      return next
    })
  }

  function markedSection(title: string, paths: string[], Icon: typeof Pin) {
    if (!paths.length) return null
    return <section><div className="section-heading"><h2>{title}</h2></div>
      {paths.map(path => <button className="tree-row" key={path} title={path} onClick={() => openPath(path)}
        data-selected={activePath === path}><Icon size={15} /><span>{path.split(/[\\/]/).at(-1)}</span></button>)}
    </section>
  }

  function tree(entry: Entry, scope: Scope, expanded: boolean) {
    return <FilesTree key={entry.path} directory={entry} active={activePath} {...{ revision, expanded }}
      onOpen={file => openPath(file.path, scope)} onRename={!busy && !batch ? startTreeRename : undefined}
      onCreate={(target, x, y) => setTreeMenu({ kind: 'create', target, x, y })}
      selection={scope === batchScope ? batch : undefined} onSelect={scope === batchScope ? toggleBatch : undefined}
      menuPath={treeMenu?.target?.path}
      expandedPaths={expandedFolders} hiddenPaths={scope === 'local' ? hiddenLocalEntries : undefined}
      onToggle={(folder, open) => run(() => window.desktop.setFolderExpanded(folder.path, open))}
      onDelete={busy ? undefined : target => mutateEntries('trash', [target])}
      onRemove={scope === 'local' ? removeLocalEntry : undefined}
      reorderable={scope === 'local'} drag={!busy ? treeDrag : undefined} rename={treeRename}
      onMenu={(target, x, y) => {
        if (scope === batchScope && batch) {
          if (!batch.has(target.path)) toggleBatch(target)
          setTreeMenu({ kind: 'batch', target, x, y })
        } else setTreeMenu({ kind: 'entry', target, x, y, recent: scope === 'local' && target.path === entry.path })
      }}
      onExpand={scope === 'local' ? directory => {
        void window.desktop.touchRecent(directory.path).catch(() => {})
      } : undefined} />
  }
  function removeLocalEntry(entry: Entry) { removeLocalEntries([entry]) }

  useEffect(() => {
    if (!revealLocalPath || preferences.localCollapsed) return
    const tree = document.getElementById('local-section-files')
    if (!tree) return
    const reveal = () => {
      const row = tree.querySelector<HTMLElement>('[data-tree-path="' + CSS.escape(revealLocalPath) + '"]')
      if (row) {
        row.scrollIntoView({ block: 'nearest' })
        setRevealLocalPath(undefined)
      }
    }
    const observer = new MutationObserver(reveal)
    observer.observe(tree, { childList: true, subtree: true })
    reveal()
    const timeout = window.setTimeout(() => observer.disconnect(), 8000)
    return () => { window.clearTimeout(timeout); observer.disconnect() }
  }, [revealLocalPath, preferences.localCollapsed])

  const attachmentNames = new Set(['assets', preferences.attachmentFolder, ...(preferences.attachmentFolders ?? [])].map(name => name.toLowerCase()))
  const fixedAttachments = [preferences.attachmentDirectory, ...(preferences.attachmentDirectories ?? [])].filter((directory): directory is string => !!directory)
  const local = recent.filter(entry => entry.path !== library.path && (entry.kind === 'directory'
    ? preferences.showAttachmentDirectories || !attachmentNames.has(entry.name.toLowerCase()) &&
      !fixedAttachments.some(directory => platform === 'win32' ? directory.toLowerCase() === entry.path.toLowerCase() : directory === entry.path)
    : scopeOf(entry.path) === 'local')).slice(0, preferences.recentLimit)
  const expandedFolders = new Set(preferences.expandedFolders)
  const hiddenLocalEntries = new Set(preferences.hiddenLocalEntries)
  const treeRename: TreeRename | undefined = renamingEntry && {
    path: renamingEntry.entry.path, name: renamingEntry.name, busy,
    change: name => setRenamingEntry({ ...renamingEntry, name }),
    save: name => saveTreeRename(renamingEntry.entry, name),
    cancel: () => setRenamingEntry(undefined),
  }
  const treeDrag: TreeDrag = {
    start: (entry, reorderable) => { draggingEntry.current = { entry, reorderable } },
    end: () => { draggingEntry.current = undefined },
    allowed: (target, place) => {
      const source = draggingEntry.current
      return !!source && source.entry.path !== target.path && (place === 'inside'
        ? !within(source.entry, target.path) && scopeOf(source.entry.path) === scopeOf(target.path)
        : source.reorderable)
    },
    move: (target, place) => {
      const source = draggingEntry.current
      draggingEntry.current = undefined
      if (!source) return
      if (place === 'inside') mutateEntries('move', [source.entry], undefined, false, target.path)
      else run(async () => setRecent(await window.desktop.reorderRecent(source.entry.path, target.path, place === 'after')))
    },
  }
  function revealDirectory(directory: Entry) {
    if (directory.path === library.path) {
      if (preferences.libraryCollapsed) updatePreferences({ libraryCollapsed: false })
    } else if (!expandedFolders.has(directory.path)) run(() => window.desktop.setFolderExpanded(directory.path, true))
  }
  const newItems = (directory: Entry): MenuItem[] => [
    { label: 'Markdown 文档', icon: <FilePlus2 size={16} />, run: () => { revealDirectory(directory); create('markdown', directory, true) } },
    { label: '绘图文件', icon: <Shapes size={16} />, run: () => { revealDirectory(directory); create('drawing', directory, true) } },
    { label: '文件夹', icon: <FolderInput size={16} />, run: () => { revealDirectory(directory); createFolder(directory, true) } },
  ]
  const chosen = [...(batch?.values() ?? [])]
  const batchItems: MenuItem[] = [
    { label: '创建副本', icon: <Copy size={16} />, disabled: !chosen.length, run: () => mutateEntries('copy', chosen, undefined, true) },
    { label: '移动到…', icon: <FolderInput size={16} />, disabled: !chosen.length, run: () => mutateEntries('move', chosen, undefined, true) },
    ...(batchScope === 'local' ? [{ label: '移除', icon: <Minus size={16} />, disabled: !chosen.length, run: () => removeLocalEntries(chosen, true) }] : []),
    { label: '删除', icon: <Trash2 size={16} />, disabled: !chosen.length, run: () => confirmTrash(chosen) },
  ]
  const treeItems: MenuItem[] = treeMenu?.kind === 'batch' ? batchItems : treeMenu?.kind === 'open' ? [
    { label: '新建窗口', icon: <AppWindow size={16} />, run: () => run(() => window.desktop.newWindow()) },
    { label: '打开文件…', icon: <FileText size={16} />, run: openFile },
    { label: '打开文件夹…', icon: <FolderInput size={16} />, run: openDirectory },
  ] : treeMenu?.kind === 'entry' && treeMenu.target ? (() => {
    const { target } = treeMenu
    const items: MenuItem[] = [{ label: '在文件管理器中显示', icon: <LocateFixed size={16} />,
      run: () => run(() => window.desktop.reveal(target.path, target.kind === 'directory')) }]
    if (target.kind === 'directory') items.unshift({ label: '新建', icon: <Plus size={16} />, children: newItems(target) })
    else {
      items.unshift({ label: '在新窗口打开', icon: <AppWindow size={16} />, run: () => run(() => window.desktop.newWindow(target.path)) })
      items.push({ label: marks.pinned.includes(target.path) ? '取消置顶' : '置顶', icon: <Pin size={16} />, run: () => marks.toggle('pinned', target.path) })
      items.push({ label: marks.starred.includes(target.path) ? '取消收藏' : '收藏', icon: <Star size={16} />, run: () => marks.toggle('starred', target.path) })
    }
    if (scopeOf(target.path) === 'library') {
      items.push({ label: '创建副本', icon: <Copy size={16} />, run: () => mutateEntries('copy', [target]) })
      items.push({ label: '移动到…', icon: <FolderInput size={16} />, run: () => mutateEntries('move', [target]) })
    } else {
      items.unshift({ label: '导入到我的文档', icon: <FolderInput size={16} />, run: () => mutateEntries('import', [target]) })
    }
    items.push({ label: '重命名', icon: <Pencil size={16} />, run: () => startTreeRename(target) })
    if (scopeOf(target.path) === 'library') items.push({ label: '删除', icon: <Trash2 size={16} />, separator: true,
      run: () => confirmTrash([target]) })
    if (treeMenu.recent) items.push({ label: '从最近记录移除', icon: <Minus size={16} />, separator: true, run: () => removeLocalEntry(target) })
    return items
  })() : newItems(treeMenu?.target ?? library)
  const menuAt = (event: MouseEvent<HTMLButtonElement>, kind: 'create' | 'open', target?: Entry) => {
    const anchor = event.currentTarget
    const rect = anchor.getBoundingClientRect()
    setTreeMenu(current => current?.anchor === anchor ? undefined : { kind, target, x: rect.left, y: rect.bottom + 4, anchor })
  }

  return <>
    <aside className="sidebar" aria-label="文档导航">
      <div className="sidebar-scroll" onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey) return
        const target = event.target
        if (!(target instanceof HTMLButtonElement) || !target.matches('.tree-item > .tree-row')) return
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        event.preventDefault()
        const rows = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.tree-item > button.tree-row'))
        const next = rows[rows.indexOf(target) + (event.key === 'ArrowDown' ? 1 : -1)]
        next?.focus()
      }}>
        <button className="tree-row journal-nav" type="button" data-selected={viewingJournal} onClick={() => openJournal()}>
          <CalendarDays size={17} /><span>每日小记</span>
        </button>
        {markedSection('置顶', marks.pinned, Pin)}
        {markedSection('收藏', marks.starred, Star)}
        <section>
          <div className="section-heading"><h2><button type="button" className="section-toggle" data-tip={preferences.libraryCollapsed ? '展开我的文档' : '收起我的文档'} aria-expanded={!preferences.libraryCollapsed} aria-controls="library-section-files"
            onClick={() => updatePreferences({ libraryCollapsed: !preferences.libraryCollapsed })}>
            {preferences.libraryCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}我的文档</button></h2>
            <div className="section-actions">
              {batch && batchScope === 'library' ? <>
                <button className="icon-button" type="button" aria-label="全选我的文档" title="全选" onClick={() => run(async () => {
                  const entries = await window.desktop.list(library.path)
                  setBatch(current => current !== batch ? current
                    : entries.every(entry => current.has(entry.path)) ? new Map() : new Map(entries.map(entry => [entry.path, entry])))
                })}><Check size={15} /></button>
                <IconButton label="退出批量操作" click={() => setBatch(undefined)}><X size={17} /></IconButton>
              </> : <>
                <IconButton label="批量操作" click={() => startBatch('library')}><ListChecks size={16} /></IconButton>
                <button className="icon-button" type="button" aria-label="在我的文档新建" aria-expanded={treeMenu?.kind === 'create' && !!treeMenu.anchor} aria-haspopup="menu"
                  onClick={event => menuAt(event, 'create', library)}><Plus size={17} /></button>
              </>}
            </div>
          </div>
          <div id="library-section-files">{!preferences.libraryCollapsed && tree(library, 'library', true)}</div>
        </section>
        <section>
          <div className="section-heading"><h2><button type="button" className="section-toggle" data-tip={preferences.localCollapsed ? '展开本机文件' : '收起本机文件'} aria-expanded={!preferences.localCollapsed} aria-controls="local-section-files"
            onClick={() => updatePreferences({ localCollapsed: !preferences.localCollapsed })}>
            {preferences.localCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}本机文件</button></h2>
            <div className="section-actions">
            {batch && batchScope === 'local' ? <>
              <IconButton label="全选本机文件" click={() => setBatch(current => local.every(entry => current?.has(entry.path))
                ? new Map() : new Map(local.map(entry => [entry.path, entry])))}><Check size={15} /></IconButton>
              <IconButton label="退出本机文件批量操作" click={() => setBatch(undefined)}><X size={17} /></IconButton>
            </> : <IconButton label="本机文件批量操作" click={() => startBatch('local')} disabled={!local.length}><ListChecks size={16} /></IconButton>}
            <button className="icon-button" type="button" aria-label="添加本机文件或文件夹" aria-expanded={treeMenu?.kind === 'open'} aria-haspopup="menu"
              onClick={event => menuAt(event, 'open')}><Plus size={17} /></button>
            </div>
          </div>
          <div id="local-section-files">{!preferences.localCollapsed && (local.length ?
            renderTreePages(local, expandedFolders, [activePath, treeMenu?.target?.path, treeRename?.path, revealLocalPath], entry => entry.kind === 'directory' ? tree(entry, 'local', false) :
            <FileTreeRow key={entry.path} entry={entry} depth={0} selected={activePath === entry.path} menuOpen={treeMenu?.target?.path === entry.path}
              checked={batchScope === 'local' ? batch?.has(entry.path) : undefined} onCheck={() => toggleBatch(entry)}
              rename={treeRename?.path === entry.path ? treeRename : undefined}
              reorderable onRename={!busy && !batch ? startTreeRename : undefined} drag={!busy && !(batch && batchScope === 'local') ? treeDrag : undefined} onRemove={() => removeLocalEntry(entry)}
              onDelete={busy ? undefined : () => mutateEntries('trash', [entry])}
              onClick={() => batch && batchScope === 'local' ? toggleBatch(entry) : openPath(entry.path, 'local')}
              onMenu={(x, y) => {
                if (batch && batchScope === 'local') {
                  if (!batch.has(entry.path)) toggleBatch(entry)
                  setTreeMenu({ kind: 'batch', target: entry, x, y })
                } else setTreeMenu({ kind: 'entry', target: entry, x, y, recent: true })
              }} />)
            : <button className="tree-row subtle" onClick={event => menuAt(event, 'open')}><FileText size={17} /><span>打开本机文件或文件夹…</span></button>)}</div>
        </section>
      </div>
      {batch && <div className="tree-batch-actions" aria-label="批量操作">
        <small>{chosen.length} 项</small>
        {batchItems.map(item => <IconButton key={item.label} label={item.label} click={item.run!} disabled={item.disabled || busy}>{item.icon}</IconButton>)}
      </div>}
      {availableUpdate && <button className="tree-row" onClick={() => openSettings('应用更新')}>
        <CircleAlert size={16} /><span>可更新至 {availableUpdate}</span>
      </button>}
      <div className="sidebar-footer-actions">
        <button className="tree-row sidebar-footer" onClick={() => openSettings('外观')}><Settings2 size={18} /><span>设置</span></button>
        <IconButton label="收起所有文件夹" disabled={!expandedFolders.size} click={() => run(() => window.desktop.collapseAllFolders())}><Folders size={17} /></IconButton>
      </div>
      <PaneResize pane="sidebar" side="left" apply={sidebarWidth => updatePreferences({ sidebarWidth })} />
    </aside>
    {treeMenu && <MarkdownMenu key={treeMenu.kind + ':' + (treeMenu.target?.path ?? '')}
      items={treeItems} close={() => setTreeMenu(undefined)} point={treeMenu} anchor={treeMenu.anchor} nativeStyle />}
  </>
})
