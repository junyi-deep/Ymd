import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { CalendarDays, Check, ChevronRight, CircleAlert, Copy, FilePlus2, FileText, FolderInput, FolderOpen, Home, ListTree, Network, PanelLeft, LocateFixed, Minus, Save, Search, Shapes, Square, X } from 'lucide-react'
import { defaultPreferences, defaultUpdateProxy, documentFontSizes, windowBlurTint, windowMaterialFor, type Command, type DocumentFile, type EditorMode, type Entry, type FileKind, type JournalDay, type JournalList, type Preferences, type RecoveryEntry, type Scope, type SearchHit, type TreeChange, type TreeMutation, type UpdateProxyInput, type VersionStatus } from '../shared/contracts'
import { documentLinkPath } from './documentLinks'
import { documentModePaths, moveDocumentMode } from './documentModes'
import { RenameInput } from './RenameInput'
import { useSidebarState, WorkspaceSidebar } from './WorkspaceSidebar'
import { IconButton } from './IconButton'
import type { SettingsPage } from './Settings'
import { useDocumentSync } from './useDocumentSync'
import { useFileMarks } from './useFileMarks'
import { useDocuments, type Session } from './documents'
import type { OutlineSession } from './editors/outlineEditing'
import type { DocumentViewPosition } from './editors/viewPosition'
import { copyMapAppearance, discardInterruptedMapImports, initializeMapSettings, loadMapAppearance, relocateMapAppearance, saveImportedMap, styledMapPaths } from './editors/mapAppearance'
import { forgetAudio, storeAudio } from './editors/mapAudio'
import { mapDocumentPath, mapDocumentSheets, registerMapDocument, registeredMapPaths, relocateMapDocument, removeMapDocument } from './editors/mapDocumentLinks'
import { findTopic, type TopicLink } from './editors/mapTopicLinks'
import { shortcutLabel, shortcutValue, type AppShortcut } from '../shared/shortcuts'
import { moveOutlineDepth, outlineDepthPaths } from './editors/markdownOutlineDepth'

const Settings = lazy(() => import('./Settings').then(module => ({ default: module.Settings })))
const SearchDialog = lazy(() => import('./SearchDialog').then(module => ({ default: module.SearchDialog })))
const MarkdownEditor = lazy(() => import('./editors/Markdown').then(module => ({ default: module.MarkdownEditor })))
const OutlineEditor = lazy(() => import('./editors/Outline').then(module => ({ default: module.OutlineEditor })))
const MindMapEditor = lazy(() => import('./editors/MindMap'))
const JournalStream = lazy(() => import('./JournalStream'))
const DrawingEditor = lazy(() => import('./editors/Drawing'))
const modes = [
  { value: 'markdown', label: 'Markdown', icon: FileText },
  { value: 'outline', label: '大纲', icon: ListTree },
  { value: 'map', label: '思维导图', icon: Network },
] as const

// Keep event props stable across edits while always reading the latest committed session.
function useEvent<Args extends unknown[], Result>(action: (...args: Args) => Result) {
  const latest = useRef(action)
  useLayoutEffect(() => { latest.current = action })
  return useCallback((...args: Args) => latest.current(...args), [])
}

type Prompt =
  | { type: 'close'; path?: string; install?: boolean }
  | { type: 'conflict'; path: string }
  | { type: 'recovery' }
  | { type: 'trash'; session: Session }
  | { type: 'tree-trash'; entries: Entry[] }

