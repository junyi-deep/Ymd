import { useRef, useState, type ComponentProps } from 'react'
import { Excalidraw, MainMenu, serializeAsJSON } from '@excalidraw/excalidraw'
import '@excalidraw/excalidraw/index.css'

type Scene = Exclude<ComponentProps<typeof Excalidraw>['initialData'], Function | PromiseLike<unknown> | null | undefined>
type SceneChange = NonNullable<ComponentProps<typeof Excalidraw>['onChange']>
type BinaryFile = Parameters<SceneChange>[2][string]

// Excalidraw notifies on pan, zoom, hover and selection too. Elements can be
// mutated in place, so remember ordered revisions, not array or object identity.
function sceneChanges(write: (content: string) => void): SceneChange {
  const revisions: { id: string; version: number; nonce: number; file?: BinaryFile; fileId?: string | null }[] = []
  let previousState: string | undefined
  let previousContent: string | undefined
  return (elements, appState, files) => {
    // Let the SDK decide which appState fields are part of a local file.
    const state = serializeAsJSON([], appState, {}, 'local')
    let changed = previousState !== state
    let index = 0
    for (const element of elements) {
      if (element.isDeleted) continue
      const { id, version, versionNonce: nonce } = element
      const fileId = element.type === 'image' ? element.fileId : undefined
      const file = fileId ? files[fileId] : undefined
      const old = revisions[index]
      if (!old || old.id !== id || old.version !== version || old.nonce !== nonce ||
          old.fileId !== fileId || old.file?.dataURL !== file?.dataURL || old.file?.version !== file?.version ||
          old.file?.mimeType !== file?.mimeType || old.file?.created !== file?.created ||
          old.file?.lastRetrieved !== file?.lastRetrieved || old.file?.id !== file?.id) {
        revisions[index] = { id, version, nonce, fileId, file: file && { ...file } }
        changed = true
      }
      index++
    }
    if (!changed && index === revisions.length) return
    revisions.length = index
    previousState = state
    const content = serializeAsJSON(elements, appState, files, 'local')
    const old = previousContent
    previousContent = content
    if (old !== undefined && old !== content) write(content)
  }
}

function readScene(text: string): Scene | undefined {
  try {
    const scene = JSON.parse(text.replace(/^\uFEFF/, ''))
    if (scene?.type !== 'excalidraw' || !Array.isArray(scene.elements) ||
      scene.elements.some((element: unknown) => !element || typeof element !== 'object') ||
      (scene.appState != null && (typeof scene.appState !== 'object' || Array.isArray(scene.appState))) ||
      (scene.files != null && (typeof scene.files !== 'object' || Array.isArray(scene.files)))) return
    return { elements: scene.elements, appState: scene.appState ?? {}, files: scene.files ?? {}, scrollToContent: true }
  } catch {
    return undefined
  }
}

export default function DrawingEditor({ text, dark, onChange, backup, reveal }: {
  text: string; dark: boolean; onChange: (text: string) => void; backup: () => void; reveal: () => void
}) {
  const [scene] = useState(() => readScene(text))
  const change = useRef(onChange)
  change.current = onChange
  const [handleChange] = useState(() => sceneChanges(content => change.current(content)))
  if (!scene) return <div className="editor-empty">
    <h2>无法读取绘图</h2>
    <p>此文件需要有效的 Excalidraw 场景 JSON。可以用文本编辑器检查原文件，或先另存副本。</p>
    <div className="editor-empty-actions">
      <button type="button" className="tool-button" onClick={backup}>另存原文件副本</button>
      <button type="button" className="tool-button" onClick={reveal}>在文件管理器中显示原文件</button>
    </div>
  </div>
  return <div className="drawing-editor">
    <Excalidraw initialData={scene} theme={dark ? 'dark' : 'light'} langCode="zh-CN"
      onChange={handleChange}>
      <MainMenu>
        <MainMenu.DefaultItems.Export />
        <MainMenu.DefaultItems.SaveAsImage />
        <MainMenu.DefaultItems.Help />
        <MainMenu.DefaultItems.ClearCanvas />
      </MainMenu>
    </Excalidraw>
  </div>
}
