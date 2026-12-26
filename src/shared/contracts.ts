import type { MapLocationKind } from './localMapLinks'
import type { PitchRequest } from './pitch'
import type { AppShortcut, ShortcutOverrides } from './shortcuts'

export type FileKind = 'markdown' | 'drawing'
export type Scope = 'library' | 'local' | 'journal'
export const journalCleanupRange = { min: 1, max: 365 } as const
export type JournalDay = { date: string; path: string }
export type JournalList = { root: Entry; today: string; days: JournalDay[] }
export type EditorMode = 'markdown' | 'outline' | 'map'
export type Theme = 'system' | 'light' | 'dark'
export type MarkdownPageWidth = 'narrow' | 'normal' | 'wide'
export type DiffDetail = 'line' | 'word' | 'character'
export const markdownPageWidths = [['narrow', '窄'], ['normal', '标准'], ['wide', '宽']] as const
export type CodeBlockPreferences = { lineNumbers: boolean; wrap: boolean; limitHeight: boolean }
export const paneWidths = { sidebar: { min: 160, max: 440 }, outline: { min: 152, max: 420 }, map: { min: 188, max: 480 } } as const
export const recentFilesLimit = 500
export type StorageDirectory = 'attachments' | 'stickers'
export interface MapCanvasSettings {
  layout: string
  palette: 'ocean' | 'coral' | 'night' | 'graphite'
  background?: string
  font: string
  lineWidth: number
  lineStyle?: 'curve' | 'straight' | 'direct'
  compact?: boolean
  colored: boolean
}
export type SearchEngine = 'google' | 'baidu' | 'bing' | 'duckduckgo'

export const searchEngines: Record<SearchEngine, { label: string; url: string; parameter: string }> = {
  google: { label: 'Google', url: 'https://www.google.com/search', parameter: 'q' },
  baidu: { label: '百度', url: 'https://www.baidu.com/s', parameter: 'wd' },
  bing: { label: 'Bing', url: 'https://www.bing.com/search', parameter: 'q' },
  duckduckgo: { label: 'DuckDuckGo', url: 'https://duckduckgo.com/', parameter: 'q' },
}

export type UpdateProxyMode = 'system' | 'direct' | 'http'
export interface UpdateProxy {
  mode: UpdateProxyMode
  address: string
  username: string
  hasPassword: boolean
}
export type UpdateProxyInput = Omit<UpdateProxy, 'hasPassword'> & { password?: string }
export const defaultUpdateProxy: UpdateProxy = { mode: 'system', address: '', username: '', hasPassword: false }

export interface VersionStatus {
  current: string
  update?: { version: string; url: string; canDownload: boolean }
  progress?: { state: 'downloading'; received: number; total: number } |
    { state: 'ready' | 'installing' } | { state: 'error'; message: string }
}

export interface Entry {
  path: string
  name: string
  kind: FileKind | 'directory'
  lastOpened?: number
}

export const documentHistoryLimit = 10

export interface TreeMutation {
  operation: 'copy' | 'import' | 'move' | 'trash' | 'rename'
  entries: (Entry & { version?: string; text?: string })[]
  name?: string
  destination?: string
}

export interface TreeChange {
  source: Entry
  target?: Entry
  error?: string
}

export interface RecoveryDraft { text: string; version: string }
export interface RecoveryEntry { id: string; path: string; updated: number }

export interface DocumentFile extends Entry {
  kind: FileKind
  text: string
  version: string
  modified: number
  created?: number
}

export interface SearchHit extends Entry {
  kind: FileKind
  location: string
  created?: number
  modified?: number
  opened?: number
  snippet?: string
  line?: number
}

export interface ContextMenuItem {
  label: string
  id?: number
  shortcut?: string
  disabled?: boolean
  selected?: boolean
  separator?: boolean
  children?: ContextMenuItem[]
}

