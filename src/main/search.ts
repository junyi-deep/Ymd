import { spawn } from 'node:child_process'
import { lstat, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileKind } from './files'
import type { Entry, SearchHit } from '../shared/contracts'

const limit = 100
const fileSizeLimit = 8 * 1024 * 1024
const rgArgs = ['--no-config', '--no-ignore', '--null', '--threads=2', '--glob-case-insensitive',
  '-g', '*.md', '-g', '*.excalidraw', '-g', '!node_modules/**', '-g', '!**/node_modules/**']
const fold = (text: string) => text.toLowerCase()
const pathKey = process.platform === 'win32' ? fold : (text: string) => text

// --files emits path\0. Content search emits path\0lineNumber:line\n.
// Keep filenames with newlines intact. JSON mode can expand a single line into
// millions of submatches even with --max-count=1, blocking the main process.
function runRipgrep(binary: string, cwd: string, signal: AbortSignal, args: string[],
  accept: (file: string, line?: Buffer) => void) {
  if (signal.aborted) return Promise.resolve()
  const content = args[0] !== '--files'
  return new Promise<void>((resolve, reject) => {
    const child = spawn(binary, [...rgArgs, ...args], { cwd, signal, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    let name: string | undefined
    let partial: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => {
      let start = 0
      while (start < chunk.length && !signal.aborted) {
        const end = chunk.indexOf(name === undefined ? 0 : 10, start)
        if (end < 0) { partial.push(chunk.subarray(start)); return }
        const tail = chunk.subarray(start, end)
        const data = partial.length ? Buffer.concat([...partial, tail]) : tail
        partial = []
        start = end + 1
        if (name !== undefined) { accept(name, data); name = undefined }
        else if (content) name = data.toString()
        else accept(data.toString())
      }
    })
    child.on('error', (error: NodeJS.ErrnoException) => {
      if (signal.aborted) resolve()
      else if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
        // A removable workspace can disappear between authorization and spawn.
        void stat(cwd).then(info => info.isDirectory() ? reject(error) : resolve(), () => resolve())
      } else reject(error)
    })
    child.on('close', code => {
      // Exit 2 also covers a directory with an unreadable descendant.
      if (signal.aborted || code === 0 || code === 1 || code === 2) resolve()
      else reject(new Error('无法完成文档搜索。'))
    })
  })
}

function withFilePath(root: Entry, name: string): SearchHit | undefined {
  const file = path.resolve(root.path, name)
  const relative = path.relative(root.path, file)
  const fileName = path.basename(file)
  const kind = fileKind(fileName)
  if (!kind || !relative || path.isAbsolute(relative) || relative.split(path.sep).some(part => part.startsWith('.'))) return
  return { path: file, name: fileName, kind, location: path.join(root.name, path.dirname(relative)) }
}

// A recent file can also be present in one or more open folders. Keep explicit
// roots below ignored directories, since a parent search will not visit them.
function uniqueRoots(roots: Entry[]) {
  const folders = new Set(roots.filter(entry => entry.kind === 'directory').map(entry => pathKey(entry.path)))
  return roots.filter(entry => {
    let current = entry.path
    while (true) {
      const parent = path.dirname(current)
      const name = path.basename(current)
      if (current === parent || name.startsWith('.') || fold(name) === 'node_modules') return true
      if (folders.has(pathKey(parent))) return false
      current = parent
    }
  })
}

function snippet(line: string, query: string) {
  const offset = Math.max(0, fold(line).indexOf(query))
  const from = Math.max(0, offset - 24)
  const to = Math.min(line.length, Math.max(offset + query.length + 75, from + 135))
  // Copy the excerpt so a small result cannot retain an entire multi-MB line.
  const text = Buffer.from(line.slice(from, to).trim()).toString()
  return (from ? '…' : '') + text + (to < line.length ? '…' : '')
}

