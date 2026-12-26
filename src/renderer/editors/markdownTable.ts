import { markdownStructure } from './markdownStructure'
import { isolateHistory } from '@codemirror/commands'
import { syntaxTree } from '@codemirror/language'
import { getSearchQuery, searchPanelOpen, type SearchQuery } from '@codemirror/search'
import { EditorState, StateEffect, StateField, type Range, type SelectionRange } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet } from '@codemirror/view'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Code2, MoreHorizontal, Plus, type LucideIcon } from 'lucide-react'
import { markdownInlineHtml } from './markdownHtml'
import { columnResizeHandle, setColumnWidths } from './markdownTableResize'
import { highlightTableMatches, sameTableMatches, type TableTextMatch } from './markdownTableSearch'
import type { ContextMenuItem } from '../../shared/contracts'

type Alignment = 'left' | 'center' | 'right' | ''
type Cell = { row: number; column: number }
type Table = { rows: string[][]; alignment: Alignment[]; widths?: number[] }
type Navigation = { next: Cell; change?: (table: Table) => void; edit?: boolean }
type CellMatches = ReadonlyMap<number, TableTextMatch[]>
const noMatches: CellMatches = new Map()

function splitRow(line: string, position = 0) {
  const trimmed = line.trimStart()
  const opening = trimmed.startsWith('|') ? 1 : 0
  const start = position + line.length - trimmed.length + opening
  const source = trimmed.trimEnd().slice(opening)
  const cells: { text: string; from: number; to: number }[] = []
  let cellStart = 0
  const add = (end: number) => {
    const cell = source.slice(cellStart, end).trimStart()
    const text = cell.trimEnd()
    const from = start + end - cell.length
    cells.push({ text, from, to: from + text.length })
  }
  for (let offset = 0; offset < source.length; offset++) {
    const char = source[offset]
    if (char === '\\' && source[offset + 1]) offset++
    else if (char === '`') {
      const opening = /^`+/.exec(source.slice(offset))![0]
      const after = offset + opening.length
      const end = new RegExp('(?<!`)' + opening + '(?!`)', 'g')
      end.lastIndex = after
      const closing = end.exec(source)
      offset = (closing ? closing.index + opening.length : after) - 1
    } else if (char === '|') {
      add(offset)
      cellStart = offset + 1
      if (cellStart === source.length) return cells
    }
  }
  add(source.length)
  return cells
}

function dividerCells(line: string) {
  const cells = splitRow(line).map(cell => cell.text.replace(/\s/g, ''))
  return cells.every(cell => /^:?-+:?$/.test(cell)) ? cells : undefined
}

// Cell offsets are relative to the table, so an edit earlier in the document
// does not require reparsing every row just to move its search positions.
function parseTable(text: string) {
  const [header, divider, ...body] = text.split('\n')
  const markers = divider && dividerCells(divider)
  if (!markers) return
  let position = header.length + divider.length + 2
  const sourceRows = [splitRow(header), ...body.map(line => {
    const cells = splitRow(line, position)
    position += line.length + 1
    return cells
  })]
  const rows = sourceRows.map(row => row.map(cell => cell.text))
  const columns = rows.reduce((width, row) => Math.max(width, row.length), markers.length)
  const alignment = Array.from({ length: columns }, (_, index): Alignment => {
    const marker = markers[index] ?? ''
    return marker.startsWith(':') ? marker.endsWith(':') ? 'center' : 'left' : marker.endsWith(':') ? 'right' : ''
  })
  return { sourceRows, data: { alignment, rows: rows.map(row => [...row, ...Array(columns - row.length).fill('')]) } }
}

function writeTable({ rows, alignment }: Table) {
  const line = (row: string[]) => '| ' + row.map(cellText).join(' | ') + ' |'
  const divider = alignment.map(side => ({ left: ':---', center: ':---:', right: '---:', '': '---' }[side]))
  return [line(rows[0]), line(divider), ...rows.slice(1).map(line)].join('\n')
}

function cellText(input: string) {
  return input.trim().replaceAll('\n', '<br>').replace(/(?<!\\)((?:\\\\)*)\|/g, '$1\\|')
}

type TableAction = { label: string; run: () => void; disabled?: boolean; separator?: boolean }
const editRange = (table: HTMLElement, cell: Cell) =>
  table.querySelector<HTMLTableCellElement>('[data-row="' + cell.row + '"][data-column="' + cell.column + '"]')

function focusCell(table: HTMLElement, cell: Cell, edit?: boolean) {
  const element = editRange(table, cell)
  if (edit) element?.click()
  else element?.focus()
}

function emptyRow(table: Table) {
  return Array<string>(table.alignment.length).fill('')
}

function navigate(event: KeyboardEvent, cell: Cell, data: Table): Navigation | undefined {
  const mod = event.metaKey || event.ctrlKey
  if (mod && event.key === 'Enter') return {
    next: { row: cell.row + 1, column: cell.column }, edit: true,
    change: table => table.rows.splice(cell.row + 1, 0, emptyRow(table)),
  }
  if (mod && event.shiftKey && event.key === 'Backspace' && cell.row > 0) return {
    next: { row: Math.min(cell.row, data.rows.length - 2), column: cell.column },
    change: table => table.rows.splice(cell.row, 1),
  }
  if (event.key !== 'Tab' || mod || event.altKey) return
  const columns = data.alignment.length
  const index = cell.row * columns + cell.column + (event.shiftKey ? -1 : 1)
  if (index < 0) return
  const next = { row: Math.floor(index / columns), column: index % columns }
  return next.row === data.rows.length
    ? { next, edit: true, change: table => table.rows.push(emptyRow(table)) }
    : { next, edit: true }
}

const resizeColumns = StateEffect.define<{ from: number; widths?: number[] }>()
const sameWidths = (first: number[] | undefined, second: number[] | undefined) =>
  first === second || !!first && !!second && first.length === second.length && first.every((width, i) => width === second[i])

class EditableTable extends WidgetType {
  constructor(readonly start: number, readonly text: string, readonly data: Table, readonly readOnly: boolean,
    readonly match: Cell | undefined, readonly widths: number[] | undefined, readonly highlights: CellMatches) { super() }

  get estimatedHeight() { return this.data.rows.length * 36 + (this.readOnly ? 10 : 28) }

  private sameTable(other: EditableTable) {
    return this.start === other.start && this.text === other.text && this.readOnly === other.readOnly
  }

  eq(other: EditableTable) {
    return this.sameTable(other) && this.match?.row === other.match?.row && this.match?.column === other.match?.column &&
      sameWidths(this.widths, other.widths) && this.highlights.size === other.highlights.size &&
      [...this.highlights].every(([cell, matches]) => sameTableMatches(matches, other.highlights.get(cell) ?? []))
  }

  updateDOM(dom: HTMLElement, _view: EditorView, previous: this) {
    if (!this.sameTable(previous)) return false
    if (!sameWidths(this.widths, previous.widths)) setColumnWidths(dom.querySelector('table')!, this.widths)
    dom.querySelector('[data-table-search-match]')?.removeAttribute('data-table-search-match')
    if (this.match) editRange(dom, this.match)?.setAttribute('data-table-search-match', '')
    const columns = this.data.alignment.length
    for (const index of new Set([...previous.highlights.keys(), ...this.highlights.keys()])) {
      const matches = this.highlights.get(index) ?? []
      if (sameTableMatches(matches, previous.highlights.get(index) ?? [])) continue
      const row = Math.floor(index / columns), column = index % columns
      const preview = editRange(dom, { row, column })?.querySelector<HTMLElement>('.markdown-table-cell-preview')
      if (preview) this.renderPreview(preview, this.data.rows[row][column], index)
    }
    return true
  }

  private renderPreview(preview: HTMLElement, text: string, index: number) {
    preview.innerHTML = markdownInlineHtml(text)
    const matches = this.highlights.get(index)
    if (matches) highlightTableMatches(preview, text, matches)
  }

  toDOM(view: EditorView) {
    const { data } = this
    const figure = document.createElement('figure')
    figure.className = 'markdown-table-widget'
    figure.dataset.table = String(this.start)
    figure.toggleAttribute('data-editable', !this.readOnly)
    const scroll = document.createElement('div')
    scroll.className = 'markdown-table-scroll'
    const table = document.createElement('table')
    table.setAttribute('aria-label', 'Markdown 表格')
    const columns = document.createElement('colgroup')
    for (const _ of data.alignment) columns.append(document.createElement('col'))
    table.append(columns)
    setColumnWidths(table, this.widths)
    const head = table.createTHead()
    const body = table.createTBody()
    let active: Cell = { row: 0, column: 0 }
    let editor: { input: HTMLInputElement; coord: Cell; initial: string } | undefined

    const commit = (data: Table, next?: Cell, remove = false, edit?: boolean) => {
      const pos = this.start
      if (view.state.readOnly || view.state.sliceDoc(pos, pos + this.text.length) !== this.text) return
      editor = undefined
      view.dispatch({
        changes: { from: pos, to: pos + this.text.length, insert: remove ? '' : writeTable(data) },
        effects: resizeColumns.of({ from: pos, widths: remove ? undefined : data.widths }),
        annotations: isolateHistory.of('full'),
        userEvent: 'input.table',
      })
      if (next) {
        const updatedTable = view.dom.querySelector<HTMLElement>('.markdown-table-widget[data-table="' + pos + '"]')
        if (updatedTable) focusCell(updatedTable, next, edit)
      }
    }
    const update = (change: (data: Table) => void, next?: Cell, edit?: boolean) => {
      const copy = structuredClone(data)
      const widths = view.state.field(tableState).widths.get(this.start)
      if (widths) copy.widths = [...widths]
      if (editor && editor.input.value !== editor.initial) copy.rows[editor.coord.row][editor.coord.column] = cellText(editor.input.value)
      change(copy)
      commit(copy, next, false, edit)
    }
    const addRow = (index: number) => update(copy => copy.rows.splice(index, 0, emptyRow(copy)), { row: index, column: active.column })
    const addColumn = (index: number) => update(copy => {
      copy.alignment.splice(index, 0, '')
      copy.rows.forEach(row => row.splice(index, 0, ''))
      if (copy.widths) copy.widths.splice(index, 0, copy.widths[Math.max(0, index - 1)])
    }, { row: active.row, column: index })

    function attachEditor(cell: HTMLTableCellElement, coord: Cell, value: string) {
      active = coord
      if (editor && cell.contains(editor.input)) { editor.input.focus(); return }
      const input = document.createElement('input')
      input.type = 'text'
      input.className = 'markdown-table-cell-input'
      input.value = value.replace(/<br\s*\/?>/gi, ' ')
      const initial = input.value
      input.setAttribute('aria-label', '第 ' + (coord.row + 1) + ' 行第 ' + (coord.column + 1) + ' 列')
      editor = { input, coord, initial }
      cell.append(input)
      const finish = (save: boolean, navigation?: Navigation) => {
        if (editor?.input !== input) return
        editor = undefined
        const result = input.value
        input.remove()
        if (save && (result !== initial || navigation?.change)) update(copy => {
          if (result !== initial) copy.rows[coord.row][coord.column] = cellText(result)
          navigation?.change?.(copy)
        }, navigation?.next, navigation?.edit)
        else if (navigation) focusCell(table, navigation.next, navigation.edit)
      }
      input.addEventListener('blur', () => finish(true), { once: true })
      input.addEventListener('keydown', event => {
        if (event.isComposing) return
        const navigation = navigate(event, coord, data)
        if (!navigation && event.key !== 'Enter' && event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        finish(event.key !== 'Escape', navigation ?? { next: coord })
      })
      input.focus()
    }

    const tableActions = (): TableAction[] => {
      const { row, column } = active
      return [
        { label: '上方插入行', disabled: row === 0, run: () => addRow(row) },
        { label: '下方插入行', run: () => addRow(row + 1) },
        { label: '左侧插入列', run: () => addColumn(column) },
        { label: '右侧插入列', run: () => addColumn(column + 1) },
        { label: '向上移动表格行', separator: true, disabled: row < 2, run: () => update(copy => {
          [copy.rows[row - 1], copy.rows[row]] = [copy.rows[row], copy.rows[row - 1]]
        }, { row: row - 1, column }) },
        { label: '向下移动表格行', disabled: row === 0 || row >= data.rows.length - 1, run: () => update(copy => {
          [copy.rows[row + 1], copy.rows[row]] = [copy.rows[row], copy.rows[row + 1]]
        }, { row: row + 1, column }) },
        ...([-1, 1] as const).map(offset => ({
          label: offset < 0 ? '向左移动表格列' : '向右移动表格列',
          disabled: column + offset < 0 || column + offset >= data.alignment.length,
          run: () => update(copy => {
            const other = column + offset
            const swap = <T>(list: T[]) => { [list[column], list[other]] = [list[other], list[column]] }
            copy.rows.forEach(swap)
            swap(copy.alignment)
            if (copy.widths) swap(copy.widths)
          }, { row, column: column + offset }),
        })),
        ...(['left', 'center', 'right'] as const).map((side, index) => ({
          label: ['左对齐', '居中', '右对齐'][index], separator: index === 0,
          run: () => update(copy => { copy.alignment[column] = side }, active),
        })),
        { label: '复制表格', separator: true, run: () => { void navigator.clipboard.writeText(this.text).catch(() => {}) } },
        { label: '格式化表格源码', run: () => update(() => {}) },
        { label: '删除行', disabled: row === 0, run: () => update(copy => copy.rows.splice(row, 1)) },
        { label: '删除列', disabled: data.alignment.length === 1, run: () => update(copy => {
          copy.alignment.splice(column, 1)
          copy.rows.forEach(row => row.splice(column, 1))
          copy.widths?.splice(column, 1)
        }) },
        { label: '删除表格', run: () => commit(data, undefined, true) },
      ]
    }

    function openMenu(x: number, y: number) {
      if (view.state.readOnly) return
      const actions = tableActions()
      const menu: ContextMenuItem[] = actions.map(({ label, disabled, separator }, id) => ({ label, disabled, separator, id }))
      void window.desktop.markdownContextMenu(x, y, menu)
        .then(id => { if (id !== null && figure.isConnected && !actions[id]?.disabled) actions[id]?.run() })
        .catch(() => {})
    }

    const iconButton = (icon: LucideIcon, label: string, action: (button: HTMLButtonElement) => void) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.title = label
      button.setAttribute('aria-label', label)
      button.className = 'icon-button'
      button.innerHTML = renderToStaticMarkup(createElement(icon, { size: 13, 'aria-hidden': true }))
      button.addEventListener('mousedown', event => { if (editor) event.preventDefault() })
      button.addEventListener('click', () => action(button))
      return button
    }

    let addAfterRow: HTMLButtonElement | undefined
    let addAfterColumn: HTMLButtonElement | undefined
    if (!this.readOnly) {
      const bar = document.createElement('div')
      bar.className = 'markdown-table-tools'
      bar.setAttribute('role', 'toolbar')
      bar.setAttribute('aria-label', '表格工具栏')
      bar.append(iconButton(MoreHorizontal, '表格操作', element => {
        const rect = element.getBoundingClientRect()
        openMenu(rect.left, rect.bottom)
      }), iconButton(Code2, '编辑表格源码', () => {
        editor?.input.blur()
        view.dispatch({ selection: { anchor: this.start }, scrollIntoView: true })
        view.focus()
      }))
      addAfterRow = iconButton(Plus, '下方插入行', () => addRow(active.row + 1))
      addAfterColumn = iconButton(Plus, '右侧插入列', () => addColumn(active.column + 1))
      addAfterRow.classList.add('markdown-add-row')
      addAfterColumn.classList.add('markdown-add-column')
      addAfterRow.hidden = addAfterColumn.hidden = true
      figure.append(bar, addAfterRow, addAfterColumn)
      scroll.addEventListener('scroll', positionTools)
      figure.addEventListener('pointerleave', hideTools)
      figure.addEventListener('focusout', event => {
        if (!(event.relatedTarget instanceof Node) || !figure.contains(event.relatedTarget)) hideTools()
      })
    }

    function hideTools() {
      if (addAfterRow && addAfterColumn) addAfterRow.hidden = addAfterColumn.hidden = true
    }

    function positionTools() {
      if (!addAfterRow || addAfterRow.hidden || !addAfterColumn) return
      const row = table.rows[active.row]
      const header = head.rows[0]?.cells[active.column]
      if (!row || !header) return
      const bounds = figure.getBoundingClientRect()
      const headerBounds = header.getBoundingClientRect()
      addAfterRow.style.top = row.getBoundingClientRect().bottom - bounds.top + 'px'
      addAfterColumn.style.left = headerBounds.right - bounds.left + 'px'
      addAfterColumn.hidden = headerBounds.right > bounds.right + 1 || headerBounds.right < bounds.left + 8
    }

    function showTools(coord: Cell) {
      active = coord
      if (!addAfterRow) return
      addAfterRow.hidden = false
      positionTools()
    }

    for (const [rowIndex, values] of data.rows.entries()) {
      const row = (rowIndex === 0 ? head : body).insertRow()
      for (const [column, text] of values.entries()) {
        const cell = document.createElement(rowIndex === 0 ? 'th' : 'td')
        if (rowIndex === 0) cell.scope = 'col'
        cell.style.textAlign = data.alignment[column] || 'left'
        const preview = document.createElement('span')
        preview.className = 'markdown-table-cell-preview'
        this.renderPreview(preview, text, rowIndex * data.alignment.length + column)
        cell.append(preview)
        row.append(cell)
        cell.dataset.row = String(rowIndex)
        cell.dataset.column = String(column)
        if (rowIndex === this.match?.row && column === this.match.column) cell.setAttribute('data-table-search-match', '')
        if (this.readOnly) continue
        if (rowIndex === 0) cell.append(columnResizeHandle(table, column, widths => {
          if (figure.isConnected) view.dispatch({ effects: resizeColumns.of({ from: this.start, widths }) })
        }, () => { positionTools(); view.requestMeasure() }))
        cell.tabIndex = 0
        const coord = { row: rowIndex, column }
        cell.addEventListener('focus', () => showTools(coord))
        cell.addEventListener('pointerenter', () => showTools(coord))
        cell.addEventListener('click', event => { event.preventDefault(); attachEditor(cell, coord, text) })
        cell.addEventListener('keydown', event => {
          if (event.target !== cell || event.isComposing) return
          const navigation = event.key === 'Tab' ? undefined : navigate(event, coord, data)
          if (!navigation && event.key !== 'Enter' && event.key !== 'F2') return
          event.preventDefault()
          event.stopPropagation()
          if (navigation?.change) update(navigation.change, navigation.next, navigation.edit)
          else if (navigation) focusCell(table, navigation.next, navigation.edit)
          else attachEditor(cell, coord, text)
        })
        cell.addEventListener('contextmenu', event => {
          event.preventDefault(); event.stopPropagation(); active = coord; openMenu(event.clientX, event.clientY)
        })
      }
    }
    scroll.append(table)
    figure.append(scroll)
    return figure
  }
}

type TableRange = { from: number; to: number; text: string } & NonNullable<ReturnType<typeof parseTable>>

function tableRanges(state: EditorState, previous: TableRange[] = []) {
  const tables: TableRange[] = []
  const reusable = new Map(previous.map(table => [table.text, table]))
  function add(from: number, to: number) {
    const text = state.sliceDoc(from, to)
    const parsed = reusable.get(text) ?? parseTable(text)
    if (parsed) tables.push({ from, to, text, data: parsed.data, sourceRows: parsed.sourceRows })
  }
  for (const node of markdownStructure(state).tables) {
    if (node.name === 'Table') {
      if (state.doc.lineAt(node.from).from === node.from) add(node.from, node.to)
      continue
    }
    if (node.name !== 'Paragraph') continue
    const first = state.doc.lineAt(node.from).number
    const last = state.doc.lineAt(node.to).number
    // A delimiter without an opening pipe can be parsed as a list marker.
    const following = node.nextSibling
    const allowListDelimiter = following?.name === 'BulletList' && state.doc.lineAt(following.from).number === last + 1
    const limit = allowListDelimiter ? state.doc.lineAt(following.to).number : last
    for (let line = first; line < limit; line++) {
      const header = state.doc.line(line)
      const delimiter = state.doc.line(line + 1)
      if (line > last || !header.text.includes('|') || !delimiter.text.includes('|') ||
          /^(?: {4}| {0,3}\t)/.test(header.text) || !dividerCells(delimiter.text)) continue
      let end = line + 1
      while (end < limit) {
        const next = state.doc.line(end + 1).text
        if (!next.includes('|') || /^\s*(?:[-+*]|\d{1,9}[.)])\s/.test(next)) break
        // A new header immediately followed by a delimiter starts a separate table.
        if (end + 2 <= limit && dividerCells(state.doc.line(end + 2).text)) break
        end++
      }
      add(header.from, state.doc.line(end).to)
      line = end
    }
  }
  return tables
}

function matchedCell(table: TableRange, range: SelectionRange): Cell | undefined {
  if (range.to < table.from || range.from > table.to) return
  for (const [row, cells] of table.sourceRows.entries()) {
    const column = cells.findIndex(cell => table.from + cell.from < range.to && table.from + cell.to > range.from)
    if (column >= 0) return { row, column }
  }
}

function tableHighlights(state: EditorState, table: TableRange, query: SearchQuery): CellMatches {
  const cursor = query.getCursor(state, table.from, table.to)
  let hit = cursor.next()
  if (hit.done) return noMatches
  const highlights = new Map<number, TableTextMatch[]>()
  const columns = table.data.alignment.length
  for (const [row, cells] of table.sourceRows.entries()) {
    for (const [column, cell] of cells.entries()) {
      const cellFrom = table.from + cell.from, cellTo = table.from + cell.to
      while (!hit.done && hit.value.to <= cellFrom) hit = cursor.next()
      const matches: TableTextMatch[] = []
      while (!hit.done && hit.value.from < cellTo) {
        const { from, to } = hit.value
        const start = Math.max(from, cellFrom)
        const end = Math.min(to, cellTo)
        if (start < end) matches.push({ from: start - cellFrom, to: end - cellFrom,
          selected: state.selection.ranges.some(range => range.from === from && range.to === to) })
        if (to > cellTo) break
        hit = cursor.next()
      }
      if (matches.length) highlights.set(row * columns + column, matches)
      if (hit.done) return highlights
    }
  }
  return highlights
}

function decorations(state: EditorState, tables: TableRange[], widths: Map<number, number[]>, searchSelection: boolean): DecorationSet {
  const query = searchPanelOpen(state) ? getSearchQuery(state) : undefined
  const match = searchSelection && query?.valid ? state.selection.main : undefined
  return Decoration.set(tables.flatMap(table => {
    const { from, to, text, data } = table
    if (!state.readOnly && !searchSelection && state.selection.ranges.some(range => range.from <= to && range.to >= from)) return []
    const highlights = query?.valid ? tableHighlights(state, table, query) : noMatches
    const widget = new EditableTable(from, text, data, state.readOnly, match && matchedCell(table, match), widths.get(from), highlights)
    return Decoration.replace({ block: true, widget }).range(from, to)
  }))
}

const tableState = StateField.define({
  create(state) {
    const tables = tableRanges(state)
    const widths = new Map<number, number[]>()
    return { tables, widths, searchSelection: false, ranges: decorations(state, tables, widths, false) }
  },
  update(value, transaction) {
    const { state, startState } = transaction
    const changed = transaction.docChanged || syntaxTree(startState) !== syntaxTree(state)
    const tables = changed ? tableRanges(state, value.tables) : value.tables
    const searchSelection = transaction.selection
      ? transaction.isUserEvent('select.search') || transaction.isUserEvent('input.replace') : value.searchSelection
    const resized = transaction.effects.filter(effect => effect.is(resizeColumns))
    let widths = value.widths
    if ((changed && widths.size) || resized.length) {
      widths = new Map()
      for (const old of value.tables) {
        const stored = value.widths.get(old.from)
        if (!stored) continue
        const from = transaction.changes.mapPos(old.from, 1)
        if (from < transaction.changes.mapPos(old.to, -1)) widths.set(from, stored)
      }
      for (const { value: { from, widths: sizes } } of resized) {
        if (sizes) widths.set(from, sizes)
        else widths.delete(from)
      }
      const columns = new Map(tables.map(table => [table.from, table.data.alignment.length]))
      for (const [from, sizes] of widths) if (sizes.length !== columns.get(from)) widths.delete(from)
    }
    const touches = (s: EditorState) => s.selection.ranges.some(range =>
      tables.some(table => range.from <= table.to && range.to >= table.from))
    return changed || resized.length || searchSelection !== value.searchSelection ||
      transaction.selection && (touches(startState) || touches(state)) || startState.readOnly !== state.readOnly ||
      searchPanelOpen(startState) !== searchPanelOpen(state) ||
      searchPanelOpen(state) && !getSearchQuery(startState).eq(getSearchQuery(state))
      ? { tables, widths, searchSelection, ranges: decorations(state, tables, widths, searchSelection) } : value
  },
  provide: field => EditorView.decorations.from(field, value => value.ranges),
})

const tableCellPointer = ViewPlugin.define(view => {
  function finishAtRightMargin(event: MouseEvent) {
    if (event.defaultPrevented || event.button !== 0) return
    const input = view.root.activeElement
    if (!(input instanceof HTMLInputElement) || !input.classList.contains('markdown-table-cell-input') ||
        !view.contentDOM.contains(input)) return
    const scroll = input.closest('.markdown-table-scroll')
    const table = input.closest('table')
    const widget = input.closest('.markdown-table-widget')
    if (!scroll || !table || !widget) return
    const { top, bottom } = widget.getBoundingClientRect()
    const right = Math.min(scroll.getBoundingClientRect().right, table.getBoundingClientRect().right)
    if (event.clientX <= right || event.clientY < top || event.clientY >= bottom) return
    // The editor maps clicks beside a replaced block to its source position.
    event.preventDefault()
    input.blur()
  }
  view.dom.addEventListener('mousedown', finishAtRightMargin, true)
  return { destroy: () => view.dom.removeEventListener('mousedown', finishAtRightMargin, true) }
})

const scrollToTableMatch = EditorView.scrollHandler.of((view, range) => {
  const { searchSelection } = view.state.field(tableState)
  if (!searchSelection || !range.eq(view.state.selection.main)) return false
  const match = view.contentDOM.querySelector('[data-table-search-match]')
  match?.scrollIntoView({ block: 'center', inline: 'nearest' })
  return !!match
})

export const markdownTable = [tableState, tableCellPointer, scrollToTableMatch]

export function insertTable(view: EditorView, rowCount: number, columnCount: number) {
  if (view.state.readOnly) return
  const align = Array<Alignment>(columnCount).fill('')
  const header = Array.from({ length: columnCount }, (_, index) => '列 ' + (index + 1))
  const rows = [header, ...Array.from({ length: rowCount - 1 }, () => header.map(() => ''))]
  const line = view.state.doc.lineAt(view.state.selection.main.to)
  const insert = (line.length ? '\n\n' : '') + writeTable({ rows, alignment: align }) + '\n\n'
  view.dispatch({
    changes: { from: line.to, insert }, selection: { anchor: line.to + insert.length },
    annotations: isolateHistory.of('full'), scrollIntoView: true, userEvent: 'input.table',
  })
  view.focus()
}
