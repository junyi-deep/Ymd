import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ClipboardEvent, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { BetweenHorizontalStart, ChevronRight, Plus } from 'lucide-react'
import { createPortal } from 'react-dom'
import type { DocumentViewPosition } from './viewPosition'
import { renderedSelection } from './outlineTextStyle'
import { OutlineSelectionMenu, type OutlineStyle } from './OutlineSelectionMenu'
import { OutlineDepthControl } from './OutlineDepthControl'
import { markdownPlainText } from './markdownHtml'
import type { Links } from 'marked'
import { markdownPageWidths, type CodeBlockPreferences, type MarkdownPageWidth } from '../../shared/contracts'
import { atVisualBoundary } from './outlineCaret'
import { MediaViewer } from './MediaViewer'
import { mediaPreviewEvent, outlineDiagramEditEvent, type MediaPreview } from './mediaPreview'
import { DocumentRemainder } from './DocumentRemainder'
import { MarkdownMenu } from './MarkdownMenu'
import { OutlineCodeCard } from './OutlineCodeCard'
import { completeCodeFence, outlineCode, pairOutlineFence } from './outlineCode'
import { OutlineMarkdown, outlineReferences } from './OutlineMarkdown'
import { diagramBodyLines, locateBlock, newBlock, orderedListMarker, orderedMarkers, projectionRemainder, writeList, type Block, type Projection } from './listProjection'
import { OutlineFindSource, useOutlineFind } from './outlineFind'
import { blockPath, editBlockText, flattenBlocks, moveBranches, openOutline, outlineLayout, readBranches, removeBranches, selectedBranches, selectedTextBranches, writeBranches,
  type OutlineCaret, type OutlineDrop, type OutlineFrame, type OutlineSession } from './outlineEditing'

const historyLimit = 100
const typingTypes = new Set(['insertText', 'deleteContentBackward', 'deleteContentForward'])
const blockTitle = (node: Block) => node.text.split('\n', 1)[0].trim() || '空块'
const cursor = (id: string, start: number, end = start): OutlineCaret => ({ id, start, end })
const withoutTrailingBreak = (text: string) => text.replace(/\r?\n$/, '')
const plainBranches = (nodes: Block[], indent = ''): string[] => nodes.flatMap(node => [
  ...withoutTrailingBreak(markdownPlainText(node.text)).split('\n').map(line => indent + line),
  ...plainBranches(node.children, indent + '\t'),
])

type RowRenderer = (node: Block, number?: string) => ReactElement

// Text edits preserve sibling identity. Keep their DOM, selection and previews
// intact while the edited block and its ancestors update.
const OutlineRow = memo(function OutlineRow({ node, number, render }: {
  node: Block; number?: string; render: RowRenderer
}) {
  return render(node, number)
})

