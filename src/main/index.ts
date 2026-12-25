import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeImage, nativeTheme, net, protocol, screen, session, shell } from 'electron'
import type { IpcMainInvokeEvent, WebContents, MediaAccessPermissionRequest, MenuItemConstructorOptions } from 'electron'
import { mkdir, readdir, readFile, writeFile, rename, open, lstat, realpath, stat } from 'node:fs/promises'
import { renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { attachmentFolderName, defaultPreferences, documentFontSizes, interfaceFontSizes, journalCleanupRange, documentHistoryLimit, mapExportExtensions, markdownImageExtension, markdownImageExtensions, paneWidths, recentFilesLimit, searchEngines, windowMaterialFor, windowShadowPresets } from '../shared/contracts'
import type { Command, ContextMenuItem, Desktop, DocumentFile, Entry, FileKind, MapExportKind, MapShotRect, MarkdownImageUpload, Preferences, StorageDirectory, TreeChange, TreeMutation } from '../shared/contracts'
import { Journals, journalDate } from './journals'
import { initializeStorage, migrateStickers } from './storage'
import { installMacShadow } from './macShadow'
import { installWindowFrame } from './windowCorners'
import { Files, compareFileNames, containsPath, entryMetadata, fileKind } from './files'
import { readGitBranch, readGitHistory, readGitVersion } from './gitDocuments'
import { LocalMapLocations } from './localMapLocations'
import { searchRoots } from './search'
import { printView } from './printing'
import { registerPitchWindow } from './pitchWindow'
import { DocumentWatcher } from './documentWatcher'
import { DocumentChecks } from './documentChecks'
import { Recovery } from './recovery'
import { Releases } from './releases'
import { appShortcuts, inputChord, isShortcutAccelerator, readShortcutOverrides, shortcutAccelerator, shortcutMenuLabel, ShortcutSequence, shortcutsFor, shortcutValue,
  type AppShortcut } from '../shared/shortcuts'

const storage = initializeStorage()
const files = new Files()
const documentChecks = new DocumentChecks(files)
const dev = !app.isPackaged && process.argv.includes('--dev')
const rendererRoot = path.join(__dirname, '../renderer')
const rendererUrl = dev ? 'http://127.0.0.1:5173/' : 'ymd://app/'
protocol.registerSchemesAsPrivileged([{ scheme: 'ymd', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }])
function launchFiles(args: string[], cwd: string) {
  return args.filter(argument => !argument.startsWith('-') && fileKind(argument)).map(argument => path.resolve(cwd, argument))
}
const initialPaths = launchFiles(process.argv.slice(process.defaultApp ? 2 : 1), process.cwd())
const primary = app.requestSingleInstanceLock({ files: initialPaths })
let openFromSystem: ((paths: string[]) => void) | undefined
function receiveLaunch(paths: string[]) {
  if (openFromSystem) openFromSystem(paths)
  else initialPaths.push(...paths)
}
if (primary) {
  app.on('open-file', (event, file) => { event.preventDefault(); receiveLaunch(launchFiles([file], process.cwd())) })
  app.on('second-instance', (_event, _args, _cwd, data) => {
    const paths = (data as { files?: unknown } | undefined)?.files
    receiveLaunch(Array.isArray(paths) ? paths.filter((file): file is string => typeof file === 'string' && path.isAbsolute(file) && !!fileKind(file)) : [])
  })
} else app.quit()
type EditorWindow = {
  window: BrowserWindow; initialFile?: Promise<DocumentFile | undefined>; closing: boolean; search?: AbortController
  presented: boolean; pendingOpen: DocumentFile[]
  recording: boolean; keys: ShortcutSequence; documents: Set<string>; watchRevision: number
  draftRevisions: Map<string, symbol>
  frame?: ReturnType<typeof installWindowFrame>
  macShadow?: ReturnType<typeof installMacShadow>
  resolveClose?: (closed: boolean) => void
}
const editors = new Map<number, EditorWindow>()
let lastEditor: EditorWindow | undefined
let quitAllowed = false
let quitPending = false
let windowSize = { width: 1220, height: 800 }
let sizeFile: string | undefined
let sizeTimer: NodeJS.Timeout | undefined
let recovery: Recovery
const documentsWatcher = new DocumentWatcher((id, file) => editors.get(id)?.window.webContents.send('ymd:documentChanged', file))
let preferences = defaultPreferences
const windowsAcrylic = process.platform === 'win32' && Number(process.getSystemVersion().split('.')[2]) >= 22621
const macVibrancy = 'hud'
let preferenceWrite: Promise<unknown> = Promise.resolve()
let appBindings = shortcutsFor('app', preferences.shortcuts, process.platform)

function normalizePreferences(value: (Omit<Partial<Preferences>, 'journalCleanup'> & {
  solidBackground?: boolean; journalCleanup?: boolean | string; outlineCodeLineNumbers?: boolean
}) | null): Preferences {
  const transparency = value?.windowTransparency
  const width = (raw: unknown, { min, max }: { min: number; max: number }) =>
    typeof raw === 'number' && Number.isFinite(raw) ? Math.min(max, Math.max(min, Math.round(raw))) : undefined
  const directory = (raw: unknown) => typeof raw === 'string' && path.isAbsolute(raw) ? raw : undefined
  const map = value?.mapDefaults
  return {
    journalCleanup: value?.journalCleanup !== false && value?.journalCleanup !== 'off',
    journalCleanupDays: width(value?.journalCleanupDays, journalCleanupRange) ??
      width(typeof value?.journalCleanup === 'string' ? Number(value.journalCleanup) : undefined, journalCleanupRange) ?? defaultPreferences.journalCleanupDays,
    theme: value?.theme === 'dark' || value?.theme === 'light' ? value.theme : 'system',
    size: value?.size === 'small' || value?.size === 'large' || value?.size === 'custom' ? value.size : 'normal',
    interfaceFontSize: width(value?.interfaceFontSize, interfaceFontSizes) ?? defaultPreferences.interfaceFontSize,
    documentFontSize: width(value?.documentFontSize, documentFontSizes) ?? defaultPreferences.documentFontSize,
    interfaceFont: typeof value?.interfaceFont === 'string' && value.interfaceFont.trim().length > 0 &&
      value.interfaceFont.length <= 160 && !/[\u0000-\u001f]/.test(value.interfaceFont) ? value.interfaceFont.trim() : defaultPreferences.interfaceFont,
    windowTransparent: typeof value?.windowTransparent === 'boolean' ? value.windowTransparent : value?.solidBackground !== true,
    windowBlur: typeof value?.windowBlur === 'boolean' ? value.windowBlur
      : value?.solidBackground !== true && (process.platform === 'win32' || transparency !== 100),
    windowShadow: {
      enabled: value?.windowShadow?.enabled !== false,
      preset: value?.windowShadow?.preset && Object.hasOwn(windowShadowPresets, value.windowShadow.preset)
        ? value.windowShadow.preset : defaultPreferences.windowShadow.preset,
      color: /^#[0-9a-f]{6}$/i.test(value?.windowShadow?.color ?? '') ? value!.windowShadow!.color.toLowerCase() : defaultPreferences.windowShadow.color,
    },
    libraryCollapsed: value?.libraryCollapsed === true,
    localCollapsed: value?.localCollapsed === true,
    windowTransparency: typeof transparency === 'number' && Number.isFinite(transparency)
      ? Math.min(100, Math.max(0, Math.round(transparency))) : defaultPreferences.windowTransparency,
    showFilenameTitle: value?.showFilenameTitle === true,
    libraryDirectory: directory(value?.libraryDirectory),
    attachmentMode: value?.attachmentMode === 'fixed' || value?.attachmentMode !== 'relative' && !!directory(value?.attachmentDirectory)
      ? 'fixed' : 'relative',
    attachmentFolder: attachmentFolderName(value?.attachmentFolder) ?? defaultPreferences.attachmentFolder,
    attachmentFolders: Array.isArray(value?.attachmentFolders)
      ? [...new Set(value.attachmentFolders.map(attachmentFolderName).filter((name): name is string => !!name))] : [],
    showAttachmentDirectories: value?.showAttachmentDirectories === true,
    attachmentDirectory: directory(value?.attachmentDirectory),
    attachmentDirectories: Array.isArray(value?.attachmentDirectories) ? [...new Set(value.attachmentDirectories.flatMap(item => directory(item) ?? []))] : [],
    stickerDirectory: directory(value?.stickerDirectory),
    expandedFolders: Array.isArray(value?.expandedFolders) ? [...new Set(value.expandedFolders.flatMap(item => directory(item) ?? []).slice(0, 3000))] : [],
    hiddenLocalEntries: Array.isArray(value?.hiddenLocalEntries) ? [...new Set(value.hiddenLocalEntries.flatMap(item => directory(item) ?? []).slice(0, 3000))] : [],
    recentLimit: typeof value?.recentLimit === 'number' && Number.isFinite(value.recentLimit)
      ? Math.min(recentFilesLimit, Math.max(1, Math.round(value.recentLimit))) : defaultPreferences.recentLimit,
    markdownOutline: {
      width: width(value?.markdownOutline?.width, paneWidths.outline),
      position: value?.markdownOutline?.position === 'left' ? 'left' : 'right',
      numbering: value?.markdownOutline?.numbering === 'flat' || value?.markdownOutline?.numbering === 'hierarchical'
        ? value.markdownOutline.numbering : 'none',
      visible: value?.markdownOutline?.visible === true,
    },
    sidebarWidth: width(value?.sidebarWidth, paneWidths.sidebar),
    markdownPageWidth: value?.markdownPageWidth === 'narrow' || value?.markdownPageWidth === 'wide' ? value.markdownPageWidth : 'normal',
    gitDiffFull: value?.gitDiffFull === true,
    gitDiffDetail: value?.gitDiffDetail === 'line' || value?.gitDiffDetail === 'character' ? value.gitDiffDetail : 'word',
    outlinePageWidth: value?.outlinePageWidth === 'narrow' || value?.outlinePageWidth === 'wide' ? value.outlinePageWidth : 'normal',
    outlineRemainderVisible: value?.outlineRemainderVisible !== false,
    mapRemainderVisible: value?.mapRemainderVisible !== false,
    mapPanelWidth: width(value?.mapPanelWidth, paneWidths.map),
    mapOverview: { visible: value?.mapOverview?.visible === true, position: value?.mapOverview?.position === 'right' ? 'right' : 'left' },
    mapDefaults: {
      layout: typeof map?.layout === 'string' && /^[A-Za-z]{1,32}$/.test(map.layout) ? map.layout : undefined,
      palette: map?.palette === 'ocean' || map?.palette === 'coral' || map?.palette === 'night' || map?.palette === 'graphite' ? map.palette : undefined,
      font: typeof map?.font === 'string' && map.font.length > 0 && map.font.length <= 160 && !/[\u0000-\u001f]/.test(map.font) ? map.font : undefined,
      background: typeof map?.background === 'string' && /^(?:#[\da-f]{6}|transparent)$/i.test(map.background) ? map.background : undefined,
      lineWidth: width(map?.lineWidth, { min: 1, max: 8 }),
      lineStyle: map?.lineStyle === 'straight' || map?.lineStyle === 'direct' || map?.lineStyle === 'curve' ? map.lineStyle : undefined,
      compact: typeof map?.compact === 'boolean' ? map.compact : undefined,
      colored: typeof map?.colored === 'boolean' ? map.colored : undefined,
    },
    codeBlocks: {
      lineNumbers: value?.codeBlocks?.lineNumbers === true || value?.outlineCodeLineNumbers === true,
      wrap: value?.codeBlocks?.wrap === true,
      limitHeight: value?.codeBlocks?.limitHeight !== false,
    },
    animations: value?.animations !== false,
    documentTheme: value?.documentTheme === 'paper' || value?.documentTheme === 'mono' ? value.documentTheme : 'classic',
    autoSave: value?.autoSave !== false,
    remoteImages: value?.remoteImages === true,
    autoCheckUpdates: value?.autoCheckUpdates !== false,
    autoDownloadUpdates: value?.autoDownloadUpdates === true,
    searchEngine: value?.searchEngine && Object.hasOwn(searchEngines, value.searchEngine) ? value.searchEngine : 'google',
    shortcuts: readShortcutOverrides(value?.shortcuts, process.platform),
  }
}

const macReducesTransparency = () => process.platform === 'darwin' && nativeTheme.prefersReducedTransparency
const windowMaterial = (value = preferences) => windowMaterialFor(value, process.platform, windowsAcrylic, macReducesTransparency())
const windowColor = () => nativeTheme.shouldUseDarkColors ? '#222323' : '#fdfdfd'

function editorFor(contents?: WebContents | null) {
  if (!contents) return
  const owner = BrowserWindow.fromWebContents(contents)
  return owner && editors.get(owner.id) || undefined
}

function broadcast(channel: string, value: unknown) {
  for (const editor of editors.values()) {
    if (!editor.window.webContents.isDestroyed()) editor.window.webContents.send(channel, value)
  }
}

function applyBackground(target?: BrowserWindow) {
  nativeTheme.themeSource = preferences.theme
  const material = windowMaterial()
  for (const window of target ? [target] : [...editors.values()].map(editor => editor.window)) {
    const editor = editors.get(window.id)
    if (process.platform === 'darwin') {
      window.setVibrancy(material === 'vibrancy' ? macVibrancy : null)
      if (editor?.macShadow) editor.macShadow(preferences.windowShadow)
      else window.setHasShadow(preferences.windowShadow.enabled)
    }
    editor?.frame?.setShadow(preferences.windowShadow)
    if (windowsAcrylic) {
      const frame = editor?.frame
      if (frame) frame.setAcrylic(material === 'acrylic', !nativeTheme.shouldUseDarkColors)
      else window.setBackgroundMaterial(material === 'acrylic' ? 'acrylic' : 'none')
    }
    window.setBackgroundColor(material === 'solid' ? windowColor() : '#00000000')
    if (process.platform === 'darwin') window.webContents.send('ymd:reducedTransparency', macReducesTransparency())
  }
}

function command(name: Command, editor = editorFor(BrowserWindow.getFocusedWindow()?.webContents) ?? lastEditor) {
  if (editor && !editor.window.webContents.isDestroyed()) editor.window.webContents.send('ymd:command', name)
}

function setShortcutRecording(editor: EditorWindow, active: boolean) {
  editor.recording = active
  editor.keys.reset()
  editor.window.webContents.setIgnoreMenuShortcuts(active)
}

function flushWindowSize() {
  if (!sizeTimer || !sizeFile) return
  clearTimeout(sizeTimer)
  sizeTimer = undefined
  try {
    writeFileSync(sizeFile + '.tmp', JSON.stringify(windowSize), { flush: true })
    renameSync(sizeFile + '.tmp', sizeFile)
  } catch {}
}

async function closeEditors(except?: EditorWindow) {
  for (const editor of [...editors.values()]) {
    if (editor === except || editor.window.isDestroyed()) continue
    const closed = await new Promise<boolean>(resolve => {
      editor.resolveClose = resolve
      editor.window.show()
      editor.window.focus()
      editor.window.close()
    })
    if (!closed) return false
  }
  return true
}

function installMenu() {
  appBindings = shortcutsFor('app', preferences.shortcuts, process.platform)
  for (const editor of editors.values()) editor.keys.reset()
  const entry = (id: AppShortcut): MenuItemConstructorOptions => {
    const value = shortcutValue(preferences.shortcuts, id, process.platform)
    return { label: shortcutMenuLabel(appShortcuts[id].label, value, process.platform), accelerator: shortcutAccelerator(value), click: () => command(id) }
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' } as const] : []),
    { label: '文件', submenu: [{ label: '新建窗口', click: () => createWindow() }, entry('new-file'), entry('open-file'), entry('import-xmind'), entry('new-drawing'), entry('save'),
      { type: 'separator' }, entry('preferences'), { role: 'close' }] },
    { label: '编辑', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' },
      { role: 'paste' }, { role: 'selectAll' }, entry('find'), entry('search')] },
    { role: 'windowMenu' },
  ]))
}

