import { countColumn, EditorState, Facet, StateField, type Range } from '@codemirror/state'
import { markdownStructure } from './markdownStructure'
import { syntaxTree } from '@codemirror/language'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import { defaultPreferences, type CodeBlockPreferences } from '../../shared/contracts'
import { Pencil, Trash2 } from 'lucide-react'
import { CodePreview } from './markdownCodePreview'
import { codeButton, codeDisplayButtons, copyCodeButton } from './codeToolbar'
import { closedCodeFence, codeDisplayOverrides, codeNodeAt, deleteCodeBlock, toggleCodeDisplay } from './markdownCodeEditing'
import { createCodeLanguagePicker, replaceCodeLanguage } from './codeCard'
import { MarkdownHtmlPreview } from './markdownHtmlPreview'
import { indentListCode, markdownBlockFrame } from './markdownBlockFrame'
import { displayMath, mountBlockPreview } from './markdownPreviewMedia'
import { diagramKind, type PreviewBlockKind } from './renderDiagram'

class RenderedBlock extends WidgetType {
  private cancel?: () => void
  destroy() { this.cancel?.() }
  constructor(readonly code: string, readonly kind: PreviewBlockKind, readonly readOnly: boolean,
    readonly indent = '', readonly marker = '', readonly openingOffset = 0) { super() }

  eq(other: RenderedBlock) {
    return this.code === other.code && this.kind === other.kind && this.readOnly === other.readOnly &&
      this.indent === other.indent && this.marker === other.marker && this.openingOffset === other.openingOffset
  }

  toDOM(view: EditorView) {
    const figure = document.createElement('figure')
    const edit = () => {
      const line = view.state.doc.lineAt(view.posAtDOM(figure))
      const next = view.state.doc.line(Math.min(line.number + 1, view.state.doc.lines))
      view.dispatch({ selection: { anchor: next.from }, scrollIntoView: true })
      view.focus()
    }
    const actions: HTMLElement[] = []
    if (!this.readOnly) {
      const pencil = codeButton(this.kind === 'math' ? '编辑公式' : '编辑图表', Pencil, edit)
      pencil.classList.add('mermaid-edit')
      actions.push(pencil)
      if (this.kind !== 'math') actions.push(codeButton('删除代码块', Trash2, () => deleteCodeBlock(view, view.posAtDOM(figure) + this.openingOffset)))
    }
    this.cancel = mountBlockPreview(figure, this.code, this.kind, view.scrollDOM, {
      actions, editDiagram: this.readOnly ? undefined : edit, measure: () => view.requestMeasure(),
    })
    const frame = markdownBlockFrame(figure)
    indentListCode(frame, this.indent, this.marker)
    return frame
  }
}

function codeText(state: EditorState, node: SyntaxNode, closed: boolean) {
  let line = state.doc.lineAt(node.from).number + Number(node.name === 'FencedCode')
  let code = ''
  for (const part of node.getChildren('CodeText')) {
    const start = state.doc.lineAt(part.from).number
    code += '\n'.repeat(Math.max(0, start - line)) + state.sliceDoc(part.from, part.to)
    line = state.doc.lineAt(part.to).number
  }
  return code + '\n'.repeat(Math.max(0, state.doc.lineAt(node.to).number - Number(closed) - line))
}

function codeLanguageRange(node: SyntaxNode) {
  const mark = node.name === 'FencedCode' && node.getChild('CodeMark')
  if (!mark) return
  const info = node.getChild('CodeInfo')
  return { from: info?.from ?? mark.to, to: info?.to ?? mark.to }
}

class CodeEditToolbar extends WidgetType {
  constructor(readonly opening: number, readonly info: string, readonly fenced: boolean, readonly deletable: boolean,
    readonly options: CodeBlockPreferences, readonly indent: string) { super() }

  eq(other: CodeEditToolbar) {
    return this.indent === other.indent && this.opening === other.opening && this.info === other.info && this.fenced === other.fenced && this.deletable === other.deletable &&
      this.options.lineNumbers === other.options.lineNumbers && this.options.wrap === other.options.wrap
  }