export async function searchRoots(binary: string, roots: Entry[], query: string, signal: AbortSignal) {
  const needle = fold(query)
  const names = new Map<string, SearchHit>()
  const bodies = new Map<string, SearchHit>()
  const namesDone = new AbortController()
  const bodiesDone = new AbortController()
  const byName = AbortSignal.any([signal, namesDone.signal])
  const byContent = AbortSignal.any([signal, bodiesDone.signal])
  const tasks: (() => Promise<void>)[] = []

  function addName(entry?: SearchHit) {
    if (!entry || byName.aborted || !fold(entry.name).includes(needle)) return
    names.set(entry.path, entry)
    if (names.size === limit) namesDone.abort()
  }

  function searchContent(targets: string[], lookup: (file: string) => SearchHit | undefined, cwd: string) {
    return runRipgrep(binary, cwd, byContent, [
      '-g', '!*.excalidraw', '--no-heading', '--color=never', '--with-filename', '--line-number',
      '--fixed-strings', '--ignore-case', '--max-count=1', '--max-filesize=' + fileSizeLimit, '--', query, ...targets,
    ], (name, record) => {
      const entry = lookup(name)
      if (!record || !entry || entry.kind !== 'markdown') return
      const colon = record.indexOf(58)
      if (colon < 1) return
      const line = Number(record.toString('ascii', 0, colon))
      if (!Number.isSafeInteger(line) || line < 1) return
      bodies.set(entry.path, { ...entry, snippet: snippet(record.toString('utf8', colon + 1), needle), line })
      if (bodies.size === limit) bodiesDone.abort()
    })
  }

  // Explicit files bypass ripgrep's --max-filesize. Check them in bounded
  // batches and pass only the authorized paths, never the whole parent folder.
  function standaloneBatch(entries: SearchHit[]) {
    tasks.push(async () => {
      if (byContent.aborted) return
      const eligible = await Promise.all(entries.map(async entry => {
        const info = await lstat(entry.path).catch(() => null)
        return info?.isFile() && info.size <= fileSizeLimit ? entry : undefined
      }))
      const files = new Map(eligible.flatMap(entry => entry ? [[entry.path, entry] as const] : []))
      if (files.size) await searchContent([...files.keys()], file => files.get(path.normalize(file)), path.dirname(binary))
    })
  }

  let batch: SearchHit[] = []
  let length = 0
  for (const entry of uniqueRoots(roots)) {
    if (entry.kind === 'directory') {
      tasks.push(() => runRipgrep(binary, entry.path, byName, ['--files', '.'], file => {
        if (fold(path.basename(file)).includes(needle)) addName(withFilePath(entry, file))
      }))
      tasks.push(() => searchContent(['.'], file => withFilePath(entry, file), entry.path))
    } else {
      const hit = { ...entry, kind: entry.kind, location: path.basename(path.dirname(entry.path)) }
      addName(hit)
      if (entry.kind === 'drawing') continue
      // Stay well below Windows' command-line limit, including quoting.
      if (batch.length && (length + entry.path.length > 24000 || batch.length >= 64)) {
        standaloneBatch(batch)
        batch = []
        length = 0
      }
      batch.push(hit)
      length += entry.path.length + 3
    }
  }
  if (batch.length) standaloneBatch(batch)

  let next = 0
  try {
    await Promise.all(Array.from({ length: Math.min(4, tasks.length) }, async () => {
      while (next < tasks.length && (!byName.aborted || !byContent.aborted)) await tasks[next++]()
    }))
  } finally {
    namesDone.abort()
    bodiesDone.abort()
  }
  if (signal.aborted) return []
  const hits = [...names.values()].map(hit => bodies.get(hit.path) ?? hit)
    .concat([...bodies.values()].filter(hit => !names.has(hit.path))).slice(0, limit)
  return Promise.all(hits.map(async hit => {
    const info = await stat(hit.path).catch(() => undefined)
    return { ...hit, created: info && info.birthtimeMs > 0 ? info.birthtimeMs : undefined, modified: info?.mtimeMs }
  }))
}