function createWindow(initialFile?: Promise<DocumentFile | undefined>) {
  nativeTheme.themeSource = preferences.theme
  const material = windowMaterial()
  const workArea = screen.getPrimaryDisplay().workAreaSize
  // Electron treats a transparent Windows window covering the work area as maximized.
  const reserve = process.platform === 'win32' ? 24 : 0
  const window = new BrowserWindow({
    width: Math.max(660, Math.min(windowSize.width, workArea.width - reserve)),
    height: Math.max(510, Math.min(windowSize.height, workArea.height - reserve)),
    minWidth: 660,
    minHeight: 510,
    title: 'Ymd',
    show: false,
    // A clear background requires an alpha-capable macOS window even when launched in solid mode.
    transparent: process.platform === 'darwin' || windowsAcrylic,
    backgroundColor: material === 'solid' ? windowColor() : '#00000000',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : process.platform === 'win32' ? 'hidden' : 'default',
    autoHideMenuBar: process.platform === 'win32',
    vibrancy: material === 'vibrancy' ? macVibrancy : undefined,
    visualEffectState: process.platform === 'darwin' ? 'active' : undefined,
    webPreferences: { preload: path.join(__dirname, '../preload/index.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  const editor: EditorWindow = { window, initialFile, closing: false, recording: false, presented: false, pendingOpen: [],
    keys: new ShortcutSequence(), documents: new Set(), watchRevision: 0, draftRevisions: new Map() }
  editors.set(window.id, editor)
  lastEditor = editor
  if (process.platform === 'darwin') {
    try { editor.macShadow = installMacShadow(window) }
    catch (error) { console.warn('无法应用 macOS 窗口阴影样式。', error) }
  }
  if (process.platform === 'win32') {
    try { editor.frame = installWindowFrame(window, windowsAcrylic) }
    catch (error) { console.warn('无法应用 Windows 窗口边框。', error) }
  }
  applyBackground(window)
  window.on('focus', () => { lastEditor = editor })
  window.on('maximize', () => window.webContents.send('ymd:windowMaximized', true))
  window.on('unmaximize', () => window.webContents.send('ymd:windowMaximized', false))
  window.on('blur', () => editor.keys.reset())
  window.on('resize', () => {
    if (window.isMaximized() || window.isFullScreen() || window.isMinimized()) return
    const { width, height } = window.getNormalBounds()
    if (width < 660 || height < 510) return
    windowSize = { width, height }
    clearTimeout(sizeTimer)
    sizeTimer = setTimeout(flushWindowSize, 250)
  })
  window.webContents.on('render-process-gone', () => { void recovery.wait() })
  window.webContents.on('did-start-navigation', () => setShortcutRecording(editor, false))
  window.webContents.on('before-input-event', (event, input) => {
    if (editor.recording || input.type !== 'keyDown' || input.isComposing) return
    const chord = inputChord(input, process.platform)
    if (!chord) {
      if (input.key === 'Escape') editor.keys.reset()
      return
    }
    const matched = editor.keys.take(chord, appBindings, input.isAutoRepeat)
    if (!matched) return
    event.preventDefault()
    if (matched !== 'pending') command(matched as AppShortcut, editor)
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, url) => { if (url !== rendererUrl) event.preventDefault() })
  window.on('close', event => {
    if (editor.closing || quitAllowed || window.webContents.isCrashed() || window.webContents.isLoadingMainFrame()) return
    event.preventDefault()
    command('close', editor)
  })
  const id = window.id
  window.on('closed', () => {
    editor.search?.abort()
    documentsWatcher.remove(id)
    documentChecks.remove(id)
    editors.delete(id)
    if (lastEditor === editor) lastEditor = [...editors.values()].at(-1)
    editor.resolveClose?.(true)
    flushWindowSize()
    void recovery.wait()
  })
  const fallback = setTimeout(() => { if (!window.isDestroyed() && !editor.presented) window.show() }, 2000)
  window.once('closed', () => clearTimeout(fallback))
  void window.loadURL(rendererUrl).catch(() => { if (!window.isDestroyed()) window.show() })
  return editor
}

function handleEditor<A extends unknown[], R>(name: keyof Desktop, run: (editor: EditorWindow, ...args: A) => R) {
  ipcMain.handle('ymd:' + name, (event: IpcMainInvokeEvent, ...args: A) => {
    const editor = editorFor(event.sender)
    if (!editor || event.senderFrame !== event.sender.mainFrame || event.senderFrame.url !== rendererUrl) throw new Error('无效的窗口请求。')
    return run(editor, ...args)
  })
}

function handle<A extends unknown[], R>(name: keyof Desktop, run: (...args: A) => R) {
  handleEditor(name, (_editor, ...args: A) => run(...args))
}

if (primary) void app.whenReady().then(async () => {
  registerPitchWindow(rendererUrl, contents => editorFor(contents)?.window ?? null)
  session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) => {
    if (permission === 'media') {
      return !!editorFor(contents) && details.isMainFrame && details.mediaType === 'audio' && contents?.getURL() === rendererUrl
    }
    if (permission === 'local-fonts') return !!editorFor(contents) && details.isMainFrame && contents?.getURL() === rendererUrl
    return permission !== 'display-capture'
  })
  session.defaultSession.setPermissionRequestHandler((contents, permission, reply, details) => {
    if (permission === 'media') {
      const types = (details as MediaAccessPermissionRequest).mediaTypes
      reply(!!editorFor(contents) && details.isMainFrame && details.requestingUrl === rendererUrl &&
        types?.length === 1 && types[0] === 'audio')
      return
    }
    if (permission === 'local-fonts') return reply(!!editorFor(contents) && details.isMainFrame && details.requestingUrl === rendererUrl)
    reply(permission !== 'display-capture')
  })
  protocol.handle('ymd', request => {
    const url = new URL(request.url)
    const relative = decodeURIComponent(url.pathname.slice(1)) || 'index.html'
    const target = path.resolve(rendererRoot, relative)
    const fromRoot = path.relative(rendererRoot, target)
    if (url.hostname !== 'app' || fromRoot.startsWith('..') || path.isAbsolute(fromRoot)) {
      return new Response(null, { status: 404 })
    }
    return net.fetch(pathToFileURL(target).href)
  })
  const { data, previous, documents: defaultLibrary, stickers: defaultStickerDirectory } = storage
  sizeFile = path.join(data, 'window-size.json')
  const settings = path.join(data, 'preferences.json')
  const recentFile = path.join(data, 'recent.json')
  const historyFile = path.join(data, 'document-history.json')
  recovery = new Recovery(path.join(data, 'recovery'))
  const releases = new Releases(data, status => broadcast('ymd:updateStatus', status))
  let updateTimer: NodeJS.Timeout | undefined
  function scheduleUpdateChecks() {
    if (!preferences.autoCheckUpdates && !preferences.autoDownloadUpdates) {
      clearInterval(updateTimer)
      updateTimer = undefined
      return
    }
    if (updateTimer) return
    const check = () => { void releases.check().catch(() => {}) }
    updateTimer = setInterval(check, 60 * 60_000).unref()
    check()
  }
  const [sizeText, settingsText, storedRecent, storedHistory] = await Promise.all([
    readFile(sizeFile, 'utf8').catch(() => ''),
    readFile(settings, 'utf8').catch(() => ''),
    readFile(recentFile, 'utf8').catch(error => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      return undefined
    }),
    readFile(historyFile, 'utf8').catch(() => undefined),
    recovery.load(), releases.network.load(),
  ])
  try {
    const size = JSON.parse(sizeText)
    if (Number.isInteger(size.width) && size.width >= 660 && Number.isInteger(size.height) && size.height >= 510) windowSize = size
  } catch {}
  const localMapLocations = new LocalMapLocations(path.join(data, 'map-locations.json'))
  let oldProject: unknown
  try {
    const value = JSON.parse(settingsText)
    preferences = normalizePreferences(value)
    oldProject = value?.projectDirectory
  } catch {
    preferences = defaultPreferences
  }
  function updateAttachmentDirectories() {
    files.attachmentDirectory = preferences.attachmentMode === 'fixed' ? preferences.attachmentDirectory : undefined
    files.attachmentFolder = preferences.attachmentFolder
    files.attachmentFolders = new Set(['assets', preferences.attachmentFolder, ...(preferences.attachmentFolders ?? [])].map(name => name.toLowerCase()))
    files.showAttachmentDirectories = preferences.showAttachmentDirectories
    files.attachmentDirectories = [...new Set([...(preferences.attachmentDirectories ?? []),
      ...(preferences.attachmentDirectory ? [preferences.attachmentDirectory] : [])])]
  }
  updateAttachmentDirectories()
  let library = (preferences.libraryDirectory && await files.authorizeDirectory(preferences.libraryDirectory).catch(() => null))
    || await files.library(defaultLibrary)
  const journalRoot = await files.library(path.join(storage.root, 'journals'))
  const journals = new Journals(journalRoot.path)
  let recent: Entry[] = []
  let recentWrite: Promise<unknown> = Promise.resolve()
  let treeWrite: Promise<TreeChange[] | null> = Promise.resolve(null)
  const temporaryRoots = new Set<Entry>()
  const roots = () => [library, journalRoot, ...recent.filter(entry => entry.kind === 'directory' && entry.path !== library.path && entry.path !== journalRoot.path), ...temporaryRoots]
  let workspaceReady: Promise<void> = Promise.resolve()
  async function persistRecent(next: Entry[]) {
    await writeFile(recentFile + '.tmp', JSON.stringify(next), { flush: true })
    await rename(recentFile + '.tmp', recentFile)
  }
  async function saveRecent(next: Entry[], publish = true) {
    const entries = next.map(entryMetadata)
    await persistRecent(entries)
    recent = entries
    if (publish) {
      files.retainRoots(roots())
      broadcast('ymd:workspaceChanged', { library, recent })
    }
    return recent
  }
  const writeRecent = (change: (items: Entry[]) => Entry[], publish = true) => {
    const task = recentWrite.catch(() => {}).then(async () => {
      await workspaceReady
      const changed = change(recent)
      return changed === recent ? recent : saveRecent(changed.slice(0, recentFilesLimit), publish)
    })
    recentWrite = task
    return task
  }
  const remember = (entry: Entry) => writeRecent(items => {
    const opened = { ...entry, lastOpened: Date.now() }
    return items.some(item => item.path === entry.path)
      ? items.map(item => item.path === entry.path ? opened : item)
      : [opened, ...items]
  })
  let documentHistory: Entry[] = []
  async function restoreWorkspace() {
    const oldLibrary = path.join(previous, 'Documents')
    const workspaceMarker = path.join(data, '.workspace-layout-v2')
    const legacyRoot = await realpath(storage.root)
    const reserved = ['documents', 'stickers', 'config', 'journals']
    files.hiddenStorageDirectories = new Set(reserved.map(name => path.join(legacyRoot, name)))
    if (storedRecent === undefined) {
      const oldEntries = await readdir(oldLibrary).catch(() => [])
      const paths = [
        ...(oldEntries.some(name => !name.startsWith('.')) ? [oldLibrary] : []),
        ...(typeof oldProject === 'string' && path.isAbsolute(oldProject) ? [oldProject] : []),
      ]
      for (const location of paths) {
        const entry = await files.authorizeDirectory(location).catch(() => null)
        if (entry && entry.path !== library.path && !recent.some(item => item.path === entry.path)) recent.push(entry)
      }
      await saveRecent(recent, false)
    } else {
      let parsed: unknown
      try { parsed = JSON.parse(storedRecent) } catch {}
      if (Array.isArray(parsed)) {
        // Older copies and moves sometimes stored the entire document. Clean
        // only metadata here, preserving the order and any offline paths.
        if (parsed.some(item => typeof item?.text === 'string') && parsed.every(item => typeof item?.path === 'string')) {
          await persistRecent(parsed.map(entryMetadata)).catch(error => console.warn('无法清理旧版最近文件记录。', error))
        }
        const savedEntries = parsed.slice(0, recentFilesLimit)
        const seen = new Set<string>()
        // Bound simultaneous lookups so many local or network paths do not starve other work.
        for (let index = 0; index < savedEntries.length; index += 32) {
          const opened = await Promise.all(savedEntries.slice(index, index + 32).map(async saved => {
            if (typeof saved?.path !== 'string' || !path.isAbsolute(saved.path)) return null
            const entry = await (saved.kind === 'directory' ? files.authorizeDirectory(saved.path) : files.authorizeFileEntry(saved.path)).catch(() => null)
            return entry && { ...entry, name: entry.path === legacyRoot && entry.kind === 'directory' ? '旧版文档' : entry.name, lastOpened: Number.isFinite(saved.lastOpened) ? saved.lastOpened as number : undefined }
          }))
          for (const entry of opened) {
            if (!entry || seen.has(entry.path)) continue
            recent.push(entry)
            seen.add(entry.path)
          }
        }
      }
      recent.sort((left, right) => (right.lastOpened ?? 0) - (left.lastOpened ?? 0))
      files.retainRoots(roots())
    }

    if (!await lstat(workspaceMarker).catch(() => null)) {
      const hasLegacyWorkspace = (await readdir(legacyRoot, { withFileTypes: true })).some(item =>
        !item.name.startsWith('.') && !reserved.includes(item.name.toLowerCase()) && !item.isSymbolicLink() &&
        (item.isDirectory() || fileKind(item.name)))
      if (hasLegacyWorkspace && library.path !== legacyRoot && !recent.some(entry => entry.path === legacyRoot)) {
        const entry = await files.authorizeDirectory(legacyRoot)
        await saveRecent([...recent.slice(0, recentFilesLimit - 1), { ...entry, name: '旧版文档' }], false)
      }
      await writeFile(workspaceMarker, '')
    }

    documentHistory = recent.filter(entry => entry.kind !== 'directory').slice(0, documentHistoryLimit)
    if (storedHistory !== undefined) {
      let parsed: unknown
      try { parsed = JSON.parse(storedHistory) } catch {}
      if (Array.isArray(parsed)) {
        const entries = await Promise.all(parsed.slice(0, documentHistoryLimit).map(file =>
          typeof file === 'string' && path.isAbsolute(file) ? files.authorizeFileEntry(file).catch(() => null) : null))
        const available = entries.filter(entry => entry !== null)
        documentHistory = [...new Map(available.map(entry => [entry.path, entry])).values()]
      }
    }
  }
  let historyWrite = Promise.resolve()
  function updateDocumentHistory(change: (entries: Entry[]) => Entry[] | Promise<Entry[]>) {
    const task = historyWrite.catch(() => {}).then(async () => {
      await workspaceReady
      const changed = await change(documentHistory)
      if (changed === documentHistory) return
      const next = [...new Map(changed.map(entry => [entry.path, entry])).values()].slice(0, documentHistoryLimit)
      if (next.length === documentHistory.length && next.every((entry, index) => entry === documentHistory[index])) return
      await writeFile(historyFile + '.tmp', JSON.stringify(next.map(entry => entry.path)), { flush: true })
      await rename(historyFile + '.tmp', historyFile)
      documentHistory = next
      broadcast('ymd:documentHistory', next)
    })
    historyWrite = task
    return task
  }

  function relocatedPath(file: string, changes: TreeChange[]) {
    const change = changes.find(change => !change.error && (change.source.path === file ||
      change.source.kind === 'directory' && containsPath(change.source.path, file)))
    if (!change) return file
    if (change.target) return path.join(change.target.path, path.relative(change.source.path, file))
  }

  function relocateRecentEntries(entries: Entry[], changes: TreeChange[]) {
    return entries.flatMap(entry => {
      const next = relocatedPath(entry.path, changes)
      return next === entry.path ? [entry] : next ? [{ ...entry, path: next, name: path.basename(next) }] : []
    })
  }

  function storePreferences(update: (current: Preferences) => Preferences) {
    const task = preferenceWrite.catch(() => {}).then(async () => {
      const next = update(preferences)
      await writeFile(settings + '.tmp', JSON.stringify(next), { flush: true })
      await rename(settings + '.tmp', settings)
      preferences = next
      return next
    })
    preferenceWrite = task
    return task
  }

  async function updateLibrary(directory?: string) {
    const selected = directory ? await files.authorizeDirectory(directory) : await files.library(defaultLibrary)
    await storePreferences(current => ({ ...current, libraryDirectory: directory ? selected.path : undefined }))
    for (const editor of editors.values()) editor.search?.abort()
    library = selected
    files.retainRoots(roots())
    broadcast('ymd:workspaceChanged', { library, recent })
    broadcast('ymd:preferences', preferences)
    return library
  }

  let today = ''
  let journalWork: Promise<unknown> = Promise.resolve()
  function runJournal<T>(operation: () => Promise<T>) {
    const task = journalWork.catch(() => {}).then(operation)
    journalWork = task
    return task
  }
  const journalSnapshot = async () => ({ root: journalRoot, today, days: await journals.list() })
  const isProtectedJournal = (file: string) => recovery.hasDraft(file) ||
    [...editors.values()].some(editor => editor.documents.has(file) || editor.draftRevisions.has(file))
  async function cleanJournals(cutoff: string, earliest?: string) {
    const result = await journals.clean(cutoff, isProtectedJournal, file => shell.trashItem(file), earliest)
    if (result.removed.length) {
      const removed = new Set(result.removed)
      const updates = await Promise.allSettled([updateDocumentHistory(entries => entries.filter(entry => !removed.has(entry.path))),
        writeRecent(items => items.filter(item => !removed.has(item.path)))])
      for (const update of updates) if (update.status === 'rejected') console.warn('无法更新已清理日志的最近记录。', update.reason)
    }
    return result
  }
  function rollJournalDay(force = false) {
    return runJournal(async () => {
      const now = new Date()
      const date = journalDate(now)
      if (!force && date === today) return
      await journals.ensureToday(date)
      if (preferences.journalCleanup) {
        now.setDate(now.getDate() - preferences.journalCleanupDays)
        await cleanJournals(date, journalDate(now))
      }
      today = date
      broadcast('ymd:journalsChanged', await journalSnapshot())
    })
  }
  const pollJournal = () => { void rollJournalDay().catch(error => console.warn('无法更新每日日志。', error)) }
  const dailyJournal = setInterval(pollJournal, 30_000)
  dailyJournal.unref()
  app.on('browser-window-focus', pollJournal)

  handle('listJournals', async () => {
    await rollJournalDay()
    return runJournal(journalSnapshot)
  })
  handleEditor('openJournal', async (editor, date: string) => {
    await rollJournalDay()
    return runJournal(async () => {
      if (date === today) await journals.ensureToday(date)
      const file = await files.read(journals.file(date), true)
      editor.documents.add(file.path)
      return file
    })
  })
  handleEditor('deleteJournal', (editor, date: string, version?: string) => runJournal(async () => {
    const file = journals.file(date)
    if ([...editors.values()].some(other => other !== editor && other.documents.has(file))) {
      throw new Error('此小记正在另一个窗口打开。')
    }
    await files.trashDocument(file, version, path => shell.trashItem(path))
    await updateDocumentHistory(entries => entries.filter(entry => entry.path !== file)).catch(error => { console.warn(error) })
    await writeRecent(items => items.some(entry => entry.path === file) ? items.filter(entry => entry.path !== file) : items)
      .catch(error => { console.warn(error) })
    const result = await journalSnapshot()
    broadcast('ymd:journalsChanged', result)
    return result
  }))
  handle('previewJournal', (date: string) => journals.preview(date))
  handle('cleanJournals', async () => {
    await rollJournalDay()
    return runJournal(async () => {
      const result = await cleanJournals(today)
      broadcast('ymd:journalsChanged', await journalSnapshot())
      return result
    })
  })

  handleEditor('initialize', async editor => {
    const initial = editor.initialFile
    editor.initialFile = undefined
    const initialFile = await initial
    if (initialFile && !editor.window.isDestroyed()) editor.documents.add(initialFile.path)
    return { library, journalRoot, recent, preferences, platform: process.platform, windowsAcrylic, initialFile,
      recoveries: recovery.list(), documentHistory, defaultStickerDirectory, macReducesTransparency: macReducesTransparency(), version: app.getVersion(),
      updateProxy: releases.network.publicProxy(), release: releases.status }
  })
  handleEditor('workspacePainted', editor => {
    if (editor.presented) return
    editor.presented = true
    if (!editor.window.isVisible()) editor.window.show()
    if (editor.pendingOpen.length) editor.window.webContents.send('ymd:externalOpen', editor.pendingOpen.splice(0))
  })
  handle('openMarkdownDefaults', async () => {
    if (process.platform !== 'win32') return
    const systemSettings = 'ms-settings:defaultapps'
    const target = Number(process.getSystemVersion().split('.')[2]) >= 22000
      ? systemSettings + '?registeredAppUser=Ymd' : systemSettings
    try { await shell.openExternal(target) }
    catch (error) { if (target === systemSettings) throw error; await shell.openExternal(systemSettings) }
  })
  handleEditor('windowAction', ({ window }, action: Parameters<Desktop['windowAction']>[0]) => {
    if (process.platform !== 'win32') return
    if (action === 'minimize') window.minimize()
    else if (action === 'close') window.close()
    else if (action === 'maximize') {
      if (window.isMaximized()) window.unmaximize()
      else window.maximize()
    }
  })
  handle('newWindow', async (file?: string) => {
    if (quitPending) return
    const initial = file === undefined ? undefined : await files.read(file, true)
    createWindow(Promise.resolve(initial))
  })
  handleEditor('watchDocuments', async (editor, paths: string[]) => {
    if (!Array.isArray(paths) || paths.length > 1000 || paths.some(file => typeof file !== 'string' || !path.isAbsolute(file))) return
    const revision = ++editor.watchRevision
    const filesToWatch = await Promise.all(paths.map(async file => editor.documents.has(file)
      ? file : files.authorizedFile(file).catch(() => undefined)))
    if (revision !== editor.watchRevision || editor.window.isDestroyed()) return
    editor.documents = new Set(filesToWatch.filter(file => file !== undefined))
    documentsWatcher.set(editor.window.id, editor.documents)
  })
  handleEditor('readDocumentState', async (editor, file: string, knownVersion?: string) => {
    try {
      return typeof knownVersion === 'string'
        ? await documentChecks.check(editor.window.id, file, knownVersion)
        : await files.read(file, true)
    } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error }
  })
  handleEditor('recordDraft', async (editor, file: string, draft: Parameters<Desktop['recordDraft']>[1]) => {
    if (typeof file !== 'string' || !fileKind(file) || draft !== null &&
        (typeof draft?.text !== 'string' || typeof draft?.version !== 'string')) return
    const revision = Symbol()
    editor.draftRevisions.set(file, revision)
    const canonical = editor.documents.has(file) ? file : await files.authorizedFile(file).catch(() => undefined)
    if (editor.draftRevisions.get(file) !== revision) return
    editor.draftRevisions.delete(file)
    if (canonical && !editor.window.isDestroyed()) recovery.schedule(editor.window.id, canonical, draft)
  })
  handleEditor('restoreDraft', async (editor, id: string) => {
    const saved = recovery.get(id)
    if (!saved) return null
    let file: DocumentFile
    let missing = false
    try { file = await files.authorizeFile(saved.path) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      file = await files.authorizeMissing(saved.path)
      missing = true
    }
    editor.documents.add(file.path)
    const draft = { text: saved.text, version: saved.version }
    if (missing || file.text !== draft.text) {
      await recovery.preserve(editor.window.id, file.path, draft)
    }
    return { file, draft, missing }
  })
  handle('discardDraft', async (id: string) => {
    await recovery.discard(id)
    broadcast('ymd:recoveryList', recovery.list())
  })
  handle('checkForUpdates', () => releases.check())
  handle('downloadUpdate', () => releases.download())
  handle('setUpdateProxy', (proxy: Parameters<Desktop['setUpdateProxy']>[0]) => releases.network.save(proxy))
  handleEditor('installUpdate', async editor => {
    if (quitPending) return
    quitPending = true
    try {
      if (!await closeEditors(editor)) throw new Error('已取消在关闭窗口后安装更新。')
      await preferenceWrite
      await historyWrite.catch(() => {})
      await recovery.wait()
      await releases.install()
      for (const file of editor.documents) recovery.schedule(editor.window.id, file, null)
      await recovery.wait()
      quitAllowed = true
      app.quit()
    } finally { quitPending = false }
  })
  handle('openLibraryDirectory', async () => {
    const message = await shell.openPath(library.path)
    if (message) throw new Error(message)
  })
  handle('list', (directory: string) => files.list(directory))
  handleEditor('chooseLibraryDirectory', async ({ window }) => {
    const result = await dialog.showOpenDialog(window!, { defaultPath: library.path, properties: ['openDirectory'] })
    return result.canceled ? null : updateLibrary(result.filePaths[0])
  })
  handle('resetLibraryDirectory', () => updateLibrary())
  function resourceDirectory(kind: StorageDirectory) {
    if (kind === 'stickers') return preferences.stickerDirectory ?? defaultStickerDirectory
    if (kind === 'attachments') return preferences.attachmentDirectory
    throw new Error('未知的存储目录。')
  }
  async function checkedStorageDirectory(kind: StorageDirectory) {
    const directory = resourceDirectory(kind)
    if (!directory) throw new Error('未选择固定附件目录。')
    const isDefault = kind === 'stickers' && !preferences.stickerDirectory
    if (isDefault) await mkdir(directory, { recursive: true })
    if (!(await lstat(directory)).isDirectory() || !isDefault && await realpath(directory) !== directory) throw new Error('存储目录已移动或无效。')
    return directory
  }
  const listStickers = async () => {
    const directory = await checkedStorageDirectory('stickers')
    return (await readdir(directory, { withFileTypes: true }))
      .filter(entry => entry.isFile() && !entry.name.startsWith('.') && markdownImageExtension(entry.name))
      .map(entry => entry.name).sort(compareFileNames)
  }
  handleEditor('changeStorageDirectory', async ({ window }, kind: StorageDirectory, reset?: boolean) => {
    const currentDirectory = resourceDirectory(kind)
    let selected: string | undefined
    if (!reset) {
      const result = await dialog.showOpenDialog(window, { defaultPath: currentDirectory, properties: ['openDirectory'] })
      if (result.canceled) return
      selected = await realpath(result.filePaths[0])
      if (!(await stat(selected)).isDirectory()) throw new Error('请选择文件夹。')
    }
    await storePreferences(current => kind === 'stickers' ? { ...current, stickerDirectory: selected }
      : { ...current, attachmentMode: selected ? 'fixed' : 'relative', attachmentDirectory: selected, attachmentDirectories: [...new Set([
        ...(current.attachmentDirectories ?? []), ...(current.attachmentDirectory ? [current.attachmentDirectory] : []),
      ])] })
    updateAttachmentDirectories()
    broadcast('ymd:preferences', preferences)
    broadcast('ymd:workspaceChanged', { library, recent })
  })
  handle('openStorageDirectory', async (kind: StorageDirectory) => {
    const message = await shell.openPath(await checkedStorageDirectory(kind))
    if (message) throw new Error(message)
  })
  handle('listMapStickers', listStickers)
  handle('readMapSticker', async (name: string) => {
    if (typeof name !== 'string' || path.basename(name) !== name || name.startsWith('.') || !markdownImageExtension(name)) return null
    const file = path.join(await checkedStorageDirectory('stickers'), name)
    if (!(await lstat(file).catch(() => null))?.isFile()) return null
    return files.imageData(file)
  })
  handleEditor('importMapStickers', async ({ window }) => {
    const directory = await checkedStorageDirectory('stickers')
    const result = await dialog.showOpenDialog(window, { properties: ['openFile', 'multiSelections'],
      filters: [{ name: '图片', extensions: Object.keys(markdownImageExtensions) }] })
    if (!result.canceled) await files.importStickers(directory, result.filePaths)
    return listStickers()
  })
  handleEditor('chooseLocalDirectory', async ({ window }) => {
    const result = await dialog.showOpenDialog(window!, { properties: ['openDirectory'] })
    if (result.canceled) return null
    const entry = await files.authorizeDirectory(result.filePaths[0])
    const isLibrary = entry.path === library.path
    await storePreferences(current => ({
      ...current,
      ...(isLibrary ? { libraryCollapsed: false } : {
        localCollapsed: false,
        expandedFolders: [...current.expandedFolders.filter(folder => folder !== entry.path), entry.path].slice(-3000),
      }),
      hiddenLocalEntries: current.hiddenLocalEntries.filter(file => !containsPath(entry.path, file)),
    }))
    broadcast('ymd:preferences', preferences)
    return writeRecent(items => [{ ...entry, lastOpened: Date.now() }, ...items.filter(item => item.path !== entry.path)])
  })
  handle('listRecent', () => recent)
  handle('touchRecent', (file: string) => writeRecent(items => {
    const matches = items.filter(entry => entry.path === file)
    if (!matches.length) return items
    const now = Date.now()
    return items.map(entry => matches.includes(entry) ? { ...entry, lastOpened: now } : entry)
  }, false))
  handle('removeRecentEntries', async (paths: string[]) => {
    if (!Array.isArray(paths) || paths.length > 1000 ||
        paths.some(file => typeof file !== 'string' || !path.isAbsolute(file))) throw new Error('无效的本机文件选择。')
    const selected = new Set(paths)
    const hidden = paths.filter(file => !recent.some(entry => entry.path === file) &&
      recent.some(entry => entry.kind === 'directory' && containsPath(entry.path, file) && !selected.has(entry.path)))
    if (hidden.length) {
      await storePreferences(current => ({
        ...current, hiddenLocalEntries: [...new Set([...current.hiddenLocalEntries, ...hidden])].slice(-3000),
      }))
      broadcast('ymd:preferences', preferences)
    }
    return writeRecent(items => items.some(item => selected.has(item.path)) ? items.filter(item => !selected.has(item.path)) : items)
  })
  handle('reorderRecent', (file: string, target: string, after: boolean) => writeRecent(items => {
    const entry = items.find(item => item.path === file)
    if (!entry || file === target) return items
    const next = items.filter(item => item !== entry)
    const index = next.findIndex(item => item.path === target)
    if (index === -1) return items
    next.splice(index + Number(after === true), 0, entry)
    return next
  }))
  handle('setFolderExpanded', async (folder: string, expanded: boolean) => {
    const authorized = expanded ? await files.authorizedDirectory(folder) : folder
    await storePreferences(current => ({ ...current, expandedFolders: expanded
      ? [...new Set([...current.expandedFolders, authorized])].slice(-3000)
      : current.expandedFolders.filter(item => item !== authorized) }))
    broadcast('ymd:preferences', preferences)
  })
  handle('collapseAllFolders', async () => {
    await storePreferences(current => ({ ...current, expandedFolders: [] }))
    broadcast('ymd:preferences', preferences)
  })
  handle('recordDocumentOpen', (file: string) => updateDocumentHistory(async entries => {
    if (entries[0]?.path === file) return entries
    const canonical = await files.authorizedFile(file)
    const kind = fileKind(canonical)
    if (!kind) return entries
    return [{ path: canonical, name: path.basename(canonical), kind }, ...entries.filter(entry => entry.path !== canonical)]
  }))
  handle('openHistoryDocument', async (file: string) => {
    await workspaceReady
    if (!documentHistory.some(entry => entry.path === file)) return null
    try { return await files.read(file, true) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      await updateDocumentHistory(entries => entries.filter(entry => entry.path !== file))
      return null
    }
  })
  handleEditor('cancelSearch', editor => { editor.search?.abort() })
  handleEditor('search', async (editor, input: string) => {
    editor.search?.abort()
    const query = typeof input === 'string' ? input.trim().slice(0, 256) : ''
    if (!query || /[\r\n\0]/.test(query)) return []
    const controller = new AbortController()
    editor.search = controller
    const executable = process.platform === 'win32' ? 'rg.exe' : 'rg'
    const binary = app.isPackaged ? path.join(process.resourcesPath, 'ripgrep', executable)
      : path.join(app.getAppPath(), 'node_modules/@vscode/ripgrep-universal/bin', `${process.platform}-${process.arch}`, executable)
    try {
      const locations = [library, ...recent.filter(entry => entry.path !== library.path &&
        (entry.kind === 'directory' || !containsPath(library.path, entry.path))).slice(0, preferences.recentLimit)]
      const authorized: Entry[] = []
      for (let index = 0; index < locations.length; index += 32) {
        if (controller.signal.aborted) return []
        const batch = await Promise.all(locations.slice(index, index + 32).map(async entry => {
          const file = await (entry.kind === 'directory' ? files.authorizedDirectory(entry.path) : files.authorizedFile(entry.path)).catch(() => '')
          return file === entry.path ? entry : undefined
        }))
        for (const entry of batch) if (entry) authorized.push(entry)
      }
      const opened = new Map(recent.map(entry => [entry.path, entry.lastOpened]))
      const hits = await searchRoots(binary, authorized, query, controller.signal)
      return hits.map(hit => ({ ...hit, opened: opened.get(hit.path) }))
    } finally {
      if (editor.search === controller) editor.search = undefined
    }
  })
  async function rememberLocalDocument(document: DocumentFile) {
    await workspaceReady
    const relative = path.relative(library.path, document.path)
    if (path.isAbsolute(relative) || relative.split(path.sep)[0] === '..') {
      let enclosing: Entry | undefined
      await writeRecent(items => {
        enclosing = items.filter(entry => entry.kind === 'directory' && containsPath(entry.path, document.path))
          .sort((left, right) => (right.lastOpened ?? 0) - (left.lastOpened ?? 0))[0]
        const opened = enclosing ?? { path: document.path, name: document.name, kind: document.kind }
        return [{ ...opened, lastOpened: Date.now() }, ...items.filter(entry => entry.path !== opened.path && entry.path !== document.path)]
      })
      const expand: string[] = []
      if (enclosing) {
        let folder = path.dirname(document.path)
        while (containsPath(enclosing.path, folder)) {
          expand.push(folder)
          if (path.relative(enclosing.path, folder) === '') break
          folder = path.dirname(folder)
        }
      }
      if (expand.length || preferences.localCollapsed || preferences.hiddenLocalEntries.includes(document.path)) {
        const revealed = new Set([...expand, document.path])
        await storePreferences(current => ({
          ...current, localCollapsed: false,
          expandedFolders: [...new Set([...current.expandedFolders, ...expand])].slice(-3000),
          hiddenLocalEntries: current.hiddenLocalEntries.filter(file => !revealed.has(file)),
        }))
        broadcast('ymd:preferences', preferences)
      }
    }
  }

  async function openLocalDocument(file: string, editor?: EditorWindow, waitForSidebar = false) {
    const document = await files.authorizeFile(file)
    editor?.documents.add(document.path)
    const rememberOpen = rememberLocalDocument(document)
    if (waitForSidebar) await rememberOpen
    else void rememberOpen.catch(error => console.warn('无法更新本机文件列表。', error))
    return document
  }

  handleEditor('chooseFile', async (editor, kind?: FileKind) => {
    const { window } = editor
    const filters = kind === 'markdown' ? [{ name: 'Markdown', extensions: ['md'] }]
      : kind === 'drawing' ? [{ name: 'Excalidraw', extensions: ['excalidraw'] }]
      : [{ name: 'Markdown 与 Excalidraw', extensions: ['md', 'excalidraw'] }]
    const result = await dialog.showOpenDialog(window!, {
      properties: ['openFile'],
      filters,
    })
    if (result.canceled) return null
    const file = result.filePaths[0]
    if (kind && fileKind(file) !== kind) throw new Error('所选文件类型与请求不符。')
    return openLocalDocument(file, editor, true)
  })
  handleEditor('openDroppedFiles', async (editor, paths: string[]) => {
    if (!Array.isArray(paths) || paths.length > 100 ||
        paths.some(file => typeof file !== 'string' || !path.isAbsolute(file) || !fileKind(file))) throw new Error('无效的拖放文件。')
    const opened: DocumentFile[] = []
    for (const file of new Set(paths)) opened.push(await openLocalDocument(file, editor))
    return opened
  })
  handleEditor('read', (editor, file: string) => {
    if (typeof file !== 'string' || !journals.date(file)) return files.read(file, true)
    return runJournal(async () => {
      const result = await files.read(file, true)
      editor.documents.add(result.path)
      return result
    })
  })
  async function gitDocument(file: string) {
    const canonical = await files.authorizedFile(file)
    if (fileKind(canonical) !== 'markdown') throw new Error('Git 比较仅适用于 Markdown 文件。')
    return canonical
  }
  handle('gitBranch', async (file: string) => readGitBranch(await gitDocument(file)))
  handle('gitHistory', async (file: string) => readGitHistory(await gitDocument(file)))
  handle('gitVersion', async (file: string, commit: string) => readGitVersion(await gitDocument(file), commit))
  handle('create', (directory: string, kind: FileKind) => files.create(directory, kind))
  handle('createFolder', (directory: string) => files.createFolder(directory))
  async function mutateTree(window: BrowserWindow, mutation: TreeMutation): Promise<TreeChange[] | null> {
    if (!mutation || !['copy', 'import', 'move', 'trash', 'rename'].includes(mutation.operation) ||
      !Array.isArray(mutation.entries) || !mutation.entries.length || mutation.entries.length > 1000 ||
      mutation.entries.some(entry => !entry || typeof entry.path !== 'string' || !path.isAbsolute(entry.path) ||
        !['directory', 'markdown', 'drawing'].includes(entry.kind)) ||
      mutation.operation === 'rename' && (mutation.entries.length !== 1 || typeof mutation.name !== 'string')) {
      throw new Error('无效的文件操作。')
    }
    const { operation } = mutation
    const copying = operation === 'copy' || operation === 'import'
    const unique = [...new Map(mutation.entries.map(entry => [entry.path, entry])).values()]
    const entries = unique.filter(entry => !unique.some(parent => parent.kind === 'directory' && parent !== entry && containsPath(parent.path, entry.path)))
    let destination: Entry | undefined
    if (operation === 'move') {
      if (mutation.destination !== undefined) {
        const path = await files.authorizedDirectory(mutation.destination)
        destination = await files.authorizeDirectory(path)
      } else {
        const dialogResult = await dialog.showOpenDialog(window!, { defaultPath: library.path, properties: ['openDirectory'] })
        if (dialogResult.canceled) return null
        destination = await files.authorizeDirectory(dialogResult.filePaths[0])
      }
      temporaryRoots.add(destination)
    }
    const changes: TreeChange[] = []
    try {
      for (const source of entries) {
        try {
          const folder = source.kind === 'directory'
          const canonical = await (folder ? files.authorizedDirectory(source.path) : files.authorizedFile(source.path))
          if (canonical === library.path || folder && containsPath(canonical, library.path)) throw new Error('请先在设置中更改文档库位置。')
          let target: Entry | undefined
          if (folder) {
            if (copying) target = await files.copyDirectory(canonical, operation === 'import' ? library.path : undefined)
            else if (operation === 'trash') await shell.trashItem(canonical)
            else target = await files.moveDirectory(canonical, destination?.path ?? '', operation === 'rename' ? mutation.name : undefined)
          } else if (copying) {
            const parent = operation === 'import' ? library.path : undefined
            const text = typeof source.text === 'string' ? source.text : (await files.read(canonical)).text
            target = await files.duplicate(canonical, parent, text, operation === 'import')
          } else if (operation === 'trash') {
            await files.trashDocument(canonical, source.version, file => shell.trashItem(file))
          } else {
            const version = source.version ?? (await files.read(canonical)).version
            target = operation === 'rename' ? await files.renameDocument(canonical, mutation.name!, version)
              : await files.move(canonical, destination!.path, version)
          }
          // A document operation may return a complete DocumentFile. Expose only
          // entry metadata to the tree, recent.json and the other windows.
          changes.push({ source: { path: canonical, name: path.basename(canonical), kind: source.kind },
            target: target && entryMetadata(target) })
        } catch (error) {
          changes.push({ source: entryMetadata(source), error: error instanceof Error ? error.message : String(error) })
        }
      }
      if (operation === 'copy') {
        await writeRecent(items => {
          const copies = changes.flatMap(({ target }) => target && !containsPath(library.path, target.path) &&
            !items.some(entry => entry.kind === 'directory' && containsPath(entry.path, target.path))
            ? [{ ...target, lastOpened: Date.now() }] : [])
          return copies.length ? [...copies, ...items] : items
        }).catch(error => { console.warn('无法保存副本的最近打开记录。', error) })
      }
      if (!copying) {
        await writeRecent(items => {
          const absorbed = new Set(operation === 'move' ? changes.flatMap(change => change.target && items.some(entry =>
            entry.kind === 'directory' && entry.path !== change.source.path && containsPath(entry.path, change.target!.path))
            ? [change.source.path] : []) : [])
          const updated = relocateRecentEntries(items.filter(item => !absorbed.has(item.path)), changes)
          for (const change of changes) {
            const target = change.target
            if (target && !containsPath(library.path, target.path) &&
                !updated.some(entry => entry.path === target.path || entry.kind === 'directory' && containsPath(entry.path, target.path))) updated.unshift(target)
          }
          return [...new Map(updated.map(entry => [entry.path, entry])).values()]
        }).catch(error => { console.warn('无法保存最近打开记录。', error) })
        await updateDocumentHistory(entries => relocateRecentEntries(entries, changes)).catch(error => { console.warn('无法保存文档历史。', error) })
        const completed = changes.filter(change => !change.error)
        if (completed.length && (destination || completed.some(change => change.source.kind === 'directory') ||
            preferences.hiddenLocalEntries.some(file => completed.some(change => change.source.path === file)))) {
          await storePreferences(current => ({
            ...current,
            expandedFolders: [...new Set([...current.expandedFolders.flatMap(file => relocatedPath(file, completed) ?? []),
              ...(destination ? [destination.path] : [])])].slice(-3000),
            hiddenLocalEntries: [...new Set(current.hiddenLocalEntries.flatMap(file => relocatedPath(file, completed) ?? []))],
          })).then(() => broadcast('ymd:preferences', preferences), error => { console.warn('无法保存文件树状态。', error) })
        }
      }
      return changes
    } finally {
      if (destination) temporaryRoots.delete(destination)
      files.retainRoots(roots())
    }
  }
  handleEditor('mutateTree', ({ window }, mutation: TreeMutation) => {
    treeWrite = treeWrite.catch(() => null).then(() => mutateTree(window, mutation))
    return treeWrite
  })
  handle('save', (file: string, text: string, version: string | null) => {
    if (typeof text !== 'string' || version !== null && typeof version !== 'string') throw new Error('文件内容无效。')
    return files.save(file, text, version).then(result => { if (!('conflict' in result)) documentsWatcher.changed(file); return result })
  })
  handle('duplicate', async (file: string, directory: string, text: string) => {
    if (typeof directory !== 'string' || typeof text !== 'string') throw new Error('文件内容无效。')
    return files.duplicate(file, directory, text)
  })
  const moveRecent = async (oldPath: string, document: DocumentFile) => {
    if (document.path !== oldPath) {
      const record = { path: document.path, name: document.name, kind: document.kind }
      await writeRecent(items => {
        const next = items.filter(entry => entry.path !== oldPath && entry.path !== document.path)
        return containsPath(library.path, document.path) ? next : [record, ...next]
      }).catch(error => { console.warn('无法保存最近打开记录。', error) })
      await updateDocumentHistory(entries => entries.map(entry => entry.path === oldPath ? record : entry))
        .catch(error => { console.warn('无法保存文档历史。', error) })
    }
    return document
  }
  handle('rename', async (file: string, name: string, version: string) => moveRecent(file, await files.renameDocument(file, name, version)))
  handleEditor('move', async ({ window }, file: string, version: string) => {
    const canonical = await files.authorizedFile(file)
    const result = await dialog.showOpenDialog(window!, { defaultPath: path.dirname(canonical), properties: ['openDirectory'] })
    if (result.canceled) return null
    const selected = await files.authorizeDirectory(result.filePaths[0])
    temporaryRoots.add(selected)
    try {
      return await moveRecent(canonical, await files.move(canonical, selected.path, version))
    } finally {
      temporaryRoots.delete(selected)
      files.retainRoots(roots())
    }
  })
  handle('trash', async (file: string, version: string) => {
    if (typeof version !== 'string') throw new Error('文件版本无效。')
    const canonical = await files.trashDocument(file, version, target => shell.trashItem(target))
    if (recent.some(entry => entry.path === canonical)) await writeRecent(items => items.filter(entry => entry.path !== canonical))
      .catch(error => { console.warn('无法保存最近打开记录。', error) })
    await updateDocumentHistory(entries => entries.filter(entry => entry.path !== canonical))
      .catch(error => { console.warn('无法保存文档历史。', error) })
  })
  handle('openExternal', async (input: string) => {
    if (typeof input !== 'string' || input.length > 4096) throw new Error('链接无效。')
    const url = new URL(input)
    if (!['https:', 'http:', 'mailto:'].includes(url.protocol)) throw new Error('链接类型不受支持。')
    await shell.openExternal(url.href)
  })
  handleEditor('chooseLocalMapLocation', ({ window }, kind: Parameters<LocalMapLocations['choose']>[1], previous?: string) =>
    localMapLocations.choose(window!, kind, previous))
  handleEditor('openLocalMapLocation', ({ window }, url: string) => localMapLocations.open(window!, url))
  handleEditor('chooseMarkdownImages', async ({ window }, file: string) => {
    const canonical = await files.authorizedFile(file)
    const result = await dialog.showOpenDialog(window!, {
      defaultPath: path.dirname(canonical), properties: ['openFile', 'multiSelections'],
      filters: [{ name: '图片', extensions: Object.keys(markdownImageExtensions) }],
    })
    if (result.canceled) return []
    const images = await files.importImageFiles(canonical, result.filePaths)
    if (images.length && files.showAttachmentDirectories) broadcast('ymd:workspaceChanged', { library, recent })
    return images
  })
  handle('importMarkdownImages', async (file: string, images: MarkdownImageUpload[]) => {
    const attachments = await files.importImageBytes(file, images)
    if (attachments.length && files.showAttachmentDirectories) broadcast('ymd:workspaceChanged', { library, recent })
    return attachments
  })
  handleEditor('pasteMarkdownClipboard', ({ window }) => window.webContents.paste())
  handle('readMarkdownImage', (file: string, source: string) => {
    if (typeof source !== 'string') throw new Error('图片路径无效。')
    return files.readImage(file, source)
  })
  handle('readPreviewImage', async (source: string) => {
    if (typeof source !== 'string' || source.length > 8192) throw new Error('图片地址无效。')
    let url = new URL(source)
    const signal = AbortSignal.timeout(20_000)
    for (let redirects = 0; redirects <= 4; redirects++) {
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('图片地址无效。')
      const response = await net.fetch(url.href, { credentials: 'omit', redirect: 'manual', signal })
      if (response.status >= 300 && response.status < 400) {
        const next = response.headers.get('location')
        await response.body?.cancel()
        if (!next) break
        url = new URL(next, url)
        continue
      }
      const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
      if (!response.ok || !response.body || !type || !Object.values(markdownImageExtensions).some(value => value === type)) {
        await response.body?.cancel()
        throw new Error('网络图片无法下载或格式不受支持。')
      }
      const chunks: Buffer[] = []
      let length = 0
      const reader = response.body.getReader()
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          length += value.byteLength
          if (length > 15 * 1024 * 1024) { await reader.cancel(); throw new Error('网络图片超过 15 MB。') }
          chunks.push(Buffer.from(value))
        }
      } finally { reader.releaseLock() }
      return 'data:' + type + ';base64,' + Buffer.concat(chunks).toString('base64')
    }
    throw new Error('图片重定向次数过多。')
  })
  handleEditor('savePreviewImage', async ({ window }, name: string, format: 'png' | 'svg', data: ArrayBuffer) => {
    if (typeof name !== 'string' || !['png', 'svg'].includes(format) || !(data instanceof ArrayBuffer) ||
        !data.byteLength || data.byteLength > 64 * 1024 * 1024) throw new Error('导出图片无效或太大。')
    const title = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim().replace(/^[.]+|[. ]+$/g, '').slice(0, 100) || '图片'
    const result = await dialog.showSaveDialog(window, { defaultPath: title + '.' + format,
      filters: [{ name: format.toUpperCase(), extensions: [format] }] })
    if (result.canceled || !result.filePath) return false
    await writeFile(result.filePath, Buffer.from(data))
    return true
  })
  handleEditor('markdownContextMenu', ({ window }, x: number, y: number, items: ContextMenuItem[]) => new Promise<number | null>(resolve => {
    if (!window || !Number.isFinite(x) || !Number.isFinite(y) || !Array.isArray(items)) { resolve(null); return }
    const template = (rows: ContextMenuItem[], depth = 0): MenuItemConstructorOptions[] => rows.slice(0, 30).flatMap(item => {
      if (!item || typeof item.label !== 'string') return []
      const submenu = depth < 2 && Array.isArray(item.children) ? template(item.children, depth + 1) : undefined
      const label = item.label.slice(0, 100)
      const accelerator = isShortcutAccelerator(item.shortcut) ? item.shortcut : undefined
      return [
        ...(item.separator ? [{ type: 'separator' } as const] : []),
        { label, submenu, enabled: item.disabled !== true, accelerator, registerAccelerator: false,
          ...(!submenu && typeof item.selected === 'boolean' ? { type: 'checkbox' as const, checked: item.selected } : {}),
          click: () => resolve(Number.isSafeInteger(item.id) ? item.id! : null) },
      ]
    })
    Menu.buildFromTemplate(template(items)).popup({ window, x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)), callback: () => resolve(null) })
  }))
  handleEditor('exportPdf', async ({ window }, name: string, html: string) => {
    const result = await dialog.showSaveDialog(window!, { defaultPath: path.parse(name).name + '.pdf', filters: [{ name: 'PDF', extensions: ['pdf'] }] })
    if (result.canceled || !result.filePath || !window) return false
    const data = await printView(name, html, view => view.webContents.printToPDF({ printBackground: true }))
    await writeFile(result.filePath, data)
    return true
  })
  handleEditor('chooseXmind', async ({ window }) => {
    const selected = await dialog.showOpenDialog(window!, { properties: ['openFile'], filters: [{ name: 'Xmind', extensions: ['xmind'] }] })
    if (selected.canceled || !selected.filePaths.length) return null
    const file = selected.filePaths[0]
    const handle = await open(file, 'r')
    try {
      const info = await handle.stat()
      const maxSize = 48 * 1024 * 1024
      if (!info.isFile() || info.size < 4 || info.size > maxSize) throw new Error('请选择小于或等于 48 MB 的 Xmind 文件。')
      const data = new ArrayBuffer(info.size)
      const buffer = Buffer.from(data)
      let offset = 0
      while (offset < buffer.length) {
        const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset)
        if (!bytesRead) break
        offset += bytesRead
      }
      if (offset !== info.size || new DataView(data).getUint32(0) !== 0x504b0304 || (await handle.stat()).size !== info.size) {
        throw new Error('无法读取 Xmind 工作簿。')
      }
      return { name: path.parse(file).name, data }
    } finally {
      await handle.close()
    }
  })
  handle('createImportedMarkdown', (directory: string, name: string, text: string) => files.createImportedMarkdown(directory, name, text))
  handleEditor('saveXmind', async ({ window }, name: string, data: ArrayBuffer) => {
    if (typeof name !== 'string' || !(data instanceof ArrayBuffer) || data.byteLength < 4 ||
        new DataView(data).getUint32(0) !== 0x504b0304) throw new Error('Xmind 文件内容无效。')
    const title = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').slice(0, 120) || '思维导图'
    const result = await dialog.showSaveDialog(window!, { defaultPath: title + '.xmind', filters: [{ name: 'Xmind', extensions: ['xmind'] }] })
    if (result.canceled || !result.filePath) return false
    const destination = /\.xmind$/i.test(result.filePath) ? result.filePath : result.filePath + '.xmind'
    await writeFile(destination, Buffer.from(data), { flush: true })
    return true
  })
  handleEditor('saveAudioNote', async ({ window }, data: ArrayBuffer) => {
    if (!(data instanceof ArrayBuffer) || data.byteLength < 4 ||
        new DataView(data).getUint32(0) !== 0x1a45dfa3) throw new Error('录音文件内容无效。')
    const result = await dialog.showSaveDialog(window!, { defaultPath: '录音备注.webm', filters: [{ name: 'WebM 音频', extensions: ['webm'] }] })
    if (result.canceled || !result.filePath) return false
    const destination = /\.webm$/i.test(result.filePath) ? result.filePath : result.filePath + '.webm'
    await writeFile(destination, Buffer.from(data), { flush: true })
    return true
  })
  handleEditor('saveMapExport', async ({ window }, name: string, format: MapExportKind, data: ArrayBuffer) => {
    if (typeof name !== 'string' || typeof format !== 'string' || !Object.hasOwn(mapExportExtensions, format) || !(data instanceof ArrayBuffer) ||
        !data.byteLength || data.byteLength > 64 * 1024 * 1024) throw new Error('导图文件内容无效或过大。')
    const title = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().replace(/[. ]+$/, '').slice(0, 120) || '思维导图'
    const extension = '.' + format
    const result = await dialog.showSaveDialog(window!, {
      defaultPath: title + extension, filters: [{ name: mapExportExtensions[format], extensions: [format] }],
    })
    if (result.canceled || !result.filePath) return false
    const destination = result.filePath.toLowerCase().endsWith(extension) ? result.filePath : result.filePath + extension
    await writeFile(destination, Buffer.from(data), { flush: true })
    return true
  })
  handleEditor('captureMapShot', async ({ window }, rect: MapShotRect) => {
    const owner = window!
    const [width, height] = owner.getContentSize()
    if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isSafeInteger) ||
      rect.x < 0 || rect.y < 0 || rect.width < 12 || rect.height < 12 ||
      rect.x + rect.width > width || rect.y + rect.height > height) throw new Error('截图区域超出窗口范围。')
    const image = await owner.webContents.capturePage(rect)
    if (image.isEmpty()) throw new Error('无法截取导图画布。')
    return Uint8Array.from(image.toPNG({ scaleFactor: Math.max(1, ...image.getScaleFactors()) })).buffer
  })
  handleEditor('outputMapShot', async ({ window }, data: ArrayBuffer, name?: string) => {
    if (!(data instanceof ArrayBuffer) || data.byteLength < 24 || data.byteLength > 40 * 1024 * 1024 ||
        (name !== undefined && typeof name !== 'string')) throw new Error('截图内容无效或过大。')
    const header = new DataView(data)
    if (header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a || header.getUint32(12) !== 0x49484452 ||
        !header.getUint32(16) || !header.getUint32(20) || header.getUint32(16) * header.getUint32(20) > 50_000_000) {
      throw new Error('截图内容无效或过大。')
    }
    const bytes = Buffer.from(data)
    const image = nativeImage.createFromBuffer(bytes)
    if (image.isEmpty()) throw new Error('无法读取截图。')
    if (name !== undefined) {
      const title = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').slice(0, 120) || '思维导图'
      const result = await dialog.showSaveDialog(window!, {
        defaultPath: path.join(app.getPath('desktop'), title + ' 截图.png'), filters: [{ name: 'PNG', extensions: ['png'] }],
      })
      if (result.canceled || !result.filePath) return false
      const destination = /\.png$/i.test(result.filePath) ? result.filePath : result.filePath + '.png'
      await writeFile(destination, bytes, { flush: true })
    }
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([data], { type: 'image/png' }) })])
    return true
  })
  handle('printDocument', (name: string, html: string) => printView(name, html, view => new Promise<void>((resolve, reject) => {
    view.webContents.print({ printBackground: true }, (printed, reason) => {
      if (printed || reason === 'Print job canceled') resolve()
      else reject(new Error(reason || '无法打印文档。'))
    })
  })))
  handleEditor('saveCopy', async ({ window }, file: string, text: string) => {
    const kind = fileKind(file)
    if (!kind || typeof text !== 'string') throw new Error('文件内容无效。')
    const extension = kind === 'markdown' ? '.md' : '.excalidraw'
    const result = await dialog.showSaveDialog(window!, {
      defaultPath: path.basename(file, path.extname(file)) + ' 副本' + extension,
      filters: [{ name: kind === 'markdown' ? 'Markdown' : 'Excalidraw', extensions: [extension.slice(1)] }],
    })
    if (result.canceled || !result.filePath) return null
    const destination = result.filePath.toLowerCase().endsWith(extension) ? result.filePath : result.filePath + extension
    await writeFile(destination, text, { flag: 'wx', flush: true })
    const document = await files.authorizeFile(destination)
    if (!containsPath(library.path, document.path)) await remember({ path: document.path, name: document.name, kind: document.kind })
      .catch(error => { console.warn('无法保存最近打开记录。', error) })
    return document
  })
  handle('reveal', async (file: string, directory?: boolean) =>
    shell.showItemInFolder(await (directory ? files.authorizedDirectory(file) : files.authorizedFile(file))))
  handle('setPreferences', async (value: Partial<Preferences>) => {
    let changedShortcuts = false
    let changedBackground = false
    let changedAttachmentTree = false
    let changedJournalCleanup = false
    const updated = await storePreferences(current => {
      const next = normalizePreferences({ ...current, ...value, libraryDirectory: current.libraryDirectory,
        attachmentDirectory: current.attachmentDirectory, attachmentDirectories: current.attachmentDirectories,
        attachmentFolders: [...new Set([...(current.attachmentFolders ?? []), current.attachmentFolder])],
        stickerDirectory: current.stickerDirectory, expandedFolders: current.expandedFolders, hiddenLocalEntries: current.hiddenLocalEntries })
      changedAttachmentTree = current.showAttachmentDirectories !== next.showAttachmentDirectories ||
        current.attachmentFolder !== next.attachmentFolder
      if (next.attachmentMode === 'fixed' && !next.attachmentDirectory) next.attachmentMode = 'relative'
      changedJournalCleanup = current.journalCleanup !== next.journalCleanup || current.journalCleanupDays !== next.journalCleanupDays
      changedShortcuts = JSON.stringify(current.shortcuts) !== JSON.stringify(next.shortcuts)
      changedBackground = current.theme !== next.theme ||
        windowMaterial(current) !== windowMaterial(next) ||
        JSON.stringify(current.windowShadow) !== JSON.stringify(next.windowShadow)
      return next
    })
    updateAttachmentDirectories()
    if (changedAttachmentTree) broadcast('ymd:workspaceChanged', { library, recent })
    if (changedShortcuts) installMenu()
    if (changedBackground) applyBackground()
    if (changedJournalCleanup) void rollJournalDay(true).catch(error => console.warn('无法清理空日志。', error))
    scheduleUpdateChecks()
    broadcast('ymd:preferences', updated)
    return updated
  })
  handleEditor('setShortcutRecording', (editor, active: boolean) => setShortcutRecording(editor, active === true))
  handleEditor('cancelClose', editor => { editor.resolveClose?.(false); editor.resolveClose = undefined })
  handleEditor('finishClose', async editor => {
    await historyWrite.catch(() => {})
    await recentWrite.catch(() => {})
    await preferenceWrite.catch(() => {})
    await recovery.wait()
    editor.closing = true
    editor.window.close()
  })
  installMenu()
  let pendingLaunch: Promise<unknown> = Promise.resolve()
  openFromSystem = paths => {
    pendingLaunch = pendingLaunch.catch(() => {}).then(async () => {
      if (quitPending) return
      let editor = editorFor(BrowserWindow.getFocusedWindow()?.webContents) ?? lastEditor
      if (!editor) {
        const first = paths.shift()
        editor = createWindow(first ? openLocalDocument(first).catch(error => {
          console.warn('无法打开系统传入的文件。', error)
          return undefined
        }) : undefined)
      }
      const opened: DocumentFile[] = []
      for (const file of new Set(paths)) {
        try { opened.push(await openLocalDocument(file, editor)) }
        catch (error) { console.warn('无法打开系统传入的文件。', error) }
      }
      if (editor.window.isDestroyed()) return
      if (editor.presented) {
        if (opened.length) editor.window.webContents.send('ymd:externalOpen', opened)
        if (editor.window.isMinimized()) editor.window.restore()
        editor.window.show()
      } else editor.pendingOpen.push(...opened)
    })
  }
  openFromSystem(initialPaths.splice(0))
  workspaceReady = restoreWorkspace().catch(error => { console.warn('无法恢复本机文件记录。', error) }).then(() => {
    files.retainRoots(roots())
    broadcast('ymd:workspaceChanged', { library, recent })
    broadcast('ymd:documentHistory', documentHistory)
  })
  void migrateStickers(previous, defaultStickerDirectory, data).catch(error => { console.warn('无法迁移旧版贴纸。', error) })
  scheduleUpdateChecks()
  nativeTheme.on('updated', () => applyBackground())
  app.on('activate', () => { if (!editors.size && !quitPending) createWindow() })
})

app.on('before-quit', event => {
  flushWindowSize()
  if (quitAllowed || !editors.size) return
  event.preventDefault()
  if (quitPending) return
  quitPending = true
  void closeEditors().then(async closed => {
    if (!closed) return
    await recovery.wait()
    quitAllowed = true
    app.quit()
  }).finally(() => { quitPending = false })
})
app.on('window-all-closed', () => { if (process.platform !== 'darwin' && !quitPending) app.quit() })