  toDOM(view: EditorView) {
    const bar = document.createElement('div')
    bar.className = 'md-code-header md-code-edit-header'
    if (this.indent) bar.style.marginInlineStart = this.indent
    bar.dataset.codeOpening = String(this.opening)
    bar.setAttribute('role', 'toolbar')
    bar.ariaLabel = '代码块编辑工具栏'
    const readNode = () => {
      const node = codeNodeAt(view.state, this.opening, 1)
      return node?.from === this.opening ? node : undefined
    }
    if (this.fenced) bar.append(createCodeLanguagePicker(this.info, value => {
      const node = readNode()
      const range = node && codeLanguageRange(node)
      if (!range || view.state.readOnly) return
      const info = view.state.sliceDoc(range.from, range.to)
      view.dispatch({ changes: { ...range, insert: replaceCodeLanguage(info, value) }, userEvent: 'input' })
    }, () => view.focus()))
    else {
      const caption = document.createElement('span')
      caption.textContent = '纯文本'
      bar.append(caption)
    }
    bar.append(...codeDisplayButtons(this.options, option => toggleCodeDisplay(view, this.opening, option, !this.options[option])))
    bar.append(copyCodeButton(() => {
      const node = readNode()
      if (node) return codeText(view.state, node, closedCodeFence(node))
    }))
    if (this.deletable) bar.append(codeButton('删除代码块', Trash2, () => deleteCodeBlock(view, this.opening)))
    return bar
  }
}

export const codeBlockPreferences = Facet.define<CodeBlockPreferences, CodeBlockPreferences>({
  combine: values => values[0] ?? defaultPreferences.codeBlocks,
})