export function App({ bootstrap }: { bootstrap: ReturnType<typeof window.desktop.initialize> }) {
  const sessions = useDocuments()
  const active = sessions.active
  const [library, setLibrary] = useState<Entry>()
  const [journalRoot, setJournalRoot] = useState<Entry>()
  const [journals, setJournals] = useState<JournalList>()
  const [cleaningJournals, setCleaningJournals] = useState(false)
  const [recent, setRecent] = useState<Entry[]>([])
  const [defaultStickerDirectory, setDefaultStickerDirectory] = useState('')
  const [documentHistory, setDocumentHistory] = useState<Entry[]>([])
  const sidebarState = useSidebarState()
  const { batch, setBatch, setRevealLocalPath, setRenamingEntry } = sidebarState
  const [windowsAcrylic, setWindowsAcrylic] = useState(false)
  const [platform, setPlatform] = useState('')
  const [maximized, setMaximized] = useState(false)
  const [preferences, setPreferences] = useState(defaultPreferences)
  const lastPreferences = useRef(preferences)
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const [macReducesTransparency, setMacReducesTransparency] = useState(false)
  const [sidebar, setSidebar] = useState(true)
  const [settings, setSettings] = useState(false)
  const [version, setVersion] = useState('')
  const [release, setRelease] = useState<VersionStatus>()
  const [updateProxy, setUpdateProxy] = useState(defaultUpdateProxy)
  const [dismissedUpdate, setDismissedUpdate] = useState<string>()
  const [checking, setChecking] = useState(false)
  const releaseCheckInFlight = useRef(false)
  const updateInstallInFlight = useRef(false)
  const [settingsPage, setSettingsPage] = useState<SettingsPage>('外观')
  const [searchOpen, setSearchOpen] = useState(false)
  const [jump, setJump] = useState<{ path: string; line: number; id: number }>()
  const [mapJump, setMapJump] = useState<{ path: string; target: TopicLink }>()
  const [revision, setRevision] = useState(0)
  const [find, setFind] = useState(0)
  const findHost = useRef<HTMLDivElement>(null)
  const [prompt, setPrompt] = useState<Prompt>()
  const [recoveries, setRecoveries] = useState<RecoveryEntry[]>([])
  const deferredConflicts = useRef(new Map<string, string | null | undefined>())
  const [notice, setNotice] = useState('')
  const marks = useFileMarks(setNotice)
  const [busy, setBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const importPending = useRef(false)
  const [rename, setRename] = useState<{ session: Session; name: string; inDocument?: boolean }>()
  const flushEditor = useRef<(() => void) | undefined>(undefined)
  const outlineSessions = useRef(new Map<string, OutlineSession>())
  const viewPositions = useRef(new Map<string, DocumentViewPosition>())
  const registerFlush = useCallback((flush?: () => void) => { flushEditor.current = flush }, [])
  useEffect(() => window.desktop.onWindowMaximized(setMaximized), [])
  const modal = useRef<HTMLDialogElement>(null)
  const commandRef = useRef<(command: Command) => void>(() => {})
  const openIntent = useRef(0)
  const externalOpen = useRef<(files: DocumentFile[]) => void>(() => {})
  const dark = preferences.theme === 'dark' || (preferences.theme === 'system' && systemDark)

  const message = (error: unknown) => String(error instanceof Error ? error.message : error).replace(/^Error invoking remote method '[^']+': Error: /, '')
  function run(action: () => Promise<unknown>) {
    setNotice('')
    void action().catch(error => setNotice(message(error)))
  }

  function updatePreferences(patch: Partial<Preferences>) {
    const next = { ...lastPreferences.current, ...patch }
    lastPreferences.current = next
    setPreferences(next)
    run(async () => { await window.desktop.setPreferences(patch) })
  }

  async function checkForUpdates() {
    if (releaseCheckInFlight.current) return
    releaseCheckInFlight.current = true
    setChecking(true)
    try {
      setRelease(await window.desktop.checkForUpdates())
    } catch (error) {
      setNotice(message(error))
    } finally {
      releaseCheckInFlight.current = false
      setChecking(false)
    }
  }

  useEffect(() => {
    run(async () => {
      discardInterruptedMapImports()
      const result = await bootstrap
      setLibrary(result.library)
      setJournalRoot(result.journalRoot)
      setRecent(result.recent)
      setDocumentHistory(result.documentHistory)
      setDefaultStickerDirectory(result.defaultStickerDirectory)
      setWindowsAcrylic(result.windowsAcrylic)
      setMacReducesTransparency(result.macReducesTransparency)
      setPlatform(result.platform)
      setVersion(result.version)
      setUpdateProxy(result.updateProxy)
      if (result.release.update) setRelease(result.release)
      setPreferences(result.preferences)
      lastPreferences.current = result.preferences
      setRecoveries(result.recoveries)
      if (result.recoveries.length) setPrompt({ type: 'recovery' })
      if (result.initialFile) {
        const file = result.initialFile
        showFile(file, isJournalPath(result.journalRoot, file.path, result.platform) ? 'journal'
          : within(result.library, file.path, result.platform) ? 'library' : 'local')
      }
    })
    const unsubscribeExternalOpen = window.desktop.onExternalOpen(files => externalOpen.current(files))
    const query = matchMedia('(prefers-color-scheme: dark)')
    const onTheme = () => setSystemDark(query.matches)
    // The initial mount already reads the tree. Only refresh after leaving
    // the application and coming back, not on the first window.show().
    const onFocus = () => setRevision(value => value + 1)
    const onBlur = () => window.addEventListener('focus', onFocus, { once: true })
    query.addEventListener('change', onTheme)
    const unsubscribeTransparency = window.desktop.onReducedTransparency(setMacReducesTransparency)
    window.addEventListener('blur', onBlur)
    const unsubscribeUpdate = window.desktop.onUpdateStatus(setRelease)
    const unsubscribePreferences = window.desktop.onPreferences(next => { lastPreferences.current = next; setPreferences(next) })
    const unsubscribeRecovery = window.desktop.onRecoveryList(entries => {
      setRecoveries(entries)
      if (!entries.length) setPrompt(current => current?.type === 'recovery' ? undefined : current)
    })
    const unsubscribeHistory = window.desktop.onDocumentHistory(setDocumentHistory)
    const unsubscribeJournals = window.desktop.onJournalsChanged(setJournals)
    const unsubscribeWorkspace = window.desktop.onWorkspaceChange(next => {
      setLibrary(next.library)
      setRecent(next.recent)
      if (!next.recordsOnly) setRevision(value => value + 1)
    })
    const unsubscribe = window.desktop.onCommand(command => commandRef.current(command))
    return () => {
      unsubscribeExternalOpen()
      unsubscribe()
      unsubscribeTransparency()
      unsubscribeUpdate()
      unsubscribePreferences()
      unsubscribeRecovery()
      unsubscribeHistory()
      unsubscribeWorkspace()
      unsubscribeJournals()
      query.removeEventListener('change', onTheme)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  useEffect(() => {
    if (!library) return
    const frame = requestAnimationFrame(() => { void window.desktop.workspacePainted().catch(() => {}) })
    return () => cancelAnimationFrame(frame)
  }, [!!library])

  useEffect(() => {
    if (preferences.autoDownloadUpdates && release?.update?.canDownload && !release.progress) {
      void window.desktop.downloadUpdate().catch(() => {})
    }
  }, [preferences.autoDownloadUpdates, release?.update?.version, release?.update?.canDownload, release?.progress?.state])

  async function saveUpdateProxy(input: UpdateProxyInput) {
    const saved = await window.desktop.setUpdateProxy(input)
    setUpdateProxy(saved)
    return saved
  }

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.documentElement.dataset.size = preferences.size
    document.documentElement.dataset.windowMaterial = windowMaterialFor(preferences, platform, windowsAcrylic, macReducesTransparency)
    const tint = preferences.windowTransparent ? 1 - preferences.windowTransparency / 100 : windowBlurTint
    document.documentElement.style.setProperty('--window-tint-opacity', String(tint))
    document.documentElement.style.setProperty('--interface-font-size', preferences.interfaceFontSize + 'px')
    document.documentElement.style.setProperty('--document-font-size', preferences.documentFontSize + 'px')
    const family = preferences.interfaceFont
    document.documentElement.style.setProperty('--interface-font', ['system-ui', 'serif', 'monospace'].includes(family) ? family : JSON.stringify(family))
    document.documentElement.dataset.animation = preferences.animations ? 'full' : 'reduced'
    document.documentElement.dataset.documentTheme = preferences.documentTheme
  }, [dark, platform, preferences, windowsAcrylic, macReducesTransparency])

  useEffect(() => {
    if (settings || prompt || searchOpen || active?.kind !== 'markdown' || active.mode === 'map') return
    let distance = 0
    let previousTime = 0
    const resizeText = (event: WheelEvent) => {
      if (!event.ctrlKey || event.altKey || event.metaKey || !event.deltaY ||
          !(event.target instanceof Element) ||
          !event.target.closest('.markdown-surface, .document-outline nav, .outline-content, .journal-preview')) return
      event.preventDefault()
      event.stopPropagation()
      const delta = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 40 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 800 : 1)
      if (event.timeStamp - previousTime > 200 || Math.sign(delta) !== Math.sign(distance)) distance = 0
      previousTime = event.timeStamp
      distance += delta
      const steps = Math.trunc(distance / 100)
      if (!steps) return
      distance -= steps * 100
      const current = lastPreferences.current.documentFontSize
      const size = Math.max(documentFontSizes.min, Math.min(documentFontSizes.max, current - steps))
      if (size !== current) updatePreferences({ documentFontSize: size })
    }
    window.addEventListener('wheel', resizeText, { capture: true, passive: false })
    return () => window.removeEventListener('wheel', resizeText, true)
  }, [active?.kind, active?.mode, settings, prompt, searchOpen])

  useEffect(() => {
    if (!settings || prompt || searchOpen) return
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 && !event.defaultPrevented) setSettings(false)
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [settings, prompt, searchOpen])

  useEffect(() => {
    if (prompt && modal.current && !modal.current.open) modal.current.showModal()
    if (!prompt && modal.current?.open) modal.current.close()
  }, [prompt])

  const flushIfActive = useEvent((path: string) => {
    if (active?.path === path) flushEditor.current?.()
  })
  const reportSyncError = useEvent((error: unknown) => setNotice(message(error)))
  useDocumentSync(sessions, preferences.autoSave, flushIfActive, reportSyncError)

  const diskVersion = (item?: Session) => item?.disk === null ? null : item?.disk?.version
  useEffect(() => {
    for (const path of deferredConflicts.current.keys()) {
      if (!sessions.documents.some(item => item.path === path && item.conflict)) deferredConflicts.current.delete(path)
    }
    if (prompt) return
    const conflict = sessions.documents.find(document => document.conflict && document.text !== document.saved &&
      (!deferredConflicts.current.has(document.path) || deferredConflicts.current.get(document.path) !== diskVersion(document)))
    if (conflict) setPrompt({ type: 'conflict', path: conflict.path })
  }, [sessions.documents, prompt])

  function dismissPrompt() {
    if (prompt?.type === 'close') void window.desktop.cancelClose()
    if (prompt?.type === 'conflict') deferredConflicts.current.set(prompt.path,
      diskVersion(sessions.latest.current.find(document => document.path === prompt.path)))
    setPrompt(undefined)
  }

  const within = useCallback((entry: Entry, path: string, system = platform) => {
    const normalize = (value: string) => system === 'win32' ? value.toLowerCase() : value
    const source = normalize(entry.path)
    const target = normalize(path)
    return source === target || entry.kind === 'directory' &&
      target.startsWith(source.replace(/[\\/]$/, '') + (system === 'win32' ? '\\' : '/'))
  }, [platform])

  const isJournalPath = useCallback((root: Entry, file: string, system = platform) => {
    const name = file.split(/[\\/]/).at(-1)
    if (!name || !/^\d{4}-\d{2}-\d{2}\.md$/.test(name)) return false
    const parent = file.slice(0, -name.length - 1)
    return system === 'win32' ? root.path.toLowerCase() === parent.toLowerCase() : root.path === parent
  }, [platform])

  const scopeOf = useCallback((path: string): Scope => {
    if (journalRoot && isJournalPath(journalRoot, path)) return 'journal'
    return library && within(library, path) ? 'library' : 'local'
  }, [journalRoot, isJournalPath, library, within])

  function showFile(file: Parameters<typeof sessions.open>[0], scope = scopeOf(file.path)) {
    if (active?.path !== file.path) flushEditor.current?.()
    if (journalRoot && isJournalPath(journalRoot, file.path)) scope = 'journal'
    const fallback = scope === 'journal' ? 'outline' : file.kind === 'markdown' && loadMapAppearance(file.path).imported ? 'map' : 'markdown'
    sessions.open(file, scope, fallback)
    setSettings(false)
    void window.desktop.recordDocumentOpen(file.path).catch(() => {})
    if (scope === 'local') void window.desktop.touchRecent(file.path).catch(() => {})
  }

  function showExternalFiles(files: DocumentFile[]) {
    for (const file of files) showFile(file)
    const last = files.at(-1)
    if (last && scopeOf(last.path) === 'local') setRevealLocalPath(last.path)
  }

  externalOpen.current = files => { ++openIntent.current; showExternalFiles(files) }

  function openJournal(date?: string) {
    const intent = ++openIntent.current
    run(async () => {
      const updated = await window.desktop.listJournals()
      if (intent !== openIntent.current) return
      setJournals(updated)
      const day = date ?? updated.today
      const entry = updated.days.find(item => item.date === day)
      const file = sessions.latest.current.find(session => session.path === entry?.path) ?? await window.desktop.openJournal(day)
      if (intent === openIntent.current) showFile(file, 'journal')
    })
  }

  function cleanJournals() {
    if (cleaningJournals) return
    setCleaningJournals(true)
    run(async () => {
      try {
        const result = await window.desktop.cleanJournals()
        result.removed.forEach(file => moveDocumentMode(file))
        setNotice((result.removed.length ? '已将 ' + result.removed.length + ' 篇空小记移到回收站。' : '没有可清理的空小记。') +
          (result.failed ? ' 有 ' + result.failed + ' 篇未能移到回收站。' : ''))
      } finally { setCleaningJournals(false) }
    })
  }

  function deleteJournal(day: JournalDay) {
    flushEditor.current?.()
    run(async () => {
      if (!await sessions.save(day.path)) throw new Error('小记存在保存冲突，请处理后重试。')
      const session = sessions.latest.current.find(document => document.path === day.path)
      const updated = await window.desktop.deleteJournal(day.date, session?.version)
      updateTreePaths([{ source: { path: day.path, name: day.date + '.md', kind: 'markdown' } }], false)
      setJournals(updated)
      if (active?.path === day.path) {
        const index = journals?.days.findIndex(item => item.path === day.path) ?? 0
        const adjacent = updated.days[Math.max(0, Math.min(index, updated.days.length - 1))]
        if (adjacent) openJournal(adjacent.date)
        else sessions.showHome()
      }
    })
  }

  async function readMapDocument(path: string): Promise<DocumentFile> {
    const file = sessions.latest.current.find(document => document.path === path) ?? await window.desktop.read(path)
    if (file.kind !== 'markdown') throw new Error('请选择 Markdown 文档。')
    return file
  }

  async function followMapDocument(target: TopicLink) {
    const path = target.document && mapDocumentPath(target.document)
    if (!path || scopeOf(path) === 'journal') return false
    const intent = ++openIntent.current
    try {
      const file = await readMapDocument(path)
      if (intent !== openIntent.current) return true
      const sheet = mapDocumentSheets(file).find(item => item.id === target.sheet)
      if (!sheet || target.topic && !findTopic(sheet.tree, target.topic)) return false
      showFile(file)
      sessions.patch(file.path, { mode: 'map' })
      setMapJump({ path: file.path, target: { sheet: target.sheet, topic: target.topic } })
      return true
    } catch { return intent !== openIntent.current }
  }

  const consumedMapJump = useCallback((target: TopicLink) => {
    setMapJump(current => current?.target === target ? undefined : current)
  }, [])

  function openFile() {
    const intent = ++openIntent.current
    run(async () => {
      const file = await window.desktop.chooseFile()
      if (file) {
        setRecent(await window.desktop.listRecent())
        if (intent === openIntent.current) {
          showFile(file)
          if (scopeOf(file.path) === 'local') {
            setSidebar(true)
            setRevealLocalPath(file.path)
          }
        }
      }
    })
  }

  function openDirectory() {
    run(async () => {
      const result = await window.desktop.chooseLocalDirectory()
      if (!result) return
      setRecent(result)
      setSidebar(true)
      if (result[0] && result[0].path !== library?.path) setRevealLocalPath(result[0].path)
    })
  }

  function importWorkbook() {
    const directory = library
    if (!directory || importPending.current) return
    importPending.current = true
    const intent = ++openIntent.current
    setImporting(true)
    run(async () => {
      const reservation = 'ymd.import:' + crypto.randomUUID() + directory.path + '_'.repeat(120)
      const recordings: string[] = []
      let saved = false
      try {
        const source = await window.desktop.chooseXmind()
        if (!source || intent !== openIntent.current) return
        const { importXmind } = await import('./editors/importXmind')
        const { text, appearance, audios, crossDocumentLinks, unconverted } = await importXmind(source.data)
        if (intent !== openIntent.current) return
        const settings = JSON.stringify(appearance)
        // Reserve space for the appearance before writing a new Markdown file.
        try { localStorage.setItem(reservation, settings) }
        catch { throw new Error('导图样式和附件超过当前可用的本机存储空间。') }
        for (const { id, blob } of audios) {
          await storeAudio(id, blob)
          recordings.push(id)
        }
        if (intent !== openIntent.current) return
        const file = await window.desktop.createImportedMarkdown(directory.path, source.name, text)
        localStorage.removeItem(reservation)
        saveImportedMap(file.path, settings)
        saved = true
        if (crossDocumentLinks) {
          try { registerMapDocument(file.path) } catch { unconverted.push('跨文档反向链接') }
        }
        setRevision(value => value + 1)
        if (intent !== openIntent.current) return
        showFile(file)
        if (unconverted.length) setNotice('已导入工作簿。以下内容无法转换：' + unconverted.join('、') + '。')
      } finally {
        localStorage.removeItem(reservation)
        if (!saved) await Promise.allSettled(recordings.map(forgetAudio))
        importPending.current = false
        setImporting(false)
      }
    })
  }

  function changeLibrary(reset = false) {
    run(async () => {
      const entry = await (reset ? window.desktop.resetLibraryDirectory() : window.desktop.chooseLibraryDirectory())
      if (!entry) return
      lastPreferences.current = { ...lastPreferences.current, libraryDirectory: reset ? undefined : entry.path }
      setPreferences(lastPreferences.current)
      setLibrary(entry)
      setSidebar(true)
      setRevision(value => value + 1)
    })
  }

  function openFromSearch(hit: SearchHit) {
    setSearchOpen(false)
    const intent = ++openIntent.current
    run(async () => {
      const file = sessions.latest.current.find(document => document.path === hit.path) ??
        await (documentHistory.some(item => item.path === hit.path) ? window.desktop.openHistoryDocument(hit.path) : window.desktop.read(hit.path))
      if (intent !== openIntent.current) return
      if (!file) { setNotice('这个文档已不在原位置。'); return }
      showFile(file)
      if (hit.line && file.kind === 'markdown') {
        sessions.patch(file.path, { mode: 'markdown' })
        setJump({ path: file.path, line: hit.line, id: Date.now() })
      }
    })
  }

  function finishClose(path?: string, install = false) {
    if (install) {
      if (updateInstallInFlight.current) return
      updateInstallInFlight.current = true
      setBusy(true)
      run(async () => {
        try {
          await window.desktop.installUpdate()
          setPrompt(undefined)
        }
        finally { updateInstallInFlight.current = false; setBusy(false) }
      })
      return
    }
    if (path) { outlineSessions.current.delete(path); viewPositions.current.delete(path); sessions.close(path) }
    else run(async () => {
      await Promise.all(sessions.latest.current.map(document => sessions.journal(document.path, null)))
      await window.desktop.finishClose()
    })
    setPrompt(undefined)
  }

  function requestClose(path?: string, install = false) {
    if (updateInstallInFlight.current) return
    flushEditor.current?.()
    if (sessions.hasPending(path)) {
      run(async () => { await sessions.waitForPending(path); requestClose(path, install) })
      return
    }
    if (sessions.latest.current.some(document => (!path || document.path === path) && document.saved !== document.text)) {
      setPrompt({ type: 'close', path, install })
    } else finishClose(path, install)
  }

  function saveAndClose(path?: string, install = false) {
    run(async () => {
      setBusy(true)
      try {
        for (const document of sessions.latest.current) {
          if ((!path || path === document.path) && !await sessions.save(document.path)) {
            void window.desktop.cancelClose()
            setPrompt(undefined)
            sessions.open(document, document.scope)
            setSettings(false)
            return
          }
        }
        finishClose(path, install)
      } finally {
        if (!updateInstallInFlight.current) setBusy(false)
      }
    })
  }

  commandRef.current = command => {
    if (command === 'close') {
      if (prompt || searchOpen) { void window.desktop.cancelClose(); return }
      requestClose()
    }
    if (prompt) return
    if (command === 'search') { if (!searchOpen) flushEditor.current?.(); setSearchOpen(value => !value) }
    if (searchOpen) return
    if (command === 'open-file') openFile()
    if (command === 'import-xmind') importWorkbook()
    if (command === 'new-file' || command === 'new-drawing') create(command === 'new-drawing' ? 'drawing' : 'markdown')
    if (command === 'preferences') { flushEditor.current?.(); setSettingsPage('外观'); setSettings(value => !value) }
    if (command === 'save' && active) { flushEditor.current?.(); run(() => sessions.save(active.path)) }
    if (command === 'find') {
      if (settings) {
        const input = document.querySelector<HTMLInputElement>('.settings-search input')
        input?.focus()
        input?.select()
        return
      }
      if (active?.kind === 'markdown') setFind(value => value + 1)
      else setSearchOpen(true)
    }
  }

  function create(kind: FileKind = 'markdown', directory = library, inlineRename = false) {
    if (!directory) return
    const intent = ++openIntent.current
    flushEditor.current?.()
    run(async () => {
      const file = await window.desktop.create(directory.path, kind)
      if (file.kind === 'markdown') initializeMapSettings(file.path, lastPreferences.current.mapDefaults)
      setRevision(value => value + 1)
      if (intent === openIntent.current) {
        showFile(file)
        if (inlineRename) startTreeRename(file)
      }
    })
  }

  function createFolder(directory = library, inlineRename = false) {
    if (!directory) return
    run(async () => {
      const folder = await window.desktop.createFolder(directory.path)
      if (inlineRename) startTreeRename(folder)
      setRevision(value => value + 1)
    })
  }

  const entryName = (entry: Entry) => entry.kind === 'directory' ? entry.name : entry.name.replace(/\.[^.]+$/, '')
  function startTreeRename(entry: Entry) {
    setRenamingEntry({ entry, name: entryName(entry) })
  }

  function saveRename(entry: Entry, value: string, cancel: () => void) {
    const name = value.trim()
    if (!name || name === entryName(entry)) cancel()
    else mutateEntries('rename', [entry], name)
  }

  function updateTreePaths(changes: TreeChange[], copying: boolean) {
    const paths = new Set([...marks.pinned, ...marks.starred, ...styledMapPaths(), ...registeredMapPaths(),
      ...outlineDepthPaths(), ...documentModePaths(), ...sessions.latest.current.map(session => session.path)])
    const remapped = new Map<string, string | undefined>()
    let metadataFailed = false
    for (const { source, target } of changes) {
      for (const old of paths) {
        if (!within(source, old)) continue
        const next = target ? target.path + old.slice(source.path.length) : undefined
        if (next === old) continue
        const name = next?.split(/[\\/]/).at(-1) ?? ''
        try {
          if (copying && next) copyMapAppearance(old, next, name)
          else if (next) {
            relocateMapAppearance(old, next, name)
            relocateMapDocument(old, next)
          } else removeMapDocument(old)
        } catch { metadataFailed = true }
        if (copying) continue
        moveOutlineDepth(old, next)
        moveDocumentMode(old, next)
        remapped.set(old, next)
        const outline = outlineSessions.current.get(old)
        outlineSessions.current.delete(old)
        const position = viewPositions.current.get(old)
        viewPositions.current.delete(old)
        if (next) {
          sessions.relocate(old, next, name, scopeOf(next))
          if (outline) outlineSessions.current.set(next, outline)
          if (position) viewPositions.current.set(next, position)
        } else sessions.close(old, scopeOf(old) !== 'journal')
      }
    }
    if (remapped.size) marks.remap(remapped)
    return metadataFailed
  }

  function mutateEntries(operation: TreeMutation['operation'], entries: Entry[], name?: string, clearSelection = false, destination?: string) {
    flushEditor.current?.()
    run(async () => {
      const copying = operation === 'copy' || operation === 'import'
      setBusy(true)
      try {
        if (!copying) {
          const open = sessions.latest.current.filter(session => entries.some(entry => within(entry, session.path)))
          for (const session of open) {
            if (!await sessions.save(session.path)) throw new Error('已有文件在磁盘上发生变化，请解决冲突后重试。')
          }
        }
        const changes = await window.desktop.mutateTree({ operation, name, destination, entries: entries.map(entry => {
          const open = sessions.latest.current.find(session => session.path === entry.path)
          return { ...entry, version: open?.version, text: copying ? open?.text : undefined }
        }) })
        if (!changes) return
        const failed = changes.filter(change => change.error)
        const metadataFailed = updateTreePaths(changes.filter(change => !change.error), copying)
        setRevision(value => value + 1)
        setRecent(await window.desktop.listRecent())
        if (clearSelection) setBatch(failed.length ? new Map(failed.map(({ source }) => [source.path, source])) : undefined)
        if (failed.length) {
          const first = failed[0]
          setNotice((failed.length > 1 ? failed.length + ' 项未完成。' : '') + first.source.name + '，' + first.error)
        } else {
          if (operation === 'rename') {
            setRenamingEntry(undefined)
            setRename(undefined)
          }
          setPrompt(undefined)
          if (metadataFailed) setNotice('文件操作已完成，部分导图信息未能更新。')
        }
        if (failed.length && operation === 'trash') setPrompt({ type: 'tree-trash', entries: failed.map(change => change.source) })
      } finally { setBusy(false) }
    })
  }

  function openPath(path: string, scope?: Scope, fromHistory = false) {
    const intent = ++openIntent.current
    run(async () => {
      const existing = sessions.latest.current.find(session => session.path === path)
      const document = existing ?? await (fromHistory ? window.desktop.openHistoryDocument(path) : window.desktop.read(path))
      if (intent !== openIntent.current) return
      if (document) showFile(document, scope)
      else setNotice('这个文档已不在原位置。')
    })
  }

  function followDocumentLink(document: string, href: string) {
    if (/^(https?:|mailto:)/i.test(href)) { run(() => window.desktop.openExternal(href)); return }
    try {
      const linked = documentLinkPath(href, document, platform)
      if (linked) openPath(linked)
      else setNotice('此链接指向不受支持的文件类型。')
    } catch { setNotice('链接无效。') }
  }

  function moveFile(session: Session) {
    relocateFile(session, saved => window.desktop.move(saved.path, saved.version))
  }

  function relocateFile(session: Session, operation: (saved: Session) => Promise<Parameters<typeof sessions.open>[0] | null>) {
    flushEditor.current?.()
    run(async () => {
      if (!await sessions.save(session.path)) return
      const saved = sessions.latest.current.find(document => document.path === session.path)
      if (!saved) return
      const file = await operation(saved)
      if (!file || file.path === saved.path) return
      const metadataFailed = updateTreePaths([{ source: saved, target: file }], false)
      showFile(file)
      setRecent(await window.desktop.listRecent())
      setRevision(value => value + 1)
      if (metadataFailed) setNotice('文件位置已更新，部分导图信息未能更新。')
    })
  }

  function documentName(session: Session, inDocument = false) {
    const basename = session.name.replace(/\.[^.]+$/, '')
    const editing = rename?.session.path === session.path && !!rename.inDocument === inDocument
    const start = () => setRename({ session, name: basename, inDocument })
    if (editing) return <RenameInput className="document-rename" label={inDocument ? '文档标题' : '文档名称'}
      name={rename.name} busy={busy} change={name => setRename({ ...rename, name })}
      save={name => saveRename(rename.session, name, () => setRename(undefined))} cancel={() => setRename(undefined)} />
    return <button className="document-name" data-tip={'双击或按 F2 重命名\n' + session.path} title={session.path} aria-label={'重命名 ' + (inDocument ? basename : session.name)}
      onDoubleClick={start} onKeyDown={event => {
        if (event.key === 'F2' || event.key === 'Enter') { event.preventDefault(); start() }
      }}>{inDocument ? basename : session.name}</button>
  }

  const filenameTitle = active && active.scope !== 'journal' && preferences.showFilenameTitle
    ? <h1 className="filename-title">{documentName(active, true)}</h1> : undefined

  function removeLocalEntries(entries: Entry[], clearSelection = false) {
    const affected = active?.scope === 'local' && entries.some(entry => within(entry, active.path))
    if (affected) flushEditor.current?.()
    const intent = openIntent.current
    run(async () => {
      setRecent(await window.desktop.removeRecentEntries(entries.map(entry => entry.path)))
      if (clearSelection) setBatch(new Map())
      if (affected && intent === openIntent.current) home()
    })
  }
  const viewingJournal = active?.scope === 'journal'
  useEffect(() => {
    if (!viewingJournal) return
    let current = true
    void window.desktop.listJournals().then(value => { if (current) setJournals(value) },
      error => { if (current) setNotice(message(error)) })
    return () => { current = false }
  }, [viewingJournal])

  const sidebarActions = {
    run: useEvent(run), scopeOf, within, updatePreferences: useEvent(updatePreferences),
    openPath: useEvent(openPath), openJournal: useEvent(openJournal), openFile: useEvent(openFile), openDirectory: useEvent(openDirectory),
    create: useEvent(create), createFolder: useEvent(createFolder), startTreeRename: useEvent(startTreeRename),
    mutateEntries: useEvent(mutateEntries), removeLocalEntries: useEvent(removeLocalEntries),
    saveTreeRename: useEvent((entry: Entry, name: string) => saveRename(entry, name, () => setRenamingEntry(undefined))),
    confirmTrash: useEvent((entries: Entry[]) => setPrompt({ type: 'tree-trash', entries })),
    openSettings: useEvent((page: SettingsPage) => { flushEditor.current?.(); setSettingsPage(page); setSettings(true) }),
  }

  if (!library) return <div className="startup">{notice || '正在打开文档库…'}</div>

  const dirty = active && active.saved !== active.text
  let position = active && viewPositions.current.get(active.path)
  if (active && !position) viewPositions.current.set(active.path, position = {})
  const edit = (text: string) => { if (active) sessions.patch(active.path, { text }) }
  const homeHint = (id: AppShortcut) => {
    const key = shortcutValue(preferences.shortcuts, id, platform)
    return key ? <kbd aria-hidden="true">{shortcutLabel(key, platform)}</kbd> : <ChevronRight size={16} />
  }
  const activeScope = active && scopeOf(active.path)
  const home = () => { flushEditor.current?.(); ++openIntent.current; setSettings(false); sessions.showHome() }
  const saveStatus = active && <button type="button" className="tool-button save-status" aria-label={dirty ? '保存' : '已保存'}
    disabled={!dirty && active.mode !== 'map'} onClick={() => commandRef.current('save')}>
    {dirty ? <Save size={14} /> : <Check size={14} />}{dirty ? '未保存' : '已保存'}
  </button>

  const documentEditor = active && <Suspense fallback={<div className="startup">正在加载编辑器…</div>}>
      {active.kind === 'drawing'
        ? <DrawingEditor key={active.path + ':' + active.reload} text={active.text} dark={dark} onChange={edit}
          backup={() => run(async () => {
            if (await window.desktop.saveCopy(active.path, active.text)) setNotice('已保存原文件副本。')
          })}
          reveal={() => run(() => window.desktop.reveal(active.path))} />
        : active.mode === 'markdown'
          ? <MarkdownEditor key={active.path} reload={active.reload} text={active.text} name={active.name} path={active.path} modified={active.modified} platform={platform} remoteImages={preferences.remoteImages} keyOverrides={preferences.shortcuts} position={position!}
            fontSize={preferences.documentFontSize} conflict={active.conflict}
            gitDiff={preferences} updateGitDiff={updatePreferences}
            outline={preferences.markdownOutline} filenameTitle={filenameTitle} saveStatus={saveStatus}
            width={preferences.markdownPageWidth} codeBlocks={preferences.codeBlocks} setWidth={markdownPageWidth => updatePreferences({ markdownPageWidth })}
            updateOutline={patch => updatePreferences({ markdownOutline: { ...lastPreferences.current.markdownOutline, ...patch } })}
            searchEngine={preferences.searchEngine} registerFlush={registerFlush}
            find={find} findHost={findHost} jump={jump?.path === active.path ? jump : undefined} onChange={edit}
            report={error => setNotice(message(error))}
            followLink={href => followDocumentLink(active.path, href)}
            pinned={marks.pinned.includes(active.path)} starred={marks.starred.includes(active.path)}
            togglePin={() => marks.toggle('pinned', active.path)} toggleStar={() => marks.toggle('starred', active.path)}
            move={viewingJournal ? undefined : () => moveFile(active)}
            trash={viewingJournal ? undefined : () => setPrompt({ type: 'trash', session: active })}
            shortcuts={() => { setSettingsPage('快捷键'); setSettings(true) }}
            printDocument={() => run(async () => {
              const { printMarkdown } = await import('./editors/printMarkdown')
              return window.desktop.printDocument(active.name, await printMarkdown(active.path, active.text))
            })}
            exportPdf={() => run(async () => {
              const { printMarkdown } = await import('./editors/printMarkdown')
              return window.desktop.exportPdf(active.name, await printMarkdown(active.path, active.text))
            })}
            duplicate={() => run(async () => {
              const file = await window.desktop.duplicate(active.path, library.path, active.text)
              setRevision(value => value + 1)
              showFile(file)
            })}
            reveal={() => run(() => window.desktop.reveal(active.path))}
            saveCopy={() => run(async () => {
              const file = await window.desktop.saveCopy(active.path, active.text)
              if (file) { setRecent(await window.desktop.listRecent()); setRevision(value => value + 1); showFile(file) }
            })} />
          : active.mode === 'outline'
            ? <OutlineEditor key={active.path + ':' + active.reload} text={active.text} name={active.name} path={active.path} position={position!}
              find={find} findHost={findHost}
              filenameTitle={filenameTitle} platform={platform} followLink={href => followDocumentLink(active.path, href)} remoteImages={preferences.remoteImages} sessions={outlineSessions.current} onChange={edit}
              width={preferences.outlinePageWidth} embedded={viewingJournal}
              codeOptions={preferences.codeBlocks}
              editRemainderLine={line => {
                setJump({ path: active.path, line, id: Date.now() })
                sessions.setMode(active.path, 'markdown')
              }}
              setWidth={outlinePageWidth => updatePreferences({ outlinePageWidth })}
              remainderVisible={preferences.outlineRemainderVisible} setRemainderVisible={outlineRemainderVisible => updatePreferences({ outlineRemainderVisible })} />
            : <MindMapEditor key={active.path + ':' + active.reload} text={active.text} name={active.name} path={active.path} dark={dark} onChange={edit} find={find} position={position!}
              overviewPreferences={preferences.mapOverview} panelWidth={preferences.mapPanelWidth}
              resizePanel={mapPanelWidth => updatePreferences({ mapPanelWidth })}
              rememberSettings={patch => updatePreferences({ mapDefaults: { ...lastPreferences.current.mapDefaults, ...patch } })}
              stickerDirectory={preferences.stickerDirectory}
              platform={platform} keyOverrides={preferences.shortcuts} remoteImages={preferences.remoteImages}
              remainderVisible={preferences.mapRemainderVisible} setRemainderVisible={mapRemainderVisible => updatePreferences({ mapRemainderVisible })}
              registerFlush={registerFlush} importWorkbook={importWorkbook} importing={importing}
              readMapDocument={readMapDocument} followMapDocument={followMapDocument} consumedMapJump={consumedMapJump}
              entryJump={mapJump?.path === active.path ? mapJump.target : undefined}
              linkDocuments={sessions.documents.filter(document => document.kind === 'markdown' && document.path !== active.path)} />}
    </Suspense>

  return <div className="window" data-platform={platform} data-sidebar={sidebar || settings}
    onDragOverCapture={event => {
      if (event.dataTransfer.types.includes('Files')) event.preventDefault()
    }} onDropCapture={event => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      const files = Array.from(event.dataTransfer.files).filter(file => /\.(md|excalidraw)$/i.test(file.name)).slice(0, 100)
      if (!files.length) return
      event.stopPropagation()
      const intent = ++openIntent.current
      run(async () => {
        const opened = await window.desktop.openDroppedFiles(files)
        if (intent === openIntent.current) showExternalFiles(opened)
      })
    }}
    style={{ '--sidebar-user-width': preferences.sidebarWidth === undefined ? undefined : preferences.sidebarWidth + 'px' } as CSSProperties}>
    <header className="titlebar flex items-center">
      <div className="window-controls flex items-center gap-1">
        <IconButton label="切换侧栏" click={() => { if (settings) setSettings(false); else setSidebar(!sidebar) }}><PanelLeft size={17} /></IconButton>
        <IconButton label="主页" click={home}><Home size={17} /></IconButton>
        {!sidebar && !settings && <IconButton label="每日小记" click={() => openJournal()}><CalendarDays size={17} /></IconButton>}
      </div>
      <div className="titlebar-content">
        <div className="title-path flex min-w-0 items-center gap-2">
          {settings ? <span>设置</span> : active
            ? <><span className="source-label">{activeScope === 'journal' ? '每日小记' : activeScope === 'library' ? '我的文档' : '本机文件'}</span>
              <ChevronRight size={14} />
              {viewingJournal ? <strong>{active.name.replace(/\.md$/, '')}</strong> : documentName(active)}
              {dirty && <span className="unsaved-dot" title="未保存" />}</>
            : <strong>Ymd</strong>}
        </div>
        <div className="document-find-anchor"><div className="document-find-host" ref={findHost} /></div>
        {!settings && active?.kind === 'markdown' && <div className="segments mode-switch" aria-label="编辑模式">
          {modes.filter(item => !viewingJournal || item.value !== 'map').map(({ value, label, icon: Icon }) => <button key={value} type="button" title={label} aria-label={label}
            aria-pressed={active.mode === value} onClick={() => { flushEditor.current?.(); sessions.setMode(active.path, value as EditorMode) }}>
            <Icon size={14} /><span>{label}</span></button>)}
        </div>}
        <div className="title-actions ml-auto flex items-center gap-1">
          {!settings && <>
            {active && <IconButton label="在文件管理器中显示" click={() => run(() => window.desktop.reveal(active.path))}><LocateFixed size={18} /></IconButton>}
            <IconButton label="搜索文档" click={() => commandRef.current('search')}><Search size={18} /></IconButton>
          </>}
          {platform === 'win32' && <div className="window-caption" role="group" aria-label="窗口操作">
            <IconButton label="最小化窗口" click={() => run(() => window.desktop.windowAction('minimize'))}><Minus size={18} /></IconButton>
            <IconButton label={maximized ? '还原窗口' : '最大化窗口'} click={() => run(() => window.desktop.windowAction('maximize'))}>
              {maximized ? <Copy size={18} /> : <Square size={18} />}
            </IconButton>
            <IconButton label="关闭窗口" click={() => run(() => window.desktop.windowAction('close'))}><X size={18} /></IconButton>
          </div>}
        </div>
      </div>
    </header>
    <div className="window-body">
      {settings ? <Suspense fallback={<div className="startup">正在加载设置…</div>}><Settings initialPage={settingsPage} {...{ preferences, platform, library, windowsAcrylic, macReducesTransparency, version, release, checking }}
        defaultStickerDirectory={defaultStickerDirectory}
        onStorageChange={(kind, reset) => run(() => window.desktop.changeStorageDirectory(kind, reset))}
        onOpenStorage={kind => run(() => window.desktop.openStorageDirectory(kind))}
        onLibraryChange={changeLibrary} onReturn={() => setSettings(false)}
        onCheckUpdates={() => void checkForUpdates()} onDownloadUpdate={() => run(() => window.desktop.downloadUpdate())}
        onInstallUpdate={() => requestClose(undefined, true)} updateProxy={updateProxy} onSaveUpdateProxy={saveUpdateProxy}
        onOpenRelease={url => run(() => window.desktop.openExternal(url))}
        onOpenDirectory={() => run(() => window.desktop.openLibraryDirectory())}
        onOpenMarkdownDefaults={() => run(() => window.desktop.openMarkdownDefaults())}
        onChange={updatePreferences} /></Suspense> : <>
        {sidebar && <WorkspaceSidebar {...sidebarActions} {...sidebarState}
          {...{ library, recent, setRecent, revision, viewingJournal, preferences, platform, marks, busy }}
          modalOpen={!!prompt || searchOpen} activePath={active?.path} availableUpdate={release?.update?.version} />}
        <main className="workspace">
          {active?.conflict && <div className="alert"><CircleAlert size={17} /><span>磁盘上的文件已变化。草稿仍在编辑器中。</span>
            <button onClick={() => setPrompt({ type: 'conflict', path: active.path })}>处理冲突</button>
            <button onClick={() => run(async () => {
              const file = await window.desktop.saveCopy(active.path, active.text)
              if (file) { setRecent(await window.desktop.listRecent()); showFile(file) }
            })}>另存副本</button>
          </div>}
          {!active ? <div className="home-screen"><div className="home">
            <h1>我的文档</h1>
            <p>创建文档或打开已有的本机文件。</p>
            {recoveries.length > 0 && <button className="tool-button" onClick={() => setPrompt({ type: 'recovery' })}>恢复未保存的文档</button>}
            <div className="home-actions">
              <button onClick={() => create()}><FilePlus2 size={21} /><span>新建文档</span>{homeHint('new-file')}</button>
              <button onClick={() => create('drawing')}><Shapes size={21} /><span>新建绘图</span>{homeHint('new-drawing')}</button>
              <button onClick={openFile}><FileText size={21} /><span>打开本机文件</span>{homeHint('open-file')}</button>
              <button onClick={openDirectory}><FolderOpen size={21} /><span>打开文件夹</span><ChevronRight size={16} /></button>
              <button onClick={importWorkbook} disabled={importing || !library}><FolderInput size={21} /><span>{importing ? '正在导入 Xmind…' : '导入 Xmind'}</span>{homeHint('import-xmind')}</button>
            </div>
            <section className="home-recent" aria-labelledby="home-recent-title">
              <h2 id="home-recent-title">最近打开</h2>
              {documentHistory.length ? <ul>
                {documentHistory.map(entry => {
                  const Icon = entry.kind === 'drawing' ? Shapes : FileText
                  const parent = entry.path.slice(0, -entry.name.length).replace(/[\\/]$/, '')
                  const location = scopeOf(entry.path) === 'journal' ? '每日小记' : scopeOf(entry.path) === 'library' ? '我的文档' + parent.slice(library.path.length) : parent
                  return <li key={entry.path}><button type="button" className="tree-row" title={entry.path}
                    onClick={() => openPath(entry.path, undefined, true)}>
                    <Icon size={17} aria-hidden="true" /><span><strong>{entry.name}</strong><small>{location}</small></span>
                  </button></li>
                })}
              </ul> : <p>还没有最近打开的文档。</p>}
            </section>
          </div></div> : viewingJournal ? <Suspense fallback={<div className="startup">正在加载小记…</div>}>
            <JournalStream list={journals} active={active.path} open={openJournal} clean={cleanJournals} cleaning={cleaningJournals} remove={deleteJournal}
              width={active.mode === 'outline' ? preferences.outlinePageWidth : preferences.markdownPageWidth}
              setWidth={width => updatePreferences(active.mode === 'outline' ? { outlinePageWidth: width } : { markdownPageWidth: width })}
              drafts={new Map(sessions.documents.map(document => [document.path, document.text]))}
              remoteImages={preferences.remoteImages} followLink={followDocumentLink}>{documentEditor}</JournalStream>
          </Suspense> : documentEditor}
          {active && (active.kind === 'drawing' || active.mode !== 'markdown') && <footer className="document-status">{saveStatus}</footer>}
        </main>
      </>}
    </div>
    {!prompt && notice && <div className="notice" role="alert"><CircleAlert size={17} />{notice}<IconButton label="关闭通知" click={() => setNotice('')}><X size={15} /></IconButton></div>}
    {!settings && !prompt && !notice && release?.progress?.state === 'ready' && release.update &&
      dismissedUpdate !== release.update.version && <div className="notice" role="status">
        <span>{'Ymd ' + release.update.version + ' 已下载'}</span>
        <button className="tool-button" onClick={() => requestClose(undefined, true)}>重启并安装</button>
        <IconButton label="忽略更新通知" click={() => setDismissedUpdate(release.update!.version)}><X size={15} /></IconButton>
      </div>}
    {searchOpen && <Suspense fallback={null}><SearchDialog documents={sessions.documents} history={documentHistory} onOpen={openFromSearch} onClose={() => setSearchOpen(false)} /></Suspense>}
    <dialog ref={modal} aria-labelledby={prompt ? 'prompt-heading' : undefined} onCancel={event => { event.preventDefault(); if (!busy) dismissPrompt() }} onClose={() => setNotice('')}>
      {prompt?.type === 'tree-trash' && <div>
        <h2 id="prompt-heading">移到回收站</h2>
        <p>{prompt.entries.length === 1 ? '将「' + prompt.entries[0].name + '」移到系统回收站。' : '将选中的 ' + prompt.entries.length + ' 项移到系统回收站。'}</p>
        {notice && <p className="form-error" role="alert">{notice}</p>}
        <footer><button onClick={() => setPrompt(undefined)} disabled={busy}>取消</button>
          <button className="destructive" disabled={busy} onClick={() => mutateEntries('trash', prompt.entries, undefined, !!batch)}>移到回收站</button></footer>
      </div>}
      {prompt?.type === 'close' && <div>
        <h2 id="prompt-heading">保留更改</h2><p>{prompt.install ? '重启安装前是否保存未保存的文档？' : '还有未保存的文档。关闭前需要保存吗？'}</p>
        <ul className="dirty-documents">
          {sessions.documents.filter(item => item.text !== item.saved && (!prompt.path || item.path === prompt.path)).map(item =>
            <li key={item.path}><strong>{item.name}</strong><small>{item.path}</small></li>)}
        </ul>
        {notice && <p className="form-error" role="alert">{notice}</p>}
        <footer><button onClick={dismissPrompt} disabled={busy}>取消</button><button onClick={() => finishClose(prompt.path, prompt.install)} disabled={busy}>舍弃</button>
          <button className="primary" onClick={() => saveAndClose(prompt.path, prompt.install)} disabled={busy}>保存</button></footer>
      </div>}
      {prompt?.type === 'trash' && <div>
        <h2 id="prompt-heading">移到回收站</h2><p>将「{prompt.session.name}」移到系统回收站。</p>
        {prompt.session.text !== prompt.session.saved && <p>当前草稿有未保存的更改。</p>}
        {notice && <p className="form-error" role="alert">{notice}</p>}
        <footer><button onClick={() => setPrompt(undefined)} disabled={busy}>取消</button>
          <button className="destructive" disabled={busy} onClick={() => run(async () => {
            setBusy(true)
            try {
              if (!await sessions.save(prompt.session.path)) { setPrompt(undefined); return }
              const saved = sessions.latest.current.find(document => document.path === prompt.session.path)
              if (!saved) return
              await window.desktop.trash(saved.path, saved.version)
              setRecent(await window.desktop.listRecent())
              updateTreePaths([{ source: saved }], false)
              setRevision(value => value + 1)
              setPrompt(undefined)
            } finally { setBusy(false) }
          })}>移到回收站</button></footer>
      </div>}
      {prompt?.type === 'conflict' && (() => {
        const document = sessions.documents.find(item => item.path === prompt.path)
        if (!document) return null
        return <div>
          <h2 id="prompt-heading">文件内容冲突</h2>
          <p>「{document.name}」{document.disk === null ? '已从磁盘移除' : '有外部更改'}。请选择要保留的版本。</p>
          {notice && <p className="form-error" role="alert">{notice}</p>}
          <footer>
            <button disabled={busy} onClick={dismissPrompt}>稍后处理</button>
            <button className="conflict-load" disabled={busy || !document.disk} onClick={() => run(async () => {
              setBusy(true)
              try {
                if (await sessions.reload(document.path)) setPrompt(undefined)
                else { await sessions.refresh(document.path); setNotice('磁盘文件已移除。') }
              } finally { setBusy(false) }
            })}>加载磁盘版本</button>
            <button className="conflict-overwrite" disabled={busy || document.disk === undefined} onClick={() => run(async () => {
              setBusy(true)
              try {
                const ok = await sessions.save(document.path, { version: document.disk?.version ?? null })
                if (ok) setPrompt(undefined)
                else setNotice('磁盘版本再次变更，请重新确认。')
              } finally { setBusy(false) }
            })}>用当前内容覆盖</button>
          </footer>
        </div>
      })()}
      {prompt?.type === 'recovery' && <div>
        <h2 id="prompt-heading">恢复未保存的文档</h2>
        {recoveries.map(entry => <div className="recovery-row" key={entry.id}>
          <span title={entry.path}><strong>{entry.path.split(/[\\/]/).at(-1)}</strong>
            <small>{new Date(entry.updated).toLocaleString()}</small>
            <small>{entry.path}</small></span>
          <button className="tool-button" disabled={busy} onClick={() => run(async () => {
            setBusy(true)
            try {
              if (sessions.latest.current.some(document => document.path === entry.path && document.saved !== document.text)) {
                setNotice('请先保存当前窗口里同名文档的更改。')
                return
              }
              const restored = await window.desktop.restoreDraft(entry.id)
              if (restored) {
                showFile(restored.file)
                await sessions.restore(restored.file, restored.draft, restored.missing, scopeOf(restored.file.path))
                await window.desktop.discardDraft(entry.id)
                setPrompt(current => current?.type === 'recovery' ? undefined : current)
              }
            } finally { setBusy(false) }
          })}>恢复</button>
          <button className="tool-button" disabled={busy} onClick={() => run(async () => {
            await window.desktop.discardDraft(entry.id)
          })}>丢弃</button>
        </div>)}
        {notice && <p className="form-error" role="alert">{notice}</p>}
        <footer><button disabled={busy} onClick={dismissPrompt}>稍后处理</button></footer>
      </div>}
    </dialog>
  </div>
}
