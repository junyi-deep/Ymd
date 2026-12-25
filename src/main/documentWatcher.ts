import { watch, type FSWatcher } from 'node:fs'
import path from 'node:path'

const nameKey = (name: string) => process.platform === 'win32' ? name.toLowerCase() : name
type Directory = { files: Map<string, Set<string>>; watcher?: FSWatcher }

export class DocumentWatcher {
  private readonly subscriptions = new Map<number, Set<string>>()
  private readonly directories = new Map<string, Directory>()
  private readonly timers = new Map<string, NodeJS.Timeout>()

  constructor(private readonly notify: (window: number, file: string) => void) {}

  set(window: number, files: Iterable<string>) {
    this.subscriptions.set(window, new Set(files))
    this.reconcile()
  }

  remove(window: number) {
    this.subscriptions.delete(window)
    this.reconcile()
  }

  changed(file: string) {
    clearTimeout(this.timers.get(file))
    this.timers.set(file, setTimeout(() => {
      this.timers.delete(file)
      for (const [window, files] of this.subscriptions) if (files.has(file)) this.notify(window, file)
    }, 330))
  }

  private reconcile() {
    const next = new Map<string, Directory['files']>()
    for (const files of this.subscriptions.values()) for (const file of files) {
      const parent = path.dirname(file)
      let names = next.get(parent)
      if (!names) next.set(parent, names = new Map())
      const key = nameKey(path.basename(file))
      let targets = names.get(key)
      if (!targets) names.set(key, targets = new Set())
      targets.add(file)
    }
    for (const [file, timer] of this.timers) {
      if (next.get(path.dirname(file))?.get(nameKey(path.basename(file)))?.has(file)) continue
      clearTimeout(timer)
      this.timers.delete(file)
    }
    for (const [parent, directory] of this.directories) if (!next.has(parent)) {
      directory.watcher?.close()
      this.directories.delete(parent)
    }
    for (const [parent, files] of next) {
      let directory = this.directories.get(parent)
      if (!directory) this.directories.set(parent, directory = { files })
      directory.files = files
      if (directory.watcher) continue
      try {
        const current = directory
        current.watcher = watch(parent, { persistent: false }, (_, name) => {
          if (!name) {
            for (const files of current.files.values()) for (const file of files) this.changed(file)
            return
          }
          const matches = current.files.get(nameKey(name))
          if (matches) for (const file of matches) this.changed(file)
        })
        current.watcher.on('error', () => {
          current.watcher?.close()
          current.watcher = undefined
        })
      } catch {
        // A focus refresh still works on a filesystem where watching is unavailable.
      }
    }
  }
}