function previews(state: EditorState, atOpening: boolean): DecorationSet {
  const ranges: Range<Decoration>[] = []
  const defaults = state.facet(codeBlockPreferences)
  const overrides = state.field(codeDisplayOverrides)
  for (const node of markdownStructure(state).previews) {
    if (node.name === 'HTMLBlock') {
      const start = state.doc.lineAt(node.from).from
      const to = state.doc.lineAt(node.to).to
      const source = state.sliceDoc(node.from, node.to)
      const editing = !state.readOnly && state.selection.ranges.some(range => range.from < to && range.to > start)
      if (!editing && /^ {0,3}$/.test(state.sliceDoc(start, node.from))) {
        ranges.push(Decoration.replace({ block: true, widget: new MarkdownHtmlPreview(source, true, state.readOnly) }).range(start, to))
      }
      continue
    }
    if (node.name === 'Paragraph') {
      const raw = state.sliceDoc(node.from, node.to)
      const math = displayMath.exec(raw)
      if (!math || state.doc.lineAt(node.from).from !== node.from ||
        state.selection.ranges.some(range => !state.readOnly && range.from <= node.to && range.to >= node.from)) continue
      ranges.push(Decoration.replace({ block: true, widget: new RenderedBlock(math[1], 'math', state.readOnly) }).range(node.from, node.to))
      continue
    }
    if (node.name !== 'FencedCode' && node.name !== 'CodeBlock') continue
    const fenced = node.name === 'FencedCode'
    const info = node.getChild('CodeInfo')
    const closed = closedCodeFence(node)
    const last = state.doc.lineAt(node.to)
    const to = closed && !state.sliceDoc(node.to, last.to).trim() ? last.to : node.to
    const from = state.doc.lineAt(node.from)
    const prefix = state.sliceDoc(from.from, node.from)
    const inList = node.parent?.name === 'ListItem'
    const columns = inList ? countColumn(prefix, state.tabSize) : 0
    const indent = columns ? `calc(var(--document-font-size, 16px) * ${columns / 2})` : ''
    const marker = inList ? prefix.trim().replace(/[-+*](?=\s|$)/g, '•') : ''
    const firstCaret = fenced && atOpening ? node.from : node.from + 1
    const lastCaret = closed ? to - 1 : to
    const inside = !state.readOnly && state.selection.ranges.some(range =>
      range.empty ? range.from >= firstCaret && range.from <= lastCaret
        : range.from < to && range.to > node.from)
    const language = info ? state.sliceDoc(info.from, info.to).trim() : ''
    const options = { ...defaults, ...overrides.get(node.from) }
    if (inside) {
      const active = state.selection.main
      if (active.from >= node.from && active.to <= to) {
        ranges.push(Decoration.widget({ block: true, side: -1,
          widget: new CodeEditToolbar(node.from, language, fenced, !fenced || closed, options, indent) }).range(from.from))
        const firstLine = from.number + Number(fenced)
        for (let number = from.number; number <= last.number; number++) {
          const line = state.doc.line(number)
          const attributes: Record<string, string> = {}
          if (number >= firstLine && number <= last.number - Number(closed)) {
            attributes.class = 'md-code-block' + (options.wrap ? ' md-code-wrap' : ' md-code-nowrap')
            if (options.lineNumbers) attributes['data-code-line'] = String(number - firstLine + 1)
          }
          if (indent) {
            // Keep the source prefix editable in the gutter without indenting the code twice.
            const leading = number === from.number ? columns : Math.min(columns, countColumn(/^[ \t>]*/.exec(line.text)![0], state.tabSize))
            attributes.style = `margin-inline-start: ${indent}; text-indent: -${leading}ch`
          }
          if (attributes.class || indent) ranges.push(Decoration.line({ attributes }).range(line.from))
        }
      }
      continue
    }
    if (fenced && !closed) continue
    const blocks = node.getChildren('CodeText')
    const code = codeText(state, node, closed)
    const kind = diagramKind(language)
    if (kind && code.trim()) {
      const start = inList ? from.from : node.from
      const widget = new RenderedBlock(code.trim(), kind, state.readOnly, indent, marker, node.from - start)
      ranges.push(Decoration.replace({ block: true, widget }).range(start, to))
    } else {
      const start = inList || /^[ \t>]*$/.test(prefix) ? from.from : node.from
      const codeStart = blocks[0]?.from ?? (closed && last.number === from.number + 1 ? from.to :
        state.doc.line(Math.min(from.number + 1, state.doc.lines)).from)
      const editAt = Math.min(Math.max(node.from + 1, codeStart), to - 1)
      const languageRange = codeLanguageRange(node)
      const lineOffsets = code.split('\n').map((text, index) => {
        const source = state.doc.line(from.number + Number(fenced) + index)
        return (text && source.text.endsWith(text) ? source.to - text.length : source.from) - start
      })
      const widget = new CodePreview({ from: start, opening: node.from, editAt, code, language, languageRange, lineOffsets, indent, marker,
        quoteDepth: (prefix.match(/>/g) ?? []).length }, options, state.readOnly)
      ranges.push(Decoration.replace({ block: true, widget }).range(start, to))
    }
  }
  return Decoration.set(ranges, true)
}

export const renderedBlocks = StateField.define({
  create: state => ({ atOpening: false, ranges: previews(state, false) }),
  update(value, transaction) {
    const { startState, state } = transaction
    const atOpening = value.atOpening || !!transaction.selection
    const changed = startState.readOnly !== state.readOnly || transaction.docChanged ||
      startState.facet(codeBlockPreferences) !== state.facet(codeBlockPreferences) ||
      startState.field(codeDisplayOverrides) !== state.field(codeDisplayOverrides) || syntaxTree(startState) !== syntaxTree(state)
    if (!changed) {
      if (!transaction.selection) return value
      const blocks = markdownStructure(state).previews
      const touches = (s: EditorState) => s.selection.ranges.some(range => {
        const start = s.doc.lineAt(range.from).from
        const end = s.doc.lineAt(range.to).to
        let low = 0, high = blocks.length
        while (low < high) {
          const mid = (low + high) >>> 1
          if (blocks[mid].to < start) low = mid + 1
          else high = mid
        }
        return low < blocks.length && blocks[low].from <= end
      })
      if (state.readOnly || !touches(startState) && !touches(state)) return atOpening === value.atOpening ? value : { ...value, atOpening }
    }
    return { atOpening, ranges: previews(state, atOpening) }
  },
  provide: field => EditorView.decorations.from(field, value => value.ranges),
})
