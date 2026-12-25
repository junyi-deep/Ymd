import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, HardDrive, Info, Keyboard, Palette, RefreshCw, Search, SlidersHorizontal, X } from 'lucide-react'
import { attachmentFolderName, documentFontSizes, interfaceFontSizes, journalCleanupRange, windowShadowColors, windowShadowPresets, markdownPageWidths, recentFilesLimit, searchEngines, type StorageDirectory, type Entry, type Preferences, type SearchEngine, type UpdateProxy, type UpdateProxyInput, type VersionStatus } from '../shared/contracts'
import { UpdateProxySettings } from './UpdateProxySettings'
import { FontPicker } from './FontPicker'
import { ShortcutSettings } from './ShortcutSettings'
import { appShortcuts, shortcutLabel, shortcutValue } from '../shared/shortcuts'

const pages = [
  { label: '通用', icon: SlidersHorizontal },
  { label: '外观', icon: Palette },
  { label: '快捷键', icon: Keyboard },
  { label: '存储', icon: HardDrive },
  { label: '应用更新', icon: RefreshCw },
  { label: '关于', icon: Info },
] as const

export type SettingsPage = (typeof pages)[number]['label']
const SettingSearch = createContext({ query: '', page: '' })
const matches = (query: string, text: string) => query.split(/\s+/).every(word => text.toLocaleLowerCase().includes(word))

function Row({ label, detail, keywords, children }: { label: string; detail?: string; keywords?: string; children?: ReactNode }) {
  const { query, page } = useContext(SettingSearch)
  if (query && !matches(query, [page, label, detail, keywords].filter(Boolean).join(' '))) return null
  return <div className="settings-row"><div><span>{label}</span>{detail && <p>{detail}</p>}</div>{children}</div>
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const search = useContext(SettingSearch)
  return <>
    <h2 className="settings-group-title">{title}</h2>
    <div className="settings-group"><SettingSearch.Provider value={{ ...search, page: search.page + ' ' + title }}>
      {children}
    </SettingSearch.Provider></div>
  </>
}

function Choices<T extends string>({ value, choices, onChange }: {
  value: T
  choices: readonly (readonly [T, string])[]
  onChange: (value: T) => void
}) {
  return <div className="segments">{choices.map(([key, label]) =>
    <button key={key} aria-pressed={value === key} onClick={() => onChange(key)}>{label}</button>)}</div>
}

