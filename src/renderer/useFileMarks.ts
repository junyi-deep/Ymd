import { useEffect, useMemo, useState } from 'react'

interface Marks { pinned: string[]; starred: string[] }
const key = 'ymd.file-marks'

function load(): Marks {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null')
    const paths = (items: unknown) => Array.isArray(items) && items.every(item => typeof item === 'string')
    if (paths(value?.pinned) && paths(value?.starred)) return value
  } catch {}
  return { pinned: [], starred: [] }
}

export function useFileMarks(report: (message: string) => void) {
  const [marks, setMarks] = useState(load)
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === key || event.key === null) setMarks(load())
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])

  return useMemo(() => {
    function update(change: (marks: Marks) => Marks) {
      // Other windows can change the list between rendering and the action.
      const next = change(load())
      try {
        localStorage.setItem(key, JSON.stringify(next))
        setMarks(next)
      } catch { report('无法保存置顶和收藏，请检查本机存储空间。') }
    }
    function remap(paths: ReadonlyMap<string, string | undefined>) {
      const replace = (values: string[]) => [...new Set(values.map(path => paths.has(path) ? paths.get(path) : path)
        .filter((value): value is string => !!value))]
      update(current => ({ pinned: replace(current.pinned), starred: replace(current.starred) }))
    }
    return {
      ...marks,
      toggle(type: keyof Marks, path: string) {
        update(current => ({ ...current, [type]: current[type].includes(path)
          ? current[type].filter(item => item !== path) : [...current[type], path] }))
      },
      remap,
      relocate(oldPath: string, newPath?: string) { remap(new Map([[oldPath, newPath]])) },
    }
  }, [marks, report])
}
