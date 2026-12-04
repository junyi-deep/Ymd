import { GFM, parser } from '@lezer/markdown'
import { diffChars } from 'diff'

export type TableTextMatch = { from: number; to: number; selected: boolean }

export function sameTableMatches(a: readonly TableTextMatch[], b: readonly TableTextMatch[]) {
  return a === b || a.length === b.length && a.every((match, i) =>
    match.from === b[i].from && match.to === b[i].to && match.selected === b[i].selected)
}

const inlineParser = parser.configure(GFM)

function maskHiddenSyntax(source: string) {
  // Prefix text so an HTML tag at the start of a cell is parsed as inline Markdown.
  const prefix = 'x '
  let offset = 0
  const parts: string[] = []
  inlineParser.parse(prefix + source).iterate({ enter(node) {
    if (node.name !== 'HTMLTag' && node.name !== 'Comment' && node.name !== 'Image' && node.name !== 'LinkTitle' &&
        !(node.name === 'URL' && node.node.parent?.name === 'Link')) return
    parts.push(source.slice(offset, node.from - prefix.length), '\0'.repeat(node.to - node.from))
    offset = node.to - prefix.length
    return false
  } })
  return parts.join('') + source.slice(offset)
}

function projectMatches(source: string, rendered: string, matches: readonly TableTextMatch[]) {
  if (source === rendered) return matches
  const ranges: TableTextMatch[] = []
  // Search offsets refer to Markdown. Map the parts that survive inline rendering onto the preview.
  const changes = diffChars(maskHiddenSyntax(source), rendered, { timeout: 20 })
  if (!changes) return ranges
  let raw = 0, visible = 0, index = 0
  for (const change of changes) {
    const length = change.value.length
    if (!change.added && !change.removed) {
      const end = raw + length
      while (index < matches.length && matches[index].from < end) {
        const match = matches[index]
        const from = Math.max(raw, match.from)
        const to = Math.min(end, match.to)
        if (from < to) ranges.push({ from: visible + from - raw, to: visible + to - raw, selected: match.selected })
        if (match.to > end) break
        index++
      }
    }
    if (!change.added) raw += length
    if (!change.removed) visible += length
  }
  return ranges
}

export function highlightTableMatches(preview: HTMLElement, source: string, matches: readonly TableTextMatch[]) {
  if (!matches.length) return
  const ranges = projectMatches(source, preview.textContent ?? '', matches)
  if (!ranges.length) return

  const walker = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text)
  let start = 0
  let index = 0
  for (const node of nodes) {
    const end = start + node.length
    if (index === ranges.length) break
    if (ranges[index].from < end) {
      const fragment = document.createDocumentFragment()
      let offset = 0
      while (index < ranges.length && ranges[index].from < end) {
        const match = ranges[index]
        const from = Math.max(start, match.from) - start
        const to = Math.min(end, match.to) - start
        fragment.append(node.data.slice(offset, from))
        const mark = document.createElement('span')
        mark.className = match.selected ? 'cm-searchMatch cm-searchMatch-selected' : 'cm-searchMatch'
        mark.textContent = node.data.slice(from, to)
        fragment.append(mark)
        offset = to
        if (match.to > end) break
        index++
      }
      fragment.append(node.data.slice(offset))
      node.replaceWith(fragment)
    }
    start = end
  }
}
