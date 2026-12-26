import { readFile, rename, writeFile } from 'node:fs/promises'

// A missing file is a first run. An unreadable or malformed file may still
// contain valuable records, so never replace it with this launch's new items.
// Recent files and document history have independent write permissions.
export class WorkspaceRecords<T> {
  private writable = false

  constructor(private readonly file: string, private readonly valid: (entry: T) => boolean) {}

  async load(): Promise<T[] | undefined> {
    try {
      const parsed: T[] = JSON.parse(await readFile(this.file, 'utf8'))
      if (!Array.isArray(parsed)) throw new Error('记录列表格式错误。')
      const valid = parsed.filter(this.valid)
      this.writable = valid.length === parsed.length
      if (!this.writable) console.warn('部分记录无效，本次仅在内存中更新。', this.file)
      return valid
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        this.writable = true
        return undefined
      }
      console.warn('无法读取记录，本次仅在内存中更新。', this.file, error)
      return []
    }
  }

  protect() { this.writable = false }

  async save(entries: T[]) {
    if (!this.writable) return
    await writeFile(this.file + '.tmp', JSON.stringify(entries), { flush: true })
    await rename(this.file + '.tmp', this.file)
  }
}
