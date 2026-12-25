import type { DocumentFile } from '../shared/contracts'
import type { Files } from './files'

type Result = DocumentFile | 'unchanged'
type Check = {
  owners: Set<number>
  promise: Promise<Result>
  start: () => void
  cancel: () => void
}

// Focus and filesystem notifications can arrive together for hundreds of open
// documents. Share only queued reads, since a running read may predate a change.
// Manual reload and save never join this queue.
export class DocumentChecks {
  private running = 0
  private waiting = new Map<string, Check>()

  constructor(private readonly files: Files) {}

  check(owner: number, file: string, version: string) {
    if (this.running < 4) return this.read(file, version)
    const key = file + '\0' + version
    const queued = this.waiting.get(key)
    if (queued) {
      queued.owners.add(owner)
      return queued.promise
    }
    let start!: () => void
    let cancel!: () => void
    const promise = new Promise<Result>((resolve, reject) => {
      start = () => resolve(this.read(file, version))
      cancel = () => reject(new Error('文档窗口已关闭。'))
    })
    this.waiting.set(key, { owners: new Set([owner]), promise, start, cancel })
    return promise
  }

  remove(owner: number) {
    for (const [key, queued] of this.waiting) {
      if (queued.owners.delete(owner) && !queued.owners.size) {
        this.waiting.delete(key)
        queued.cancel()
      }
    }
  }

  private async read(file: string, version: string) {
    this.running++
    try { return await this.files.read(file, true, version) }
    finally {
      this.running--
      const next = this.waiting.entries().next().value
      if (next) {
        this.waiting.delete(next[0])
        next[1].start()
      }
    }
  }
}