export interface Preferences {
  theme: Theme
  journalCleanup: boolean
  journalCleanupDays: number
  size: 'small' | 'normal' | 'large' | 'custom'
  interfaceFontSize: number
  interfaceFont: string
  documentFontSize: number
  windowTransparent: boolean
  windowBlur: boolean
  windowShadow: WindowShadowPreferences
  libraryCollapsed: boolean
  localCollapsed: boolean
  windowTransparency: number
  showFilenameTitle: boolean
  libraryDirectory?: string
  attachmentMode: 'relative' | 'fixed'
  attachmentFolder: string
  attachmentFolders?: string[]
  showAttachmentDirectories: boolean
  attachmentDirectory?: string
  attachmentDirectories?: string[]
  stickerDirectory?: string
  expandedFolders: string[]
  hiddenLocalEntries: string[]
  recentLimit: number
  markdownOutline: MarkdownOutlinePreferences
  sidebarWidth?: number
  markdownPageWidth: MarkdownPageWidth
  gitDiffFull: boolean
  gitDiffDetail: DiffDetail
  outlinePageWidth: MarkdownPageWidth
  outlineRemainderVisible: boolean
  mapRemainderVisible: boolean
  mapPanelWidth?: number
  mapOverview: { visible: boolean; position: 'left' | 'right' }
  mapDefaults: Partial<MapCanvasSettings>
  codeBlocks: CodeBlockPreferences
  animations: boolean
  documentTheme: 'classic' | 'paper' | 'mono'
  autoSave: boolean
  remoteImages: boolean
  autoCheckUpdates: boolean
  autoDownloadUpdates: boolean
  searchEngine: SearchEngine
  shortcuts: ShortcutOverrides
}

export interface MarkdownOutlinePreferences {
  position: 'left' | 'right'
  numbering: 'none' | 'flat' | 'hierarchical'
  visible: boolean
  width?: number
}

export const windowShadowPresets = {
  subtle: { label: '轻柔', spread: 0, blur: 8 },
  normal: { label: '标准', spread: 2, blur: 14 },
  strong: { label: '深邃', spread: 5, blur: 22 },
} as const
export const windowShadowColors = [
  ['#000000', '墨黑'], ['#334155', '石板灰'], ['#2563eb', '电光蓝'],
  ['#7c3aed', '紫罗兰'], ['#0f766e', '深青'], ['#be185d', '玫红'],
] as const
export type WindowShadowPreferences = { enabled: boolean; preset: keyof typeof windowShadowPresets; color: string }

export const defaultPreferences: Preferences = {
  theme: 'system', journalCleanup: true, journalCleanupDays: 3, size: 'normal', interfaceFontSize: 13, interfaceFont: 'system-ui', documentFontSize: 16,
  windowTransparent: true, windowBlur: true, libraryCollapsed: false, localCollapsed: false, windowTransparency: 80, showFilenameTitle: false, recentLimit: 50, expandedFolders: [], hiddenLocalEntries: [], animations: true, documentTheme: 'classic',
  windowShadow: { enabled: true, preset: 'normal', color: windowShadowColors[0][0] },
  attachmentMode: 'relative', attachmentFolder: 'assets', showAttachmentDirectories: false,
  markdownOutline: { position: 'right', numbering: 'none', visible: false },
  gitDiffFull: false, gitDiffDetail: 'word',
  markdownPageWidth: 'normal', outlinePageWidth: 'normal', outlineRemainderVisible: true, mapRemainderVisible: true,
  mapOverview: { visible: false, position: 'left' }, mapDefaults: {},
  codeBlocks: { lineNumbers: false, wrap: false, limitHeight: true },
  autoSave: true, remoteImages: false, autoCheckUpdates: true, autoDownloadUpdates: false, searchEngine: 'google', shortcuts: {},
}

export function attachmentFolderName(input: unknown) {
  const name = typeof input === 'string' ? input.trim() : ''
  if (name && name.length <= 120 && !/^[.]|[. ]$|[<>:"/\\|?*\u0000-\u001f]/.test(name) &&
    !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) return name
}

export const interfaceFontSizes = { min: 10, max: 24 }
export const documentFontSizes = { min: 10, max: 40 }
export const windowBlurTint = .25

export function windowMaterialFor(preferences: Preferences, platform: string, windowsAcrylic: boolean, macReducesTransparency: boolean) {
  if (platform !== 'darwin' && !windowsAcrylic || macReducesTransparency) return 'solid'
  if (preferences.windowBlur) return platform === 'darwin' ? 'vibrancy' : 'acrylic'
  return preferences.windowTransparent ? 'clear' : 'solid'
}

export type Command = AppShortcut | 'close'

export const markdownImageExtensions = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp',
} as const
export const markdownImageLimits = { count: 20, fileBytes: 15 * 1024 * 1024, batchBytes: 60 * 1024 * 1024 }

