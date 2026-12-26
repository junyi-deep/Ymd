import { syntaxTree } from '@codemirror/language'
import type { EditorState, Text } from '@codemirror/state'
import type { SyntaxNode, Tree } from '@lezer/common'

interface Structure {
  tree: Tree
  previews: SyntaxNode[]
  tables: SyntaxNode[]
  notes: SyntaxNode[]
}

// The parser may extend a partially parsed document without a text edit.
// Share one scan among block decorations and invalidate on either change.
const structures = new WeakMap<Text, Structure>()

export function markdownStructure(state: EditorState): Structure {
  const tree = syntaxTree(state)
  const cached = structures.get(state.doc)
  if (cached?.tree === tree) return cached
  const index: Structure = { tree, previews: [], tables: [], notes: [] }
  const source = state.doc.sliceString(0, tree.length)
  const hasNotes = source.includes('[^')
  tree.iterate({ enter(node) {
    switch (node.name) {
      case 'Frontmatter':
        return false
      case 'FencedCode':
      case 'CodeBlock':
      case 'HTMLBlock':
        index.previews.push(node.node)
        return false
      case 'Paragraph': {
        const text = source.slice(node.from, node.to)
        if (text.startsWith('$$')) index.previews.push(node.node)
        // A GFM delimiter can be parsed as a list. The fallback table
        // detector only inspects paragraphs with at least one pipe.
        if (text.includes('|') && node.node.parent?.name === 'Document') index.tables.push(node.node)
        return hasNotes && text.includes('[^')
      }
      case 'Table':
        // With YAML, Lezer nests the Markdown Document below a wrapper.
        if (node.node.parent?.name === 'Document') index.tables.push(node.node)
        return hasNotes
      case 'FootnoteDefinition':
      case 'FootnoteReference':
        index.notes.push(node.node)
        return false
    }
  } })
  structures.set(state.doc, index)
  return index
}
