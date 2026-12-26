import { createHash, randomUUID } from 'node:crypto'
import { cp, lstat, mkdir, link, open, unlink, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { markdownImageExtension, markdownImageExtensions, markdownImageLimits } from '../shared/contracts'
import type { DocumentFile, Entry, FileKind, MarkdownImageAttachment, MarkdownImageUpload } from '../shared/contracts'

function checkImageSizes(sizes: number[]) {
  if (sizes.some(size => size <= 0 || size > markdownImageLimits.fileBytes)) throw new Error('单张图片必须小于或等于 15 MB。')
  if (sizes.reduce((total, size) => total + size, 0) > markdownImageLimits.batchBytes) throw new Error('一次最多导入 60 MB 的图片。')
}

function checkImageCount(images: unknown[]) {
  if (!Array.isArray(images) || images.length > markdownImageLimits.count) throw new Error('一次最多导入 20 张图片。')
}

function matchesImageFormat(data: Buffer, type: string) {
  switch (type) {
    case 'image/png': return data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    case 'image/jpeg': return data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff
    case 'image/gif': return /^GIF8[79]a$/.test(data.toString('ascii', 0, 6))
    case 'image/webp': return data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP'
    case 'image/bmp': return data.toString('ascii', 0, 2) === 'BM'
    case 'image/avif': {
      if (data.length < 16 || data.toString('ascii', 4, 8) !== 'ftyp') return false
      const end = Math.min(data.readUInt32BE(0), data.length, 128)
      for (let position = 8; position + 4 <= end; position += 4) {
        if (position !== 12 && /^avi[fs]$/.test(data.toString('ascii', position, position + 4))) return true
      }
      return false
    }
    default: return false
  }
}

export const fileKind = (name: string): FileKind | undefined => {
  const extension = path.extname(name).toLowerCase()
  if (extension === '.md') return 'markdown'
  if (extension === '.excalidraw') return 'drawing'
}

const versionOf = (data: Buffer) => createHash('sha256').update(data).digest('hex')
export const compareFileNames = new Intl.Collator(undefined, { numeric: true }).compare
export const entryMetadata = ({ path, name, kind, lastOpened }: Entry): Entry => ({ path, name, kind, lastOpened })
const directoryEntry = (file: string): Entry => ({ path: file, name: path.basename(file) || file, kind: 'directory' })
export const containsPath = (directory: string, file: string) => {
  const relative = path.relative(directory, file)
  return !path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..'
}
function validName(name: string) {
  const title = typeof name === 'string' ? name.trim() : ''
  if (!title || title.startsWith('.') || /[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(title) ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(title)) throw new Error('请输入有效的名称。')
  return title
}

export class Files {
  private roots = new Set<string>()
  private singles = new Set<string>()
  private restoring?: { entry: Entry; ready: Promise<Entry> }
  private writes = new Map<string, Promise<unknown>>()
  private renameSortNames = new Map<string, Map<string, string>>()
  attachmentFolder = 'assets'
  attachmentFolders = new Set(['assets'])
  showAttachmentDirectories = false
  hiddenStorageDirectories = new Set<string>()
  attachmentDirectory?: string
  attachmentDirectories: string[] = []

  async library(directory: string) {
    await mkdir(directory, { recursive: true })
    return this.authorizeDirectory(directory)
  }

  // A saved network path can be slow to resolve. Its label may be displayed
  // immediately, but only grant access after the usual canonical path checks.
  restoreLibrary(directory: string, fallback: string) {
    const entry = directoryEntry(directory)
    const ready = this.authorizeDirectory(directory).catch(() => this.library(fallback))
      .finally(() => { this.restoring = undefined })
    this.restoring = { entry, ready }
    return this.restoring
  }

  async authorizeDirectory(directory: string) {
    const canonical = await realpath(directory)
    if (!(await stat(canonical)).isDirectory()) throw new Error('所选路径不是目录。')
    this.roots.add(canonical)
    return directoryEntry(canonical)
  }

  async authorizeFileEntry(file: string): Promise<Entry> {
    const canonical = await realpath(file)
    const kind = fileKind(canonical)
    if (!kind || !(await stat(canonical)).isFile()) throw new Error('请打开 Markdown 或 Excalidraw 文件。')
    this.singles.add(canonical)
    return { path: canonical, name: path.basename(canonical), kind }
  }

  async authorizeFile(file: string) {
    const entry = await this.authorizeFileEntry(file)
    return this.read(entry.path)
  }

  retainRoots(entries: Entry[]) {
    this.roots = new Set(entries.map(entry => entry.path))
  }

  private async resolve(file: string, directory = false) {
    if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error('路径无效。')
    if (this.restoring && !this.singles.has(file) && containsPath(this.restoring.entry.path, file)) {
      await this.restoring.ready
    }
    const canonical = await realpath(file)
    if ((directory || !this.singles.has(canonical)) && !this.roots.has(canonical)) {
      const withinRoot = [...this.roots].some(root => {
        const relative = path.relative(root, canonical)
        return !path.isAbsolute(relative) && relative.split(path.sep).every(part => !part.startsWith('.'))
      })
      if (!withinRoot) throw new Error('请先打开此文件或目录。')
    }
    const info = await lstat(file)
    if (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile())) throw new Error('文件已移动或类型已变化。')
    if (canonical !== file && await realpath(path.dirname(file)) !== path.dirname(file)) throw new Error('目录路径已变化，请重新打开。')
    return canonical
  }

  async list(directory: string): Promise<Entry[]> {
    const root = await this.resolve(directory, true)
    const entries: Entry[] = []
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const location = path.join(root, entry.name)
      if (entry.isDirectory() && (this.hiddenStorageDirectories.has(location) ||
        !this.showAttachmentDirectories && this.isAttachmentDirectory(location, entry.name))) continue
      const kind = entry.isDirectory() ? 'directory' : entry.isFile() ? fileKind(entry.name) : undefined
      if (kind) entries.push({ kind, path: location, name: entry.name })
    }
    const aliases = this.renameSortNames.get(root)
    if (aliases) {
      const paths = new Set(entries.map(entry => entry.path))
      for (const file of aliases.keys()) if (!paths.has(file)) aliases.delete(file)
      if (!aliases.size) this.renameSortNames.delete(root)
    }
    return entries.sort((a, b) => Number(b.kind === 'directory') - Number(a.kind === 'directory') ||
      compareFileNames(aliases?.get(a.path) ?? a.name, aliases?.get(b.path) ?? b.name))
  }

  isAttachmentDirectory(directory: string, name = path.basename(directory)) {
    return this.attachmentFolders.has(name.toLowerCase()) ||
      this.attachmentDirectories.some(registered => path.relative(registered, directory) === '')
  }

  read(file: string, keepAccess?: boolean): Promise<DocumentFile>
  read(file: string, keepAccess: boolean, knownVersion: string | undefined): Promise<DocumentFile | 'unchanged'>
  async read(file: string, keepAccess = false, knownVersion?: string): Promise<DocumentFile | 'unchanged'> {
    const canonical = await this.resolve(file)
    const kind = fileKind(canonical)
    if (!kind) throw new Error('文件类型不受支持。')
    const data = await readFile(canonical)
    // Compare actual bytes even if another editor preserved the size and mtime.
    // Unchanged files do not need UTF-8 decoding or a full IPC transfer.
    const version = versionOf(data)
    if (version === knownVersion) {
      if (keepAccess) this.singles.add(canonical)
      return 'unchanged'
    }
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
    } catch {
      throw new Error('文件不是有效的 UTF-8 文本。')
    }
    if (keepAccess) this.singles.add(canonical)
    const info = await stat(canonical)
    return { path: canonical, name: path.basename(canonical), kind, text, version,
      created: info.birthtimeMs > 0 ? info.birthtimeMs : undefined, modified: info.mtimeMs }
  }

  async create(directory: string, kind: FileKind) {
    const root = await this.resolve(directory, true)
    if (kind !== 'markdown' && kind !== 'drawing') throw new Error('文件类型不受支持。')
    const extension = kind === 'markdown' ? '.md' : '.excalidraw'
    const label = kind === 'markdown' ? '未命名' : '未命名绘图'
    const contents = kind === 'markdown' ? '' : JSON.stringify({ type: 'excalidraw', version: 2, elements: [], appState: {}, files: {} }, null, 2)
    return this.writeNew(root, label, extension, contents)
  }

  async createFolder(directory: string) {
    const root = await this.resolve(directory, true)
    for (let count = 1; ; count++) {
      const folder = path.join(root, '未命名文件夹' + (count === 1 ? '' : ' ' + count))
      try {
        await mkdir(folder)
        return directoryEntry(folder)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
  }

  async createImportedMarkdown(directory: string, name: string, text: string) {
    if (typeof name !== 'string' || typeof text !== 'string' || text.length > 4 * 1024 * 1024) {
      throw new Error('导入的 Markdown 文档无效或过大。')
    }
    const root = await this.resolve(directory, true)
    const cleaned = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().replace(/^\.+/, '').slice(0, 80).replace(/[. ]+$/, '')
    const label = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(cleaned) ? '_' + cleaned : cleaned
    return this.writeNew(root, label || '导入的思维导图', '.md', text)
  }

  private async writeNew(directory: string, label: string, extension: string, text: string) {
    for (let count = 1; ; count++) {
      const file = path.join(directory, label + (count === 1 ? '' : ` ${count}`) + extension)
      try {
        await writeFile(file, text, { flag: 'wx', flush: true })
        // Grant access only to the newly created file, including a sibling
        // duplicate of a standalone file outside any open folder.
        this.singles.add(file)
        return this.read(file, true)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
  }

  async importImageFiles(file: string, images: string[]) {
    checkImageCount(images)
    const sizes = await Promise.all(images.map(async image => {
      if (!markdownImageExtension(image)) throw new Error('请选择受支持的图片。')
      const info = await stat(image)
      if (!info.isFile()) throw new Error('请选择图片文件。')
      return info.size
    }))
    checkImageSizes(sizes)
    const input = await Promise.all(images.map(async image => ({ name: path.basename(image), type: '', data: await readFile(image) })))
    return this.storeImages(file, input)
  }

  async importImageBytes(file: string, images: MarkdownImageUpload[]) {
    checkImageCount(images)
    if (images.some(image => !image || typeof image.name !== 'string' || image.name.length > 1024 ||
        typeof image.type !== 'string' || image.type.length > 80 || !(image.data instanceof ArrayBuffer))) {
      throw new Error('图片数据无效。')
    }
    return this.storeImages(file, images.map(image => ({ ...image, data: Buffer.from(image.data) })))
  }

  private async storeImages(file: string, images: { name: string; type: string; data: Buffer }[]): Promise<MarkdownImageAttachment[]> {
    const original = await this.authorizedFile(file)
    if (fileKind(original) !== 'markdown') throw new Error('请先打开 Markdown 文件。')
    if (!images.length) return []
    checkImageSizes(images.map(image => image.data.length))
    const valid = images.map(image => {
      const extension = markdownImageExtension(image.name, image.type)
      if (!extension || !matchesImageFormat(image.data, markdownImageExtensions[extension])) {
        throw new Error('无法读取图片，或图片格式与扩展名不一致。')
      }
      return { ...image, extension }
    })
    const fixed = this.attachmentDirectory
    const directory = fixed ?? path.join(path.dirname(original), this.attachmentFolder)
    if (!fixed) await mkdir(directory, { recursive: true })
    const info = await lstat(directory)
    if (!info.isDirectory() || await realpath(directory) !== directory) throw new Error('附件目录无效。')
    const paths: string[] = []
    const attachments: MarkdownImageAttachment[] = []
    try {
      for (const { name, data, extension } of valid) {
        const basename = randomUUID() + '.' + extension
        const target = path.join(directory, basename)
        const handle = await open(target, 'wx')
        paths.push(target)
        try {
          await handle.writeFile(data)
          await handle.sync()
        } finally {
          await handle.close()
        }
        const label = path.parse(name).name.slice(0, 140).trim()
        const relative = path.relative(path.dirname(original), target)
        const source = path.isAbsolute(relative) ? pathToFileURL(target).href
          : relative.split(path.sep).map(encodeURIComponent).join('/')
        attachments.push({ label: label || '图像', source })
      }
      return attachments
    } catch (error) {
      await Promise.allSettled(paths.map(target => unlink(target)))
      throw error
    }
  }

  async readImage(file: string, source: string) {
    const parent = path.dirname(await this.authorizedFile(file))
    if (!source || source.length > 2048) return null
    let target: string
    if (source.startsWith('file:///')) target = fileURLToPath(source)
    else {
      const decoded = decodeURIComponent(source)
      if (/[:\\\x00]/.test(decoded) || path.isAbsolute(decoded)) return null
      target = path.resolve(parent, decoded)
    }
    const canonical = await realpath(target).catch(() => null)
    if (!canonical) return null
    const relative = path.relative(parent, canonical)
    const underParent = relative && !path.isAbsolute(relative) && relative.split(path.sep).every(part => !part.startsWith('.'))
    if (!underParent && !this.attachmentDirectories.some(directory => containsPath(directory, canonical))) {
      const authorized = await this.resolve(canonical).catch(() => null)
      if (!authorized) return null
    }
    return this.imageData(canonical)
  }

  async imageData(canonical: string) {
    const extension = markdownImageExtension(canonical)
    const mime = extension && markdownImageExtensions[extension]
    const info = mime && await stat(canonical).catch(() => null)
    if (!info || !info.isFile() || info.size > markdownImageLimits.fileBytes) return null
    const data = await readFile(canonical)
    return data.length <= markdownImageLimits.fileBytes ? `data:${mime};base64,${data.toString('base64')}` : null
  }

  async importStickers(directory: string, sources: string[]) {
    checkImageCount(sources)
    const contents = await Promise.all(sources.map(async source => {
      const extension = markdownImageExtension(source)
      const info = await stat(source)
      if (!extension || !info.isFile()) throw new Error('请选择受支持的图片。')
      checkImageSizes([info.size])
      const bytes = await readFile(source)
      if (!matchesImageFormat(bytes, markdownImageExtensions[extension])) throw new Error('贴纸图片格式无效。')
      return { extension, name: path.parse(source).name.replace(/^\.+/, '') || '贴纸', bytes }
    }))
    checkImageSizes(contents.map(item => item.bytes.length))
    const created: string[] = []
    try {
      for (const { extension, name, bytes } of contents) {
        for (let index = 1; ; index++) {
          const file = path.join(directory, name + (index === 1 ? '' : ' ' + index) + '.' + extension)
          try {
            await writeFile(file, bytes, { flag: 'wx', flush: true })
            created.push(file)
            break
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
          }
        }
      }
    } catch (error) {
      await Promise.allSettled(created.map(file => unlink(file)))
      throw error
    }
  }

  async duplicate(file: string, directory: string | undefined, text: string, keepName = false) {
    const original = await this.authorizedFile(file)
    const target = directory === undefined ? path.dirname(original) : await this.resolve(directory, true)
    const extension = path.extname(original)
    return this.writeNew(target, path.basename(original, extension) + (keepName ? '' : ' 副本'), extension, text)
  }

  move(file: string, directory: string, version: string) {
    return this.modify(file, async () => {
      const original = await this.authorizedFile(file)
      const target = await this.resolve(directory, true)
      return this.relocate(original, path.join(target, path.basename(original)), version)
    })
  }

  renameDocument(file: string, name: string, version: string) {
    return this.modify(file, async () => {
      const original = await this.authorizedFile(file)
      const title = validName(name)
      const extension = path.extname(original)
      const target = title.toLowerCase().endsWith(extension.toLowerCase()) ? title : title + extension
      const directory = path.dirname(original)
      const renamed = await this.relocate(original, path.join(directory, target), version)
      if (renamed.path !== original) {
        const aliases = this.renameSortNames.get(directory) ?? new Map<string, string>()
        const sortName = aliases.get(original) ?? path.basename(original)
        aliases.delete(original)
        aliases.set(renamed.path, sortName)
        this.renameSortNames.set(directory, aliases)
      }
      return renamed
    })
  }

  trashDocument(file: string, version: string | undefined, trash: (canonical: string) => Promise<void>) {
    return this.modify(file, async () => {
      const canonical = await this.authorizedFile(file)
      if (version !== undefined && versionOf(await readFile(canonical)) !== version) {
        throw new Error('磁盘上的文件已变化，请重新载入后删除。')
      }
      await trash(canonical)
      return canonical
    })
  }

  async copyDirectory(directory: string, into?: string) {
    const source = await this.authorizedDirectory(directory)
    const parent = into === undefined ? path.dirname(source) : await this.authorizedDirectory(into)
    if (containsPath(source, parent)) throw new Error('不能把文件夹复制到其自身或子文件夹。')
    const staging = path.join(parent, '.ymd-copy-' + randomUUID())
    try {
      await cp(source, staging, { recursive: true, force: false, errorOnExist: true, verbatimSymlinks: true })
      for (let index = 1; ; index++) {
        const dest = path.join(parent, path.basename(source) + (into ? '' : ' 副本') + (index === 1 ? '' : ' ' + index))
        if (await lstat(dest).then(() => true, error => {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
          throw error
        })) continue
        await rename(staging, dest)
        return directoryEntry(dest)
      }
    } finally { await rm(staging, { recursive: true, force: true }) }
  }

  async moveDirectory(directory: string, parent: string, name?: string) {
    const source = await this.authorizedDirectory(directory)
    const absolute = name === undefined ? await this.authorizedDirectory(parent) : path.dirname(source)
    if (containsPath(source, absolute)) throw new Error('不能把文件夹移动到其自身或子文件夹。')
    const destination = path.join(absolute, name === undefined ? path.basename(source) : validName(name))
    if (source === destination) return directoryEntry(source)
    if (await lstat(destination).then(() => true, error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    })) throw new Error('目标位置中已有同名文件或文件夹。')
    await rename(source, destination)
    return directoryEntry(destination)
  }

  private async relocate(original: string, destination: string, version: string) {
    if (original === destination) return this.read(original, true)
    if (versionOf(await readFile(original)) !== version) throw new Error('磁盘上的文件已变化，请重新载入后移动。')
    if (original.toLowerCase() === destination.toLowerCase() &&
      await realpath(destination).catch(() => null) === original) {
      await rename(original, destination)
    } else {
      try {
        await link(original, destination)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'EEXIST') throw new Error('目标目录中已有同名文件。')
        if (code === 'EXDEV' || code === 'ENOTSUP') throw new Error('该目录位于其他磁盘或卷，无法直接移动。')
        throw error
      }
      try {
        await unlink(original)
      } catch (error) {
        await unlink(destination).catch(() => {})
        throw error
      }
    }
    // A standalone file grants access to this file only, not its parent.
    // Carry the grant across the successful move before reading the new path.
    this.singles.delete(original)
    this.singles.add(destination)
    return this.read(destination, true)
  }

  async authorizedFile(file: string) {
    const canonical = await this.resolve(file)
    if (!fileKind(canonical)) throw new Error('文件类型不受支持。')
    return canonical
  }

  authorizedDirectory(directory: string) {
    return this.resolve(directory, true)
  }

  async authorizeMissing(file: string): Promise<DocumentFile> {
    if (!path.isAbsolute(file) || await realpath(path.dirname(file)) !== path.dirname(file)) throw new Error('原目录已移动，无法恢复到原位置。')
    const kind = fileKind(file)
    if (!kind) throw new Error('不支持的恢复文件类型。')
    this.singles.add(file)
    return { path: file, name: path.basename(file), kind, text: '', version: '', modified: 0 }
  }

  // Serialize version checks and mutations on each document across windows.
  // An autosave may otherwise recreate a path between a move and its cleanup.
  private modify<T>(file: string, operation: () => Promise<T>) {
    const key = process.platform === 'win32' ? file.toLowerCase() : file
    const pending = (this.writes.get(key) ?? Promise.resolve()).then(operation, operation)
    this.writes.set(key, pending)
    return pending.finally(() => {
      if (this.writes.get(key) === pending) this.writes.delete(key)
    })
  }

  save(file: string, text: string, version: string | null) {
    return this.modify(file, async () => {
      if (!fileKind(file)) throw new Error('文件类型不受支持。')
      let canonical: string
      try {
        canonical = await this.resolve(file)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        if (version !== null || !this.singles.has(file) || await realpath(path.dirname(file)) !== path.dirname(file)) return { conflict: true } as const
        canonical = file
      }
      const dir = path.dirname(canonical)
      const data = Buffer.from(text)
      const temp = path.join(dir, '.ymd-' + randomUUID())
      try {
        const check = async () => {
          try {
            return versionOf(await readFile(canonical)) === version
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
            throw error
          }
        }
        if (version === null) {
          await writeFile(temp, data, { flag: 'wx', mode: 0o600, flush: true })
          try { await link(temp, canonical) }
          catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') return { conflict: true } as const; throw error }
          return { version: versionOf(data), modified: (await stat(canonical)).mtimeMs }
        }
        if (!await check()) return { conflict: true } as const
        const mode = (await stat(canonical)).mode & 0o777
        await writeFile(temp, data, { flag: 'wx', mode, flush: true })
        if (!await check() || await this.resolve(file) !== canonical) return { conflict: true } as const
        await rename(temp, canonical)
        return {
          version: versionOf(data),
          modified: await stat(canonical).then(info => info.mtimeMs, () => Date.now()),
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { conflict: true } as const
        throw error
      } finally {
        await rm(temp, { force: true })
      }
    })
  }
}