export interface MarkdownImageUpload { name: string; type: string; data: ArrayBuffer }
export interface MarkdownImageAttachment { label: string; source: string }
export interface MapShotRect { x: number; y: number; width: number; height: number }
export const mapExportExtensions = { png: 'PNG', svg: 'SVG', pdf: 'PDF', md: 'Markdown', txt: '纯文本' } as const
export type MapExportKind = keyof typeof mapExportExtensions

export function markdownImageExtension(name: string, type = '') {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase()
  if (extension && Object.hasOwn(markdownImageExtensions, extension)) return extension as keyof typeof markdownImageExtensions
  return (Object.keys(markdownImageExtensions) as (keyof typeof markdownImageExtensions)[])
    .find(extension => markdownImageExtensions[extension] === type)
}

export interface GitBranchInfo {
  branch: string | null
  head: string | null
}

export interface GitCommit {
  hash: string
  short: string
  subject: string
  body: string
  committedAt: string
}

export interface GitFileHistory extends GitBranchInfo {
  commits: GitCommit[]
  previous: string | null
}

export interface GitFileVersion {
  exists: boolean
  text: string
}

export interface Desktop {
  workspacePainted(): Promise<void>
  openMarkdownDefaults(): Promise<void>
  openDroppedFiles(files: File[]): Promise<DocumentFile[]>
  onExternalOpen(callback: (files: DocumentFile[]) => void): () => void
  windowAction(action: 'minimize' | 'maximize' | 'close'): Promise<void>
  onWindowMaximized(callback: (maximized: boolean) => void): () => void
  initialize(): Promise<{ library: Entry; journalRoot: Entry; recent: Entry[]; preferences: Preferences; platform: string; windowsAcrylic: boolean; macReducesTransparency: boolean; version: string; updateProxy: UpdateProxy; release: VersionStatus;
    initialFile?: DocumentFile; recoveries: RecoveryEntry[]; documentHistory: Entry[]; defaultStickerDirectory: string }>
  list(path: string): Promise<Entry[]>
  chooseLibraryDirectory(): Promise<Entry | null>
  resetLibraryDirectory(): Promise<Entry>
  chooseLocalDirectory(): Promise<Entry[] | null>
  listRecent(): Promise<Entry[]>
  touchRecent(path: string): Promise<Entry[]>
  removeRecentEntries(paths: string[]): Promise<Entry[]>
  reorderRecent(path: string, target: string, after: boolean): Promise<Entry[]>
  setFolderExpanded(path: string, expanded: boolean): Promise<void>
  collapseAllFolders(): Promise<void>
  recordDocumentOpen(path: string): Promise<void>
  openHistoryDocument(path: string): Promise<DocumentFile | null>
  onDocumentHistory(callback: (entries: Entry[]) => void): () => void
  listJournals(): Promise<JournalList>
  openJournal(date: string): Promise<DocumentFile>
  deleteJournal(date: string, version?: string): Promise<JournalList>
  previewJournal(date: string): Promise<{ text: string; truncated: boolean } | null>
  cleanJournals(): Promise<{ removed: string[]; failed: number }>
  onJournalsChanged(callback: (journals: JournalList) => void): () => void
  search(query: string): Promise<SearchHit[]>
  cancelSearch(): Promise<void>
  chooseFile(kind?: FileKind): Promise<DocumentFile | null>
  chooseXmind(): Promise<{ name: string; data: ArrayBuffer } | null>
  createImportedMarkdown(directory: string, name: string, text: string): Promise<DocumentFile>
  read(path: string): Promise<DocumentFile>
  gitBranch(path: string): Promise<GitBranchInfo | null>
  gitHistory(path: string): Promise<GitFileHistory | null>
  gitVersion(path: string, commit: string): Promise<GitFileVersion>
  readDocumentState(path: string): Promise<DocumentFile | null>
  readDocumentState(path: string, knownVersion: string): Promise<DocumentFile | 'unchanged' | null>
  watchDocuments(paths: string[]): Promise<void>
  newWindow(path?: string): Promise<void>
  onDocumentChanged(callback: (path: string) => void): () => void
  onPreferences(callback: (preferences: Preferences) => void): () => void
  onWorkspaceChange(callback: (workspace: { library: Entry; recent: Entry[]; recordsOnly?: boolean }) => void): () => void
  onRecoveryList(callback: (recoveries: RecoveryEntry[]) => void): () => void
  recordDraft(path: string, draft: RecoveryDraft | null): Promise<void>
  restoreDraft(id: string): Promise<{ file: DocumentFile; draft: RecoveryDraft; missing: boolean } | null>
  discardDraft(id: string): Promise<void>
  cancelClose(): Promise<void>
  create(directory: string, kind: FileKind): Promise<DocumentFile>
  createFolder(directory: string): Promise<Entry>
  mutateTree(mutation: TreeMutation): Promise<TreeChange[] | null>
  save(path: string, text: string, version: string | null): Promise<{ version: string; modified: number } | { conflict: true }>
  duplicate(path: string, directory: string, text: string): Promise<DocumentFile>
  rename(path: string, name: string, version: string): Promise<DocumentFile>
  move(path: string, version: string): Promise<DocumentFile | null>
  trash(path: string, version: string): Promise<void>
  openExternal(url: string): Promise<void>
  chooseLocalMapLocation(kind: MapLocationKind, previous?: string): Promise<string | null>
  openLocalMapLocation(url: string): Promise<void>
  chooseMarkdownImages(path: string): Promise<MarkdownImageAttachment[]>
  importMarkdownImages(path: string, images: MarkdownImageUpload[]): Promise<MarkdownImageAttachment[]>
  pasteMarkdownClipboard(): Promise<void>
  readMarkdownImage(path: string, source: string): Promise<string | null>
  readPreviewImage(source: string): Promise<string>
  savePreviewImage(name: string, format: 'png' | 'svg', data: ArrayBuffer): Promise<boolean>
  markdownContextMenu(x: number, y: number, items: ContextMenuItem[]): Promise<number | null>
  exportPdf(name: string, html: string): Promise<boolean>
  saveXmind(name: string, data: ArrayBuffer): Promise<boolean>
  saveAudioNote(data: ArrayBuffer): Promise<boolean>
  captureMapShot(rect: MapShotRect): Promise<ArrayBuffer>
  outputMapShot(data: ArrayBuffer, name?: string): Promise<boolean>
  saveMapExport(name: string, format: MapExportKind, data: ArrayBuffer): Promise<boolean>
  openPitch(request: PitchRequest): Promise<void>
  printDocument(name: string, html: string): Promise<void>
  saveCopy(path: string, text: string): Promise<DocumentFile | null>
  reveal(path: string, directory?: boolean): Promise<void>
  openLibraryDirectory(): Promise<void>
  changeStorageDirectory(kind: StorageDirectory, reset?: boolean): Promise<void>
  openStorageDirectory(kind: StorageDirectory): Promise<void>
  listMapStickers(): Promise<string[]>
  readMapSticker(name: string): Promise<string | null>
  importMapStickers(): Promise<string[]>
  checkForUpdates(): Promise<VersionStatus>
  downloadUpdate(): Promise<void>
  installUpdate(): Promise<void>
  setUpdateProxy(value: UpdateProxyInput): Promise<UpdateProxy>
  onUpdateStatus(callback: (status: VersionStatus) => void): () => void
  setPreferences(preferences: Partial<Preferences>): Promise<Preferences>
  setShortcutRecording(active: boolean): Promise<void>
  finishClose(): Promise<void>
  onCommand(callback: (command: Command) => void): () => void
  onReducedTransparency(callback: (reduce: boolean) => void): () => void
}
