import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { attachmentFolderName, defaultPreferences, documentFontSizes, interfaceFontSizes, journalCleanupRange, paneWidths,
  recentFilesLimit, searchEngines, windowShadowPresets, type Preferences } from '../shared/contracts'
import { readShortcutOverrides } from '../shared/shortcuts'

export async function readWindowProfile(sizeFile: string, settings: string) {
  const [sizeText, settingsText] = await Promise.all([
    readFile(sizeFile, 'utf8').catch(() => ''),
    readFile(settings, 'utf8').catch(() => ''),
  ])
  let windowSize = { width: 1220, height: 800 }
  let preferences = defaultPreferences
  let oldProject: unknown
  try {
    const size = JSON.parse(sizeText)
    if (Number.isInteger(size.width) && size.width >= 660 && Number.isInteger(size.height) && size.height >= 510) windowSize = size
  } catch {}
  try {
    const value = JSON.parse(settingsText)
    preferences = normalizePreferences(value)
    oldProject = value?.projectDirectory
  } catch {}
  return { windowSize, preferences, oldProject }
}

export function normalizePreferences(value: (Omit<Partial<Preferences>, 'journalCleanup'> & {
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
