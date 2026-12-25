import { useEffect, useRef } from 'react'
import type { useDocuments } from './documents'

type Sessions = ReturnType<typeof useDocuments>

// File watches follow session membership. Typing and switching modes must not
// resubscribe the window or trigger reads of unrelated documents.
export function useDocumentSync(sessions: Sessions, autoSave: boolean, flushIfActive: (path: string) => void, report: (error: unknown) => void) {
  const refresh = useRef<(path?: string) => void>(() => {})
  const watched = useRef(new Set<string>())
  const paths = sessions.documents.map(item => item.path).join('\0')
  const timers = useRef(new Map<string, { text: string; version: string; timer: number }>())

  refresh.current = path => {
    for (const item of sessions.latest.current) {
      if (path && item.path !== path) continue
      void sessions.refresh(item.path, () => flushIfActive(item.path)).catch(error => { if (path) report(error) })
      if (path) break
    }
  }

  useEffect(() => {
    const onFocus = () => {
      void window.desktop.watchDocuments(sessions.latest.current.map(item => item.path)).catch(report)
      refresh.current()
    }
    const unsubscribe = window.desktop.onDocumentChanged(path => refresh.current(path))
    window.addEventListener('focus', onFocus)
    return () => {
      unsubscribe()
      window.removeEventListener('focus', onFocus)
      for (const pending of timers.current.values()) window.clearTimeout(pending.timer)
    }
  }, [])

  useEffect(() => {
    const next = new Set(paths ? paths.split('\0') : [])
    let current = true
    void window.desktop.watchDocuments([...next]).then(() => {
      if (!current) return
      // Close the gap between reading a new file and adding its watch.
      for (const path of next) if (!watched.current.has(path)) refresh.current(path)
      watched.current = next
    }).catch(report)
    return () => { current = false }
  }, [paths])

  useEffect(() => {
    const pending = timers.current
    const documents = new Map(sessions.documents.map(item => [item.path, item]))
    for (const [path, task] of pending) {
      const item = documents.get(path)
      if (!autoSave || !item || item.conflict || item.text === item.saved || item.text !== task.text || item.version !== task.version) {
        window.clearTimeout(task.timer)
        pending.delete(path)
      }
    }
    if (!autoSave) return
    for (const { path, text, saved, conflict, version } of documents.values()) {
      if (conflict || text === saved || pending.has(path)) continue
      const timer = window.setTimeout(() => {
        pending.delete(path)
        void sessions.save(path).catch(report)
      }, 1000)
      pending.set(path, { text, version, timer })
    }
  }, [sessions.documents, autoSave])
}