export function OutlineEditor({ text, name, path, platform, remoteImages, sessions, width, setWidth, remainderVisible, setRemainderVisible, followLink, onChange, position, filenameTitle, find, findHost, codeOptions, editRemainderLine, embedded = false }: {
  position: DocumentViewPosition
  find: number
  findHost: React.RefObject<HTMLDivElement | null>
  codeOptions: CodeBlockPreferences
  editRemainderLine: (line: number) => void
  embedded?: boolean
  filenameTitle?: React.ReactNode
  text: string; name: string; path: string; platform: string; remoteImages: boolean; sessions: Map<string, OutlineSession>
  width: MarkdownPageWidth; setWidth: (value: MarkdownPageWidth) => void
  remainderVisible: boolean; setRemainderVisible: (visible: boolean) => void; followLink: (href: string) => void; onChange: (text: string) => void
}) {
  const [session] = useState(() => openOutline(sessions.get(path), text))
  const [blocks, setBlocks] = useState(() => session.blocks)
  const [codeDisplay, setCodeDisplay] = useState(() => new Map<string, Partial<CodeBlockPreferences>>())
  const [media, setMedia] = useState<MediaPreview>()
  const [editing, setEditing] = useState<string>()
  const [selected, setSelected] = useState<string[]>([])
  const [scope, setScope] = useState(session.scope)
  const [collapsed, setCollapsed] = useState(() => session.collapsed)
  const [drop, setDrop] = useState<OutlineDrop>()
  const [widthMenu, setWidthMenu] = useState(false)
  const [menu, setMenu] = useState<{ id: string; x: number; y: number }>()
  const [textMenu, setTextMenu] = useState<{
    ranges: OutlineCaret[]; editing?: string; branch?: string; plain: string; markdown: string; x: number; y: number
  }>()
  const references = useMemo(() => outlineReferences(text), [text])
  const links = useMemo<Links | undefined>(() => references ? JSON.parse(references) : undefined, [references])
  const focus = useRef<OutlineCaret | undefined>(undefined)
  const codeCaret = useRef<OutlineCaret | undefined>(undefined)
  const inputs = useRef(new Map<string, HTMLTextAreaElement>())
  const root = useRef<HTMLDivElement>(null)
  const anchor = useRef<string | undefined>(undefined)
  const rangeEnd = useRef<string | undefined>(undefined)
  const drag = useRef<Set<string> | undefined>(undefined)
  const inputBefore = useRef<OutlineCaret | undefined>(undefined)
  const historyAction = useRef(restore)
  historyAction.current = restore
  const diagramAction = useRef(editDiagram)
  diagramAction.current = editDiagram
  const typing = useRef<{ id: string; type: string; time: number; end: number } | undefined>(undefined)
  const composition = useRef<{ id: string; before: OutlineCaret; recorded: boolean } | undefined>(undefined)

  useLayoutEffect(() => {
    sessions.delete(path)
    sessions.set(path, session)
    if (sessions.size > 12) sessions.delete(sessions.keys().next().value!)
  }, [path, session, sessions])

  useLayoutEffect(() => {
    const view = root.current
    if (!view) return
    const before = (event: InputEvent) => {
      const input = event.target
      if (!(input instanceof HTMLTextAreaElement) || !input.dataset.block) return
      if (event.cancelable && (event.inputType === 'historyUndo' || event.inputType === 'historyRedo')) {
        event.preventDefault()
        historyAction.current(event.inputType === 'historyRedo')
        return
      }
      inputBefore.current = cursor(input.dataset.block, input.selectionStart, input.selectionEnd)
    }
    if (position.outline !== undefined) view.scrollTop = position.outline
    const showMedia = (event: Event) => setMedia((event as CustomEvent<MediaPreview>).detail)
    const openDiagram = (event: Event) => diagramAction.current(event as CustomEvent<number>)
    view.addEventListener(mediaPreviewEvent, showMedia)
    view.addEventListener(outlineDiagramEditEvent, openDiagram)
    view.addEventListener('beforeinput', before)
    return () => {
      position.outline = view.scrollTop
      view.removeEventListener(mediaPreviewEvent, showMedia)
      view.removeEventListener(outlineDiagramEditEvent, openDiagram)
      view.removeEventListener('beforeinput', before)
    }
  }, [])

  useLayoutEffect(() => {
    if (!focus.current || focus.current.id !== editing) return
    const { id, start, end } = focus.current
    const input = inputs.current.get(id)
    if (!input) return
    input.focus()
    input.setSelectionRange(start, end)
    focus.current = undefined
  }, [blocks, collapsed, editing, scope])

  const breadcrumb = useMemo(() => scope ? blockPath(blocks, scope) : [], [blocks, scope])
  const focused = breadcrumb.at(-1)
  const branchBlocks = useMemo(() => focused ? [focused] : blocks, [focused, blocks])
  const { visible, maxDepth, visibleDepth, allExpanded } = useMemo(() => outlineLayout(branchBlocks, collapsed), [branchBlocks, collapsed])
  const selectedSet = new Set(selected)
  const fileSearch = useOutlineFind({
    find, host: findHost, root, platform, blocks, projection: session.projection,
    reveal(key) {
      setEditing(undefined)
      setSelected([])
      const parents = blockPath(session.blocks, key).slice(0, -1)
      if (scope && key !== scope && !parents.some(parent => parent.id === scope)) setBranch(undefined, false)
      if (parents.some(parent => collapsed.has(parent.id))) {
        const next = new Set(collapsed)
        for (const parent of parents) next.delete(parent.id)
        syncCollapsed(next)
      }
    },
    apply: (next, projection) => { change(next, { projection }) },
  })

  function caret() {
    if (!editing) return
    const input = inputs.current.get(editing)
    if (input && document.activeElement === input) return cursor(editing, input.selectionStart, input.selectionEnd)
    if (codeCaret.current?.id === editing) return codeCaret.current
  }

  function frame(at = caret()): OutlineFrame {
    return { blocks: session!.blocks, projection: session!.projection, caret: at, selected, scope }
  }

  function cursorTo(next: OutlineCaret) {
    focus.current = next
    setEditing(next.id)
    setSelected([])
    const input = inputs.current.get(next.id)
    if (input && editing === next.id) {
      input.focus()
      input.setSelectionRange(next.start, next.end)
    }
  }

  function editDiagram(event: CustomEvent<number>) {
    if (!(event.target instanceof Element)) return
    const id = event.target.closest<HTMLElement>('[data-outline-block]')?.dataset.outlineBlock
    if (id) {
      const found = locateBlock(session.blocks, id)
      if (!found) return
      const block = found.siblings[found.index]
      const line = diagramBodyLines(block.text)[event.detail]
      if (line !== undefined) cursorTo(cursor(id, block.text.split('\n').slice(0, line - 1).join('\n').length + 1))
      return
    }
    if (!event.target.closest('.outline-surrounding')) return
    const { before, after } = session.projection
    const preceding = diagramBodyLines(before)
    const line = preceding[event.detail]
    if (line !== undefined) editRemainderLine(line)
    else {
      const tail = diagramBodyLines(after)[event.detail - preceding.length]
      if (tail !== undefined) editRemainderLine(tail + session.text.slice(0, session.text.length - after.length).split(/\r\n?|\n/).length - 1)
    }
  }

  function reflect(next: Block[], text = writeList(session!.projection, next)) {
    session!.blocks = next
    session!.text = text
    setBlocks(next)
    onChange(session!.text)
  }

  function change(update: Block[] | ((next: Block[]) => boolean), options?: {
    before?: OutlineCaret; after?: OutlineCaret; coalesce?: boolean; selection?: string[]; keepGroup?: boolean; projection?: Projection
  }) {
    const next = typeof update === 'function' ? structuredClone(session!.blocks) : update
    if (typeof update === 'function' && !update(next)) return false
    const projection = options?.projection ?? session!.projection
    const text = writeList(projection, next)
    if (text === session!.text) return false
    if (!options?.coalesce) {
      session!.undo.push(frame(options?.before))
      if (session!.undo.length > historyLimit) session!.undo.shift()
    }
    session!.redo.length = 0
    if (!options?.keepGroup) typing.current = undefined
    if (options?.selection) setSelected(options.selection)
    if (options?.after) cursorTo(options.after)
    else if (editing && !locateBlock(next, editing)) setEditing(undefined)
    if (scope && !locateBlock(next, scope)) setBranch(undefined)
    if (!options?.projection) fileSearch.clearMatch()
    session!.projection = projection
    reflect(next, text)
    return true
  }

  function restore(redo: boolean) {
    const source = redo ? session!.redo : session!.undo
    const destination = redo ? session!.undo : session!.redo
    const saved = source.pop()
    if (!saved) return
    destination.push(frame())
    fileSearch.clearMatch()
    typing.current = undefined
    composition.current = undefined
    setBranch(saved.scope, false)
    if (saved.caret) {
      const hidden = new Set(collapsed)
      for (const parent of blockPath(saved.blocks, saved.caret.id).slice(0, -1)) hidden.delete(parent.id)
      syncCollapsed(hidden)
      cursorTo(saved.caret)
    } else {
      setEditing(undefined)
      setSelected(saved.selected)
      anchor.current = saved.selected[0]
      rangeEnd.current = saved.selected.at(-1)
      root.current?.focus({ preventScroll: true })
    }
    session!.projection = saved.projection
    reflect(saved.blocks)
  }

  function syncCollapsed(next: Set<string>) {
    session!.collapsed = next
    setCollapsed(next)
  }

  function collapse(id: string, value: boolean) {
    const next = new Set(collapsed)
    if (value) next.add(id)
    else next.delete(id)
    syncCollapsed(next)
  }

  function setDepth(limit: number) {
    const next = new Set(collapsed)
    const visit = (nodes: Block[], level: number) => {
      for (const node of nodes) {
        if (node.children.length === 0) continue
        if (level >= limit) next.add(node.id)
        else next.delete(node.id)
        visit(node.children, level + 1)
      }
    }
    visit(branchBlocks, 1)
    syncCollapsed(next)
  }

  function setBranch(id?: string, clear = true) {
    session.scope = id
    setScope(id)
    if (clear) {
      typing.current = undefined
      anchor.current = undefined
      rangeEnd.current = undefined
      setEditing(undefined)
      setSelected([])
      if (id && collapsed.has(id)) collapse(id, false)
      root.current?.scrollTo({ top: 0 })
      root.current?.focus({ preventScroll: true })
    }
  }

  function select(id: string, range = false, toggle = false) {
    typing.current = undefined
    setEditing(undefined)
    document.getSelection()?.removeAllRanges()
    rangeEnd.current = id
    if (range) {
      const start = visible.findIndex(node => node.id === anchor.current)
      const to = visible.findIndex(node => node.id === id)
      const from = start < 0 ? to : start
      if (to >= 0) {
        anchor.current = visible[from].id
        setSelected(visible.slice(Math.min(from, to), Math.max(from, to) + 1).map(node => node.id))
      }
    } else if (toggle) {
      anchor.current = id
      setSelected(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id])
    } else {
      anchor.current = id
      setSelected([id])
    }
    root.current?.focus({ preventScroll: true })
  }

  function remove(ids: string[]) {
    const keys = new Set(ids)
    if (!keys.size) return
    const hidden = new Set(flattenBlocks(selectedBranches(blocks, keys)).map(node => node.id))
    const from = visible.findIndex(node => hidden.has(node.id))
    const next = visible.slice(from).find(node => !hidden.has(node.id)) ?? visible.slice(0, Math.max(0, from)).at(-1)
    if (change(nodes => { removeBranches(nodes, keys); return true }, { selection: next ? [next.id] : [] })) {
      anchor.current = next?.id
      rangeEnd.current = next?.id
    }
    root.current?.focus({ preventScroll: true })
  }

  function insertAboveBlock(block: Block, text: string) {
    const insert = newBlock(text, block.marker)
    if (change(nodes => {
      const found = locateBlock(nodes, block.id)
      if (!found) return false
      found.siblings.splice(found.index, 0, insert)
      return true
    }, { after: cursor(insert.id, text.length) }) && scope === block.id) setBranch(undefined, false)
  }

  function insertAfterCodeBlock(block: Block) {
    const next = structuredClone(session.blocks)
    const found = locateBlock(next, block.id)
    if (!found) return
    const { siblings, index, parent } = found
    const ordinal = orderedMarkers(siblings)[index]
    const marker = ordinal && ordinal.number < 999_999_999 ? `${ordinal.number + 1}${ordinal.delimiter}` : block.marker
    const insert = newBlock('', marker)
    siblings.splice(index + 1, 0, insert)
    if (change(next, { after: cursor(insert.id, 0) }) && scope === block.id) setBranch(parent?.id, false)
  }

  function renderedRanges() {
    const selection = document.getSelection()
    if (!selection?.rangeCount || selection.isCollapsed || !root.current) return []
    const range = selection.getRangeAt(0)
    if (!root.current.contains(range.startContainer) || !root.current.contains(range.endContainer)) return []
    const previews = new Map([...root.current.querySelectorAll<HTMLElement>('.outline-preview')].map(preview =>
      [preview.closest<HTMLElement>('[data-outline-block]')?.dataset.outlineBlock, preview]))
    return visible.flatMap(block => {
      const preview = previews.get(block.id)
      const offsets = preview && renderedSelection(block.text, preview)
      return offsets ? [cursor(block.id, ...offsets)] : []
    })
  }

  function removeText(ranges: OutlineCaret[]) {
    if (!ranges.length) return
    const selectedById = new Map(ranges.map(range => [range.id, range]))
    change(next => {
      const leaves = new Set<string>()
      for (const block of flattenBlocks(next)) {
        const range = selectedById.get(block.id)
        if (!range) continue
        const { id, start, end } = range
        if (ranges.length > 1 && !block.children.length && start === 0 && end === block.text.length) leaves.add(id)
        else block.text = block.text.slice(0, start) + block.text.slice(end)
      }
      removeBranches(next, leaves)
      return true
    })
    document.getSelection()?.removeAllRanges()
    root.current?.focus({ preventScroll: true })
  }

  function clipboardSelection() {
    if (selected.length) {
      const text = withoutTrailingBreak(writeBranches(selectedBranches(blocks, selectedSet)))
      return { text, cut: () => remove(selected) }
    }
    const ranges = renderedRanges()
    if (ranges.length) return { text: withoutTrailingBreak(document.getSelection()?.toString() ?? ''), cut: () => removeText(ranges) }
  }

  function structure(event: KeyboardEvent<HTMLTextAreaElement>, block: Block) {
    const { key, shiftKey, metaKey, ctrlKey, altKey, currentTarget } = event
    const mod = platform === 'darwin' ? metaKey : ctrlKey
    const move = (platform === 'darwin' ? metaKey : altKey) && shiftKey && (key === 'ArrowUp' || key === 'ArrowDown')
    const at = cursor(block.id, currentTarget.selectionStart, currentTarget.selectionEnd)
    if (key === 'Escape' && !mod && !altKey) {
      event.preventDefault()
      event.stopPropagation()
      select(block.id)
      return
    }
    if (mod && !shiftKey && (key === 'ArrowUp' || key === 'ArrowDown')) {
      if (block.children.length) { event.preventDefault(); collapse(block.id, key === 'ArrowUp') }
      return
    }
    if (!mod && !shiftKey && !altKey && at.start === at.end && (key === 'ArrowUp' || key === 'ArrowDown')) {
      if (atVisualBoundary(currentTarget, key === 'ArrowUp')) {
        const index = visible.findIndex(node => node.id === block.id)
        const adjacent = visible[index + (key === 'ArrowUp' ? -1 : 1)]
        if (adjacent) {
          event.preventDefault()
          typing.current = undefined
          cursorTo(cursor(adjacent.id, key === 'ArrowUp' ? adjacent.text.length : 0))
        }
      }
      return
    }
    if (key === 'Enter' && (shiftKey || mod || altKey)) return
    if (key === 'Enter' && at.start === block.text.length && at.end === at.start) {
      const fence = completeCodeFence(block.text)
      if (fence) {
        event.preventDefault()
        const next = editBlockText(session.blocks, block.id, fence)
        if (next) change(next, { before: at, after: cursor(block.id, block.text.length + 1) })
        return
      }
    }
    const merge = key === 'Backspace' && !at.start && !at.end && !mod && !shiftKey && !altKey
    if (!move && key !== 'Enter' && key !== 'Tab' && !merge) return

    const next = structuredClone(session!.blocks)
    const found = locateBlock(next, block.id)
    if (!found) return
    const { siblings, index, parent } = found
    const node = siblings[index]
    const ordinal = orderedMarkers(siblings)[index]
    let after: OutlineCaret | undefined
    if (move) {
      const target = index + (key === 'ArrowUp' ? -1 : 1)
      if (target < 0 || target >= siblings.length || node.id === scope) { event.preventDefault(); return }
      siblings.splice(index, 1)
      siblings.splice(target, 0, node)
      after = at
    } else if (ordinal && (merge || key === 'Enter' && !node.text.trim() && !node.children.length)) {
      node.marker = '-'
      after = at
    } else if (key === 'Enter') {
      if (at.start === 0 && at.end === 0 && node.text && node.id !== scope) {
        const newNode = newBlock('', node.marker)
        siblings.splice(index, 0, newNode)
        after = cursor(newNode.id, 0)
      } else {
        const child = node.id === scope || !ordinal && node.children.length > 0 && !collapsed.has(node.id) && at.start === node.text.length
        const atStartOfScope = node.id === scope && at.start === 0 && at.end === 0
        const nextMarker = ordinal && ordinal.number < 999_999_999 ? `${ordinal.number + 1}${ordinal.delimiter}` : node.marker
        const newNode = newBlock(atStartOfScope ? '' : node.text.slice(at.end), child ? node.children[0]?.marker ?? node.marker : nextMarker)
        if (!atStartOfScope) node.text = node.text.slice(0, at.start)
        if (child) { node.children.unshift(newNode); collapse(node.id, false) }
        else siblings.splice(index + 1, 0, newNode)
        after = cursor(newNode.id, 0)
      }
    } else if (key === 'Tab' && !shiftKey) {
      const previous = siblings[index - 1]
      if (!previous || node.id === scope) { event.preventDefault(); return }
      previous.children.push(...siblings.splice(index, 1))
      collapse(previous.id, false)
      after = at
    } else if (key === 'Tab') {
      if (!parent || parent.id === scope) { event.preventDefault(); return }
      const outer = locateBlock(next, parent.id)!
      siblings.splice(index, 1)
      outer.siblings.splice(outer.index + 1, 0, node)
      after = at
    } else if (node.id === scope) {
      return
    } else if (siblings[index - 1]) {
      const previous = siblings[index - 1]
      after = cursor(previous.id, previous.text.length)
      previous.text += node.text
      previous.children.push(...node.children)
      siblings.splice(index, 1)
    } else if (!node.text && !node.children.length) {
      const adjacent = siblings[index + 1] ?? parent
      siblings.splice(index, 1)
      if (adjacent) after = cursor(adjacent.id, 0)
    } else return
    event.preventDefault()
    change(next, { before: at, after })
  }

  function handleKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 ||
        event.target instanceof Element && event.target.closest('.document-menu')) return
    const { key, shiftKey, altKey, metaKey, ctrlKey } = event
    const mod = platform === 'darwin' ? metaKey : ctrlKey
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-outline-block]') : null
    const id = editing ?? selected.at(-1) ?? target?.dataset.outlineBlock
    if (!editing && mod && !altKey && !shiftKey && ['c', 'x'].includes(key.toLowerCase())) {
      const selected = clipboardSelection()
      if (!selected) return
      event.preventDefault()
      event.stopPropagation()
      const snapshot = session.blocks
      void navigator.clipboard.writeText(selected.text).then(() => {
        if (key.toLowerCase() === 'x' && snapshot === session.blocks) selected.cut()
      }).catch(() => {})
    } else if (mod && !altKey && ['z', 'y'].includes(key.toLowerCase())) {
      event.preventDefault()
      event.stopPropagation()
      restore(shiftKey || key.toLowerCase() === 'y')
    } else if (platform === 'darwin' ? mod && ['.', '>'].includes(key) : altKey && key === 'ArrowRight') {
      if (!id) return
      event.preventDefault()
      setBranch(id)
    } else if ((platform === 'darwin' ? mod && key === ',' : altKey && key === 'ArrowLeft') || key === 'Escape') {
      if (!scope && !selected.length) return
      event.preventDefault()
      event.stopPropagation()
      if (selected.length && key === 'Escape') setSelected([])
      else setBranch(breadcrumb.at(-2)?.id)
    } else if (altKey && !mod && !shiftKey && (key === 'ArrowUp' || key === 'ArrowDown') && visible.length) {
      event.preventDefault()
      const edge = selected.length ? rangeEnd.current ?? id : id
      const index = visible.findIndex(block => block.id === edge)
      if (!selected.length) anchor.current = id
      const next = index < 0 ? 0 : index + (key === 'ArrowUp' ? -1 : 1)
      const adjacent = visible[Math.max(0, Math.min(visible.length - 1, next))]
      select(adjacent.id, !!id)
    } else if (mod && shiftKey && key.toLowerCase() === 'a') {
      event.preventDefault()
      document.getSelection()?.removeAllRanges()
      setEditing(undefined)
      setSelected(visible.map(node => node.id))
      anchor.current = visible[0]?.id
      rangeEnd.current = visible.at(-1)?.id
      root.current?.focus({ preventScroll: true })
    } else if (!editing && (key === 'Backspace' || key === 'Delete')) {
      const ranges = selected.length ? [] : renderedRanges()
      if (!selected.length && !ranges.length) return
      event.preventDefault()
      if (selected.length) remove(selected)
      else removeText(ranges)
    } else if (!editing && id && key === 'Enter' && event.target === root.current) {
      event.preventDefault()
      cursorTo(cursor(id, 0))
    }
  }

  function type(event: React.ChangeEvent<HTMLTextAreaElement>, block: Block) {
    const input = event.currentTarget
    const native = event.nativeEvent as InputEvent
    const value = input.value
    const before = inputBefore.current?.id === block.id ? inputBefore.current : cursor(block.id, block.text.length)
    inputBefore.current = undefined
    const prefix = /^(1[.)])[ \t]/.exec(value)
    if (!native.isComposing && native.inputType === 'insertText' && prefix && input.selectionStart === prefix[0].length &&
        input.selectionEnd === input.selectionStart && !orderedListMarker.test(block.marker)) {
      change(nodes => {
        const found = locateBlock(nodes, block.id)
        if (!found) return false
        const node = found.siblings[found.index]
        node.marker = prefix[1]
        node.text = value.slice(prefix[0].length)
        return true
      }, { before, after: cursor(block.id, 0) })
      return
    }
    const composing = composition.current?.id === block.id ? composition.current : undefined
    const now = performance.now()
    const group = typing.current
    const groupable = typingTypes.has(native.inputType) && before.start === before.end
    const coalesce = composing?.recorded || groupable && group?.id === block.id && group.type === native.inputType &&
      group.end === before.start && now - group.time < 750
    const paired = !native.isComposing && native.inputType === 'insertText' && input.selectionStart === value.length
      ? pairOutlineFence(value) : undefined
    const next = editBlockText(session!.blocks, block.id, paired ?? value)
    const changed = next && change(next, { before: composing?.before ?? before, coalesce: !!coalesce,
      keepGroup: !paired, after: paired ? cursor(block.id, value.length) : undefined })
    if (changed && composing) composing.recorded = true
    typing.current = groupable && !paired ? { id: block.id, type: native.inputType, time: now, end: input.selectionStart } : undefined
  }

  function preview(event: MouseEvent, node: Block) {
    if (event.target instanceof Element && event.target.closest('.md-image button, .mermaid-preview')) return
    if (event.shiftKey || event.metaKey || event.ctrlKey) {
      event.preventDefault()
      select(node.id, event.shiftKey, !event.shiftKey)
      return
    }
    const checkbox = event.target instanceof HTMLInputElement && event.target.type === 'checkbox'
    if (checkbox) {
      event.preventDefault()
      const match = /^\[([ xX])\]/.exec(node.text)
      if (match) change(next => {
        const { siblings, index } = locateBlock(next, node.id)!
        siblings[index].text = `[${match[1] === ' ' ? 'x' : ' '}]` + node.text.slice(3)
        return true
      })
      return
    }
    if (event.target instanceof Element && event.target.closest('a[href]')) return
    const selection = document.getSelection()
    if (selection && !selection.isCollapsed) return
    cursorTo(cursor(node.id, node.text.length))
  }

  function copy(event: ClipboardEvent<HTMLDivElement>, cut: boolean) {
    if (editing || event.target instanceof Element && event.target.closest('.outline-code-card')) return
    const selected = clipboardSelection()
    if (!selected) return
    event.preventDefault()
    event.clipboardData.setData('text/plain', selected.text)
    if (cut) selected.cut()
  }

  function paste(event: ClipboardEvent<HTMLDivElement>) {
    if (event.target instanceof Element && event.target.closest('.outline-code-card')) return
    const raw = event.clipboardData.getData('text/plain')
    if (!raw) return
    const branches = readBranches(raw)
    if (event.target instanceof HTMLTextAreaElement && !branches) return
    event.preventDefault()
    const pasted = branches ?? [newBlock(raw.replace(/\r\n?/g, '\n'))]
    const id = editing ?? selectedBranches(blocks, selectedSet).at(-1)?.id
    change(nodes => {
      const target = id && locateBlock(nodes, id)
      const subtree = scope ? locateBlock(nodes, scope) : undefined
      const scoped = subtree?.siblings[subtree.index]
      const list = target && id !== scope ? target.siblings : scoped?.children ?? nodes
      const index = target && id !== scope ? target.index + 1 : list.length
      const marker = list[0]?.marker ?? scoped?.marker ?? '-'
      if (!branches) pasted[0].marker = marker
      list.splice(index, 0, ...pasted)
      if (scope && id === scope) collapse(scope, false)
      return true
    }, { selection: pasted.map(node => node.id) })
    setEditing(undefined)
    root.current?.focus({ preventScroll: true })
  }

  function dropTarget(event: DragEvent<HTMLDivElement>, id: string): OutlineDrop | undefined {
    const moving = drag.current
    if (!moving || blockPath(blocks, id).some(block => moving.has(block.id))) return
    const box = event.currentTarget.getBoundingClientRect()
    const fraction = (event.clientY - box.top) / box.height
    return { id, position: id === scope || fraction >= .28 && fraction <= .72 ? 'child' : fraction < .28 ? 'before' : 'after' }
  }

  function addBlock(parent?: string) {
    const list = parent ? locateBlock(blocks, parent) : undefined
    const source = list?.siblings[list.index]
    const node = newBlock('', source?.children[0]?.marker ?? source?.marker ?? blocks[0]?.marker)
    change(next => {
      const found = parent ? locateBlock(next, parent) : undefined
      const children = found ? found.siblings[found.index].children : next
      children.push(node)
      if (parent) collapse(parent, false)
      return true
    }, { after: cursor(node.id, 0) })
  }

  function selectedTextMenu(event: MouseEvent<HTMLElement>, node: Block) {
    const target = event.currentTarget
    let copied: Block[]
    let ranges: OutlineCaret[]
    let editing: string | undefined
    let branch: string | undefined
    if (target instanceof HTMLTextAreaElement) {
      const { selectionStart, selectionEnd } = target
      if (selectionStart === selectionEnd) return
      editing = node.id
      ranges = [cursor(node.id, selectionStart, selectionEnd)]
      copied = [{ ...node, text: target.value.slice(selectionStart, selectionEnd), children: [] }]
    } else if (selectedSet.has(node.id)) {
      ranges = visible.filter(block => selectedSet.has(block.id)).map(block => cursor(block.id, 0, block.text.length))
      copied = selectedBranches(blocks, selectedSet)
      branch = node.id
    } else {
      const selection = document.getSelection()
      if (!selection?.rangeCount || !selection.getRangeAt(0).intersectsNode(target)) return
      ranges = renderedRanges()
      copied = selectedTextBranches(blocks, ranges)
    }
    if (!ranges.length) return
    event.preventDefault()
    setMenu(undefined)
    setTextMenu({ ranges, editing, branch, plain: plainBranches(copied).join('\n'),
      markdown: withoutTrailingBreak(writeBranches(copied)), x: event.clientX, y: event.clientY })
  }

  function applyTextStyle(style: OutlineStyle) {
    if (!textMenu) return
    const next = structuredClone(session.blocks)
    const byId = new Map(flattenBlocks(next).map(block => [block.id, block]))
    let after: OutlineCaret | undefined
    for (const [index, { id, start, end }] of textMenu.ranges.entries()) {
      const block = byId.get(id)
      if (!block) continue
      const updated = style(block.text, start, end, index)
      if (!updated) continue
      block.text = updated.text
      if (textMenu.editing === id) after = cursor(id, updated.start, updated.end)
    }
    document.getSelection()?.removeAllRanges()
    change(next, { before: textMenu.editing ? textMenu.ranges[0] : undefined, after })
    if (!after) root.current?.focus({ preventScroll: true })
  }

  // Row handlers need the current tree for range selection, drag and undo,
  // even when an unrelated edit did not rerender this row.
  const handlers = { dropTarget, change, collapse, select, setBranch, selectedTextMenu, cursorTo, insertAfterCodeBlock, remove, structure, type, preview }
  const events = useRef(handlers)
  useLayoutEffect(() => { events.current = handlers })

  const renderRow: RowRenderer = useCallback((node: Block, number?: string) => {
    const closed = collapsed.has(node.id)
    const code = outlineCode(node.text)
    const override = code ? codeDisplay.get(node.id) : undefined
    const display = override ? { ...codeOptions, ...override } : codeOptions
    const match = fileSearch.match?.key === node.id ? fileSearch.match : undefined
    return <li key={node.id} data-outline-block={node.id}>
      <div className="outline-row" data-selected={selectedSet.has(node.id)}
        data-drop={drop?.id === node.id ? drop.position : undefined}
        onDragOver={event => {
          const target = events.current.dropTarget(event, node.id)
          if (!target) { setDrop(undefined); return }
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
          if (drop?.id !== target.id || drop.position !== target.position) setDrop(target)
        }}
        onDragLeave={event => {
          if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDrop(undefined)
        }}
        onDrop={event => {
          const target = events.current.dropTarget(event, node.id)
          const ids = drag.current
          drag.current = undefined
          setDrop(undefined)
          if (!target || !ids) return
          event.preventDefault()
          if (events.current.change(next => moveBranches(next, ids, target), { selection: [...ids] }) && target.position === 'child') events.current.collapse(target.id, false)
        }}>
        <span className="outline-controls">
          {node.children.length > 0 && <button className="outline-toggle" aria-label={closed ? '展开子块' : '折叠子块'}
            aria-expanded={!closed} onClick={() => events.current.collapse(node.id, !closed)}><ChevronRight size={13} /></button>}
          <button className="outline-bullet" type="button" data-closed={closed} data-number={number}
            aria-label={'聚焦块 ' + blockTitle(node)}
            draggable={node.id !== scope} onClick={event => {
              if (event.shiftKey || event.metaKey || event.ctrlKey) events.current.select(node.id, event.shiftKey, !event.shiftKey)
              else events.current.setBranch(node.id)
            }} onContextMenu={event => {
              if (selectedSet.has(node.id) && selectedSet.size > 1) { events.current.selectedTextMenu(event, node); return }
              event.preventDefault()
              if (!selectedSet.has(node.id)) events.current.select(node.id)
              setMenu({ id: node.id, x: event.clientX, y: event.clientY })
            }} onDragStart={event => {
              const ids = selectedSet.has(node.id) ? selectedSet : new Set([node.id])
              if (scope && ids.has(scope)) { event.preventDefault(); return }
              drag.current = ids
              event.dataTransfer.setData('text/plain', writeBranches(selectedBranches(session.blocks, ids)))
              event.dataTransfer.effectAllowed = 'move'
            }} onDragEnd={() => { drag.current = undefined; setDrop(undefined) }}><span /></button>
        </span>
        {code && !match ? <OutlineCodeCard fence={code} raw={node.text} editing={editing === node.id} options={display}
          toggleDisplay={option => setCodeDisplay(current => new Map(current).set(node.id, { ...current.get(node.id), [option]: !display[option] }))}
          request={focus.current?.id === node.id ? focus.current : undefined}
          clearRequest={() => { if (focus.current?.id === node.id) focus.current = undefined }}
          start={offset => events.current.cursorTo(cursor(node.id, offset))}
          insertSibling={() => events.current.insertAfterCodeBlock(node)}
          stop={() => {
            typing.current = undefined
            setEditing(current => current === node.id ? undefined : current)
          }}
          rememberCaret={(from, to) => { codeCaret.current = cursor(node.id, from, to) }}
          remove={() => {
            if (!node.children.length) { events.current.remove([node.id]); return }
            const next = editBlockText(session.blocks, node.id, '')
            if (next) events.current.change(next, { after: cursor(node.id, 0) })
          }}
          change={(value, previous, previousEnd, next, continuous) => {
            const replaced = editBlockText(session.blocks, node.id, value)
            if (!replaced) return
            const now = performance.now()
            const group = typing.current
            events.current.change(replaced, { before: cursor(node.id, previous, previousEnd), keepGroup: true,
              coalesce: continuous && previous === previousEnd && group?.id === node.id && group.type === 'code' &&
                group.end === previous && now - group.time < 750 })
            typing.current = continuous ? { id: node.id, type: 'code', time: now, end: next } : undefined
          }} />
          : editing === node.id ? <textarea aria-label="块内容" data-block={node.id} rows={Math.max(1, node.text.split('\n').length)} value={node.text}
              ref={element => { if (element) inputs.current.set(node.id, element); else inputs.current.delete(node.id) }}
              onBlur={() => { typing.current = undefined; setEditing(current => current === node.id ? undefined : current) }}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return
                if (/^(?:Arrow|Home|End|Page)/.test(event.key)) typing.current = undefined
                events.current.structure(event, node)
              }}
              onPointerDown={() => { typing.current = undefined }}
              onContextMenu={event => events.current.selectedTextMenu(event, node)}
              onCompositionStart={event => {
                typing.current = undefined
                composition.current = { id: node.id, before: cursor(node.id, event.currentTarget.selectionStart, event.currentTarget.selectionEnd), recorded: false }
              }}
              onCompositionEnd={() => { composition.current = undefined }}
              onChange={event => events.current.type(event, node)} />
          : <div className="outline-markdown outline-preview" role="button" tabIndex={0} aria-label={'编辑块 ' + blockTitle(node)}
              onMouseDown={event => { if (event.shiftKey || event.metaKey || event.ctrlKey) event.preventDefault() }}
              onClick={event => events.current.preview(event, node)} onContextMenu={event => events.current.selectedTextMenu(event, node)} onKeyDown={event => {
                if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                  event.preventDefault()
                  events.current.cursorTo(cursor(node.id, 0))
                }
              }}><OutlineMarkdown block text={node.text} {...{ path, remoteImages, links, match }} /></div>}
      </div>
      {node.children.length > 0 && !closed && <div className="outline-children">
        <button className="outline-guide" tabIndex={-1} aria-label="折叠此分支" onClick={() => events.current.collapse(node.id, true)} />
        {render(node.children)}
      </div>}
    </li>
  }, [collapsed, codeDisplay, codeOptions, drop, editing, fileSearch.match, links, path, remoteImages, scope, selected, session])

  function render(nodes: Block[]): ReactElement {
    const numbers = orderedMarkers(nodes)
    return <ul>{nodes.map((node, index) => {
      const ordinal = numbers[index]
      return <OutlineRow key={node.id} node={node} render={renderRow}
        number={ordinal ? String(ordinal.number) + ordinal.delimiter : undefined} />
    })}</ul>
  }

  const remainder = useMemo(() => !focused && projectionRemainder(session.projection), [focused, session.projection])
  const remainderMatch = fileSearch.match?.key === 'before' || fileSearch.match?.key === 'after' ? fileSearch.match : undefined
  return <div ref={root} className="outline-editor" data-width={width} tabIndex={-1} onKeyDown={handleKeys}
    onMouseUp={event => {
      if (event.button !== 0 || event.currentTarget.contains(document.activeElement)) return
      const selection = document.getSelection()
      if (!selection?.rangeCount || selection.isCollapsed || !event.currentTarget.contains(selection.anchorNode) ||
          !event.currentTarget.contains(selection.focusNode)) return
      const range = selection.getRangeAt(0).cloneRange()
      event.currentTarget.focus({ preventScroll: true })
      selection.removeAllRanges()
      selection.addRange(range)
    }}
    onKeyDownCapture={event => { if (fileSearch.keydown(event.nativeEvent)) { event.preventDefault(); event.stopPropagation() } }}
    onCopy={event => copy(event, false)} onCut={event => copy(event, true)} onPaste={paste}
    onClick={event => {
      const anchor = event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[href]')
      if (!anchor) return
      const alreadyHandled = event.defaultPrevented
      event.preventDefault()
      const href = anchor.getAttribute('href')
      if (href && !alreadyHandled && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
        if (href.startsWith('#')) {
          let slug: string
          try { slug = decodeURIComponent(href.slice(1)) } catch { return }
          Array.from(event.currentTarget.querySelectorAll('.outline-markdown :is(h1,h2,h3,h4,h5,h6)')).find(item =>
            item.textContent?.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/\s/g, '-') === slug)
            ?.scrollIntoView({ block: 'start' })
        } else followLink(href)
      }
    }}>
    {media && <MediaViewer request={media} close={() => setMedia(undefined)} />}
    <div className="outline-content">
      {(!embedded || focused || maxDepth > 1) && <div className="outline-toolbar" role="toolbar" aria-label="大纲工具栏">
        <nav aria-label="大纲路径">
          {focused && <>
            <button className="tool-button" onClick={() => setBranch()}>{name.replace(/\.(?:md|markdown)$/i, '')}</button>
            {breadcrumb.map(node => <span key={node.id}><ChevronRight size={13} />
              {focused.id === node.id ? <span aria-current="page">{blockTitle(node)}</span>
                : <button className="tool-button" onClick={() => setBranch(node.id)}>{blockTitle(node)}</button>}</span>)}
          </>}
        </nav>
        <OutlineDepthControl max={maxDepth} visible={visibleDepth} allExpanded={allExpanded} setDepth={setDepth} />
        {!embedded && <div className="menu-anchor">
          <button type="button" className="icon-button" title="页宽设置" aria-label="页宽设置" aria-haspopup="menu" aria-expanded={widthMenu}
            onClick={() => setWidthMenu(!widthMenu)}><BetweenHorizontalStart size={16} /></button>
          {widthMenu && <MarkdownMenu close={() => setWidthMenu(false)} items={markdownPageWidths.map(([value, label]) => ({
            label, selected: width === value, run: () => setWidth(value),
          }))} />}
        </div>}
      </div>}
      {filenameTitle}
      {render(branchBlocks)}
      {!blocks.length && !text.trim() && <button className="tool-button outline-add" onClick={() => addBlock()}><Plus size={17} />新增块</button>}
      {remainderMatch && <OutlineFindSource source={session.projection[remainderMatch.key === 'before' ? 'before' : 'after']} match={remainderMatch} excerpt />}
      {remainder && <DocumentRemainder text={remainder} className="outline-surrounding" {...{ path, remoteImages, links }}
        visible={remainderVisible} onToggle={setRemainderVisible} />}
    </div>
    {menu && createPortal(<MarkdownMenu point={menu} nativeStyle close={() => setMenu(undefined)} items={[
      { label: '聚焦此分支', run: () => setBranch(menu.id) },
      { label: '新增上方块', run: () => {
        const found = locateBlock(blocks, menu.id)
        if (found) insertAboveBlock(found.siblings[found.index], '')
      } },
      { label: '新增子块', run: () => addBlock(menu.id) },
      { label: '删除所选块', separator: true, run: () => remove(selected) },
    ]} />, document.body)}
    {textMenu && createPortal(<OutlineSelectionMenu point={textMenu} close={() => setTextMenu(undefined)}
      apply={applyTextStyle} copy={format => { void navigator.clipboard.writeText(textMenu[format]).catch(() => {}) }}
      blockActions={textMenu.branch ? [
        { label: '聚焦此分支', run: () => setBranch(textMenu.branch) },
        { label: '新增子块', run: () => addBlock(textMenu.branch) },
        { label: '删除所选块', run: () => remove(selected) },
      ] : undefined} />, document.body)}
  </div>
}