export function Settings({ preferences, platform, library, windowsAcrylic, macReducesTransparency, initialPage, version, release, checking, updateProxy, onSaveUpdateProxy, onCheckUpdates, onDownloadUpdate, onInstallUpdate, onOpenRelease, onOpenDirectory, onChange, onReturn, onLibraryChange, defaultStickerDirectory, onStorageChange, onOpenStorage, onOpenMarkdownDefaults }: {
  preferences: Preferences
  platform: string
  library: Entry
  initialPage: SettingsPage
  windowsAcrylic: boolean
  macReducesTransparency: boolean
  version: string
  release?: VersionStatus
  checking: boolean
  updateProxy: UpdateProxy
  onSaveUpdateProxy: (input: UpdateProxyInput) => Promise<UpdateProxy>
  onCheckUpdates: () => void
  onDownloadUpdate: () => void
  onInstallUpdate: () => void
  onOpenRelease: (url: string) => void
  onOpenDirectory: () => void
  onOpenMarkdownDefaults: () => void
  onLibraryChange: (reset?: boolean) => void
  defaultStickerDirectory: string
  onStorageChange: (kind: StorageDirectory, reset?: boolean) => void
  onOpenStorage: (kind: StorageDirectory) => void
  onChange: (preferences: Partial<Preferences>) => void
  onReturn: () => void
}) {
  const [activePage, setActivePage] = useState(initialPage)
  const [search, setSearch] = useState('')
  const query = search.trim().toLocaleLowerCase()
  const searchInput = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { if (body.current) body.current.scrollTop = 0 }, [activePage, query])
  function clearSearch() {
    setSearch('')
    searchInput.current?.focus()
  }
  const setPage = (page: SettingsPage) => { setActivePage(page); setSearch('') }
  const material = (platform === 'darwin' && !macReducesTransparency) || windowsAcrylic
  const updateProgress = release?.progress
  const downloading = updateProgress?.state === 'downloading'
  const installing = updateProgress?.state === 'installing'
  const transparent = material && preferences.windowTransparent
  const quickNew = (['new-file', 'new-drawing'] as const).flatMap(id => {
    const key = shortcutValue(preferences.shortcuts, id, platform)
    return key ? [appShortcuts[id].label + ' ' + shortcutLabel(key, platform)] : []
  }).join(' · ')
  return <>
    <aside className="sidebar settings-nav"><div className="sidebar-scroll">
      <h2>设置</h2>
      <div className="settings-search"><Search size={15} /><input type="search" aria-label="搜索设置" placeholder="搜索设置" ref={searchInput}
        onKeyDown={event => {
          if (event.key === 'Escape' && search && !event.nativeEvent.isComposing && event.keyCode !== 229) {
            event.preventDefault()
            event.stopPropagation()
            clearSearch()
          }
        }}
        value={search} onChange={event => setSearch(event.currentTarget.value)} />
        {search && <button type="button" className="icon-button" aria-label="清空设置搜索" onClick={clearSearch}><X size={14} /></button>}
      </div>
      {pages.map(({ label, icon: Icon }) => <button className="tree-row" key={label} aria-current={!query && activePage === label ? 'page' : undefined} data-selected={!query && activePage === label}
        onClick={() => setPage(label)}><Icon size={18} /><span>{label}</span></button>)}
    </div><button className="tree-row sidebar-footer" onClick={onReturn}><ArrowLeft size={18} /><span>返回</span></button></aside>
    <div className="settings-main" ref={body}>
      <div className="settings-content" data-searching={!!query}>
        {query && <h1>搜索设置</h1>}
        {(query ? pages.map(item => item.label) : [activePage]).map(page => <SettingSearch.Provider key={page} value={{ query, page }}>
          <section className="settings-page">
        {page === '快捷键' ? (query ? <div className="settings-group"><Row label="快捷键设置" detail="搜索或录制应用、Markdown 与思维导图的快捷键。">
          <button className="tool-button" onClick={() => setPage('快捷键')}>打开快捷键</button>
        </Row></div> : <ShortcutSettings platform={platform} overrides={preferences.shortcuts}
          onChange={shortcuts => onChange({ shortcuts })} />) : <>
        <h1>{page}</h1>
        {page === '外观' ? <>
          <h2 className="settings-group-title">公共</h2>
          <div className="settings-group">
            <Row label="外观" keywords="主题 浅色 深色 跟随系统 亮色 暗色"><Choices value={preferences.theme} choices={ [['system','跟随系统'], ['light','浅色'], ['dark','深色']] }
              onChange={theme => onChange({ theme })} /></Row>
            <Row label="透明窗口背景" keywords="透明度 背景透明度 毛玻璃" detail={macReducesTransparency ? '系统已开启降低透明度。'
              : material ? '调节侧栏与左侧标题栏的背景透明度。' : '当前系统版本使用实色背景。'}>
              <button className="switch" role="switch" aria-label="透明窗口背景" aria-checked={transparent}
                disabled={!material} onClick={() => onChange({ windowTransparent: !preferences.windowTransparent })} />
            </Row>
            <Row label="高斯模糊" keywords="毛玻璃 Acrylic Vibrancy" detail="模糊侧栏后方的内容，可独立使用，也可与透明背景组合使用。">
              <button className="switch" role="switch" aria-label="高斯模糊" aria-checked={material && preferences.windowBlur}
                disabled={!material} onClick={() => onChange({ windowBlur: !preferences.windowBlur })} />
            </Row>
            {transparent && <Row label="背景透明度" detail="100% 移除侧栏底色。开启高斯模糊时继续显示模糊背景。">
              <div className="transparency-control">
                <input type="range" aria-label="背景透明度" aria-valuetext={preferences.windowTransparency + '%'}
                  min={0} max={100} step={1} value={preferences.windowTransparency}
                  onChange={event => onChange({ windowTransparency: event.currentTarget.valueAsNumber })} />
                <span aria-hidden="true">{preferences.windowTransparency}%</span>
              </div>
            </Row>}
            <Row label="动画" detail="控制侧栏、菜单和设置控件的过渡效果。">
              <Choices value={preferences.animations ? 'full' : 'reduced'} choices={ [['reduced','克制'], ['full','丰富']] }
                onChange={choice => onChange({ animations: choice === 'full' })} />
            </Row>
            <Row label="界面字号" keywords="自定义字号与字体 系统字体 字体大小" detail="选择自定义可调整字号和界面字体。"><Choices value={preferences.size}
              choices={ [['small','小'], ['normal','标准'], ['large','大'], ['custom','自定义']] } onChange={size => onChange({ size })} /></Row>
            {preferences.size === 'custom' && <Row label="自定义字号与字体" keywords="界面字号 系统字体 字体大小" detail="选择系统已安装的界面字体。">
              <div className="interface-type">
                <input className="setting-count" type="number" aria-label="自定义界面字号" min={interfaceFontSizes.min} max={interfaceFontSizes.max}
                  key={preferences.interfaceFontSize} defaultValue={preferences.interfaceFontSize} onBlur={event => {
                    const value = event.currentTarget.valueAsNumber
                    const size = Number.isFinite(value) ? Math.max(interfaceFontSizes.min, Math.min(interfaceFontSizes.max, Math.round(value))) : preferences.interfaceFontSize
                    event.currentTarget.value = String(size)
                    if (size !== preferences.interfaceFontSize) onChange({ interfaceFontSize: size })
                  }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
                <FontPicker label="界面字体" value={preferences.interfaceFont} inline change={interfaceFont => onChange({ interfaceFont })} />
              </div>
            </Row>}
          </div>
          <h2 className="settings-group-title">窗口阴影</h2>
          <div className="settings-group">
            <Row label="窗口阴影" keywords="阴影档位 阴影颜色" detail="显示窗口外侧的阴影。">
              <button className="switch" type="button" role="switch" aria-label="窗口阴影" aria-checked={preferences.windowShadow.enabled}
                onClick={() => onChange({ windowShadow: { ...preferences.windowShadow, enabled: !preferences.windowShadow.enabled } })} />
            </Row>
            {preferences.windowShadow.enabled && <>
              <Row label="阴影档位" detail="每档组合不同的阴影扩散半径与模糊半径。">
                <Choices value={preferences.windowShadow.preset} choices={Object.entries(windowShadowPresets).map(([key, option]) =>
                  [key as keyof typeof windowShadowPresets, option.label] as const)}
                  onChange={preset => onChange({ windowShadow: { ...preferences.windowShadow, preset } })} />
              </Row>
              <Row label="阴影颜色">
                <div className="shadow-colors">
                  {windowShadowColors.map(([color, label]) => <button type="button" key={color} className="shadow-swatch"
                    style={{ backgroundColor: color }} aria-pressed={preferences.windowShadow.color === color}
                    aria-label={label} title={label} onClick={() => onChange({ windowShadow: { ...preferences.windowShadow, color } })} />)}
                  <input type="color" aria-label="自定义阴影颜色" title="自定义阴影颜色" value={preferences.windowShadow.color}
                    onChange={event => onChange({ windowShadow: { ...preferences.windowShadow, color: event.currentTarget.value } })} />
                </div>
              </Row>
            </>}
          </div>
          <h2 className="settings-group-title">文档</h2>
          <div className="settings-group">
            <Row label="文档主题" keywords="纸张 等宽 标准"><Choices value={preferences.documentTheme} choices={ [['classic','标准'], ['paper','纸张'], ['mono','等宽']] }
              onChange={documentTheme => onChange({ documentTheme })} /></Row>
            <Row label="正文字号" keywords="文档字体大小 正文字体大小" detail="10–40 px，适用于 Markdown、侧边目录、大纲和每日小记。Ctrl＋滚轮可调整字号。">
              <input className="setting-count" type="number" aria-label="正文字号" min={documentFontSizes.min} max={documentFontSizes.max} step={1}
                key={preferences.documentFontSize} defaultValue={preferences.documentFontSize} onBlur={event => {
                  const value = event.currentTarget.valueAsNumber
                  const size = Number.isFinite(value) ? Math.max(documentFontSizes.min, Math.min(documentFontSizes.max, Math.round(value))) : preferences.documentFontSize
                  event.currentTarget.value = String(size)
                  if (size !== preferences.documentFontSize) onChange({ documentFontSize: size })
                }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
            </Row>
            <Row label="将文件名显示为标题" detail="在 Markdown 和大纲正文顶部显示文件名，双击可重命名。">
              <button className="switch" type="button" role="switch" aria-label="将文件名显示为标题" aria-checked={preferences.showFilenameTitle}
                onClick={() => onChange({ showFilenameTitle: !preferences.showFilenameTitle })} />
            </Row>
            <div className="theme-preview"><article className="theme-preview-paper"><h2>写作预览</h2><p>一段包含<strong>重点</strong>和 <code>Markdown</code> 的正文。</p><blockquote>文档保存在本机。</blockquote></article></div>
          </div>
          <Group title="编辑模式 · 公共">
            <Row label="代码块显示行号" detail="适用于 Markdown 和大纲。">
              <button className="switch" role="switch" aria-label="代码块显示行号" aria-checked={preferences.codeBlocks.lineNumbers}
                onClick={() => onChange({ codeBlocks: { ...preferences.codeBlocks, lineNumbers: !preferences.codeBlocks.lineNumbers } })} />
            </Row>
            <Row label="限制代码卡片高度" detail="关闭后，Markdown 和大纲的代码卡片会展开全部代码行。">
              <button className="switch" role="switch" aria-label="限制代码卡片高度" aria-checked={preferences.codeBlocks.limitHeight}
                onClick={() => onChange({ codeBlocks: { ...preferences.codeBlocks, limitHeight: !preferences.codeBlocks.limitHeight } })} />
            </Row>
          </Group>
          <h2 className="settings-group-title">Markdown</h2>
          <div className="settings-group">
            <Row label="文档目录位置"><Choices value={preferences.markdownOutline.position} choices={ [['left','左侧'], ['right','右侧']] }
              onChange={position => onChange({ markdownOutline: { ...preferences.markdownOutline, position } })} /></Row>
            <Row label="代码块自动换行" keywords="代码 换行 折行">
              <button className="switch" role="switch" aria-label="代码块自动换行" aria-checked={preferences.codeBlocks.wrap}
                onClick={() => onChange({ codeBlocks: { ...preferences.codeBlocks, wrap: !preferences.codeBlocks.wrap } })} />
            </Row>
          </div>
          <h2 className="settings-group-title">大纲</h2>
          <div className="settings-group">
            <Row label="大纲页宽"><Choices value={preferences.outlinePageWidth} choices={markdownPageWidths}
              onChange={outlinePageWidth => onChange({ outlinePageWidth })} /></Row>
            <Row label="展开文档正文">
              <button className="switch" type="button" role="switch" aria-label="默认展开大纲正文" aria-checked={preferences.outlineRemainderVisible}
                onClick={() => onChange({ outlineRemainderVisible: !preferences.outlineRemainderVisible })} />
            </Row>
          </div>
          <h2 className="settings-group-title">思维导图</h2>
          <div className="settings-group">
            <Row label="小地图位置"><Choices value={preferences.mapOverview.position} choices={ [['left','左下角'], ['right','右下角']] }
              onChange={position => onChange({ mapOverview: { ...preferences.mapOverview, position } })} /></Row>
            <Row label="默认打开小地图">
              <button className="switch" type="button" role="switch" aria-label="默认打开小地图" aria-checked={preferences.mapOverview.visible}
                onClick={() => onChange({ mapOverview: { ...preferences.mapOverview, visible: !preferences.mapOverview.visible } })} />
            </Row>
          </div>
        </> : <>
          {page === '通用' && <>
            <Group title="文件">
              {platform === 'win32' && <Row label="Markdown 默认打开应用" detail="在 Windows 默认应用设置中，为 .md 文件选择 Ymd。">
                <button type="button" className="tool-button" onClick={onOpenMarkdownDefaults}>打开系统设置</button>
              </Row>}
              <Row label="自动保存" detail="停止编辑后自动保存在本机。磁盘版本冲突时保留草稿。">
                <button className="switch" role="switch" aria-label="自动保存" aria-checked={preferences.autoSave}
                  onClick={() => onChange({ autoSave: !preferences.autoSave })} />
              </Row>
            </Group>
            <Group title="网络与搜索">
              <Row label="自动下载网络图片" keywords="远程图片 网络图片" detail="关闭后按需加载 Markdown 中的网络图片。">
                <button className="switch" role="switch" aria-label="自动下载网络图片" aria-checked={preferences.remoteImages}
                  onClick={() => onChange({ remoteImages: !preferences.remoteImages })} />
              </Row>
              <Row label="网页搜索" detail="在 Markdown 中选中文字，右键可在浏览器中搜索。">
                <select aria-label="网页搜索" value={preferences.searchEngine}
                  onChange={event => onChange({ searchEngine: event.target.value as SearchEngine })}>
                  {Object.entries(searchEngines).map(([key, item]) => <option value={key} key={key}>{item.label}</option>)}
                </select>
              </Row>
            </Group>
            <Group title="快捷操作">
              <Row label="快捷新建" detail={quickNew || undefined}><button className="tool-button" onClick={() => setPage('快捷键')}>设置快捷键</button></Row>
            </Group>
          </>}
          {page === '存储' && <>
            <Group title="文档库">
              <Row label="我的文档" detail={library.path}>
                <div className="setting-actions">
                  <button className="tool-button" onClick={onOpenDirectory}>显示文件夹</button>
                  {preferences.libraryDirectory && <button className="tool-button" onClick={() => onLibraryChange(true)}>恢复默认</button>}
                  <button className="tool-button" onClick={() => onLibraryChange()}>更改位置…</button>
                </div>
              </Row>
              <Row label="本机文件显示条数" keywords="最近打开 最近记录" detail="文件和文件夹合计，最多显示 500 条。">
                <input className="setting-count" type="number" min={1} max={recentFilesLimit} aria-label="本机文件显示条数"
                  key={preferences.recentLimit} defaultValue={preferences.recentLimit}
                  onBlur={event => {
                    const input = event.currentTarget
                    const value = input.valueAsNumber
                    if (!Number.isFinite(value)) { input.value = String(preferences.recentLimit); return }
                    const recentLimit = Math.min(recentFilesLimit, Math.max(1, Math.round(value)))
                    input.value = String(recentLimit)
                    if (recentLimit !== preferences.recentLimit) onChange({ recentLimit })
                  }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
              </Row>
            </Group>
            <Group title="附件">
              <Row label="显示附件目录" detail="在文件树中显示文档附件文件夹。">
                <button className="switch" type="button" role="switch" aria-label="显示附件目录" aria-checked={preferences.showAttachmentDirectories}
                  onClick={() => onChange({ showAttachmentDirectories: !preferences.showAttachmentDirectories })} />
              </Row>
              <Row label="附件目录" keywords="附件文件夹名称 相对路径 固定附件目录" detail={preferences.attachmentMode === 'fixed' ? preferences.attachmentDirectory : '相对路径以当前文档所在目录为基准。'}>
                <Choices value={preferences.attachmentMode} choices={ [['relative', '相对路径'], ['fixed', '固定目录']] }
                  onChange={mode => {
                    if (mode === preferences.attachmentMode) return
                    if (mode === 'fixed' && !preferences.attachmentDirectory) onStorageChange('attachments')
                    else onChange({ attachmentMode: mode })
                  }} />
              </Row>
              {preferences.attachmentMode === 'relative' ? <Row label="附件文件夹名称" detail="默认为 assets。">
                <input aria-label="附件文件夹名称" className="setting-folder" key={preferences.attachmentFolder} defaultValue={preferences.attachmentFolder}
                  maxLength={120} onBlur={event => {
                    const input = event.currentTarget
                    const name = attachmentFolderName(input.value) ?? preferences.attachmentFolder
                    input.value = name
                    if (name !== preferences.attachmentFolder) onChange({ attachmentFolder: name })
                  }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
              </Row> : <Row label="固定附件目录" detail={preferences.attachmentDirectory}>
                <div className="setting-actions">
                  <button className="tool-button" onClick={() => onOpenStorage('attachments')}>显示文件夹</button>
                  <button className="tool-button" onClick={() => onStorageChange('attachments')}>更改位置…</button>
                </div>
              </Row>}
            </Group>
            <Group title="思维导图">
              <Row label="思维导图贴纸目录" detail={preferences.stickerDirectory ?? defaultStickerDirectory}>
                <div className="setting-actions">
                  <button className="tool-button" onClick={() => onOpenStorage('stickers')}>显示文件夹</button>
                  {preferences.stickerDirectory && <button className="tool-button" onClick={() => onStorageChange('stickers', true)}>恢复默认</button>}
                  <button className="tool-button" onClick={() => onStorageChange('stickers')}>更改位置…</button>
                </div>
              </Row>
            </Group>
            <Group title="每日小记">
              <Row label="自动清理空小记" keywords="空小记清理天数 日记 日志" detail="将最近几天的空小记移到系统回收站，保留今天和草稿。">
                <button className="switch" role="switch" aria-label="自动清理空小记" aria-checked={preferences.journalCleanup}
                  onClick={() => onChange({ journalCleanup: !preferences.journalCleanup })} />
              </Row>
              {preferences.journalCleanup && <Row label="空小记清理天数" detail="从昨天往前计算，范围 1–365 天。">
                <input key={preferences.journalCleanupDays} type="number" className="setting-count" aria-label="空小记清理天数"
                  {...journalCleanupRange} defaultValue={preferences.journalCleanupDays} onKeyDown={event => {
                    if (event.key === 'Enter') event.currentTarget.blur()
                  }} onBlur={event => {
                    const input = event.currentTarget
                    const count = input.valueAsNumber
                    const days = Number.isFinite(count) ? Math.min(journalCleanupRange.max, Math.max(journalCleanupRange.min, Math.round(count))) : preferences.journalCleanupDays
                    input.value = String(days)
                    if (days !== preferences.journalCleanupDays) onChange({ journalCleanupDays: days })
                  }} />
              </Row>}
            </Group>
          </>}
          {page === '应用更新' && <>
            <Group title="版本状态">
              <Row label="软件更新" keywords="检查更新 下载更新 版本" detail={updateProgress?.state === 'ready' ? release?.update?.version + ' 已下载'
                : installing ? '正在准备安装…' : release?.update ? '可下载 ' + release.update.version
                : release ? '已是当前发布渠道的最新版本。' : undefined}>
                <div className="setting-actions">
                  <button className="tool-button" disabled={checking || downloading || installing} onClick={onCheckUpdates}>{checking ? '正在检查…' : '检查更新'}</button>
                  {release?.update?.canDownload && !downloading && !installing &&
                    (updateProgress?.state === 'ready'
                      ? <button className="tool-button" onClick={onInstallUpdate}>重启并安装</button>
                      : <button className="tool-button" onClick={onDownloadUpdate}>{updateProgress?.state === 'error' ? '重新下载' : '下载更新'}</button>)}
                  {release?.update && <button className="tool-button" onClick={() => onOpenRelease(release.update!.url)}>打开发布页</button>}
                </div>
              </Row>
              {updateProgress?.state === 'downloading' && <div className="update-progress">
                <progress aria-label="更新下载进度" max={updateProgress.total} value={updateProgress.received} />
                <span>{Math.floor(100 * updateProgress.received / updateProgress.total)}%</span>
              </div>}
              {updateProgress?.state === 'error' && <p className="update-progress" role="alert">{updateProgress.message}</p>}
            </Group>
            <Group title="自动更新">
              <Row label="自动检查更新" detail="启动时检查 GitHub 发布版本，运行期间每小时检查一次。">
                <button className="switch" role="switch" aria-label="自动检查更新" aria-checked={preferences.autoCheckUpdates}
                  onClick={() => onChange({ autoCheckUpdates: !preferences.autoCheckUpdates, ...(preferences.autoCheckUpdates ? { autoDownloadUpdates: false } : {}) })} />
              </Row>
              <Row label="自动下载更新" detail="发现新版本后在后台下载，保存文档后可重启安装。">
                <button className="switch" role="switch" aria-label="自动下载更新" aria-checked={preferences.autoDownloadUpdates}
                  onClick={() => onChange({ autoDownloadUpdates: !preferences.autoDownloadUpdates,
                    ...(!preferences.autoDownloadUpdates ? { autoCheckUpdates: true } : {}) })} />
              </Row>
            </Group>
            {(!query || matches(query, '应用更新 更新代理 HTTP 网络 代理地址')) && <Group title="更新代理">
              <UpdateProxySettings proxy={updateProxy} save={onSaveUpdateProxy} disabled={checking || downloading || installing} />
            </Group>}
          </>}
          {page === '关于' && <Group title="应用信息">
            <Row label="Ymd" keywords="版本号" detail={version ? '当前版本 ' + version : '本地 Markdown 与 Excalidraw 编辑器。'} />
            <Row label="源代码"><div className="setting-actions">
              <button className="tool-button" onClick={() => onOpenRelease('https://github.com/junyi-deep/Ymd')}>在 GitHub 查看</button>
            </div></Row>
          </Group>}
        </>}</>}
          </section>
        </SettingSearch.Provider>)}
        {query && <p className="settings-search-empty" role="status">没有找到匹配的设置。</p>}
      </div>
    </div>
  </>
}
