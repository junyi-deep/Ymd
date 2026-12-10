const assert = require('node:assert/strict')
const { once } = require('node:events')
const { mkdirSync, mkdtempSync, writeFileSync, existsSync, readFileSync } = require('node:fs')
const { setTimeout: delay } = require('node:timers/promises')
const path = require('node:path')
const os = require('node:os')
const { app } = require('electron')

const profile = mkdtempSync(path.join(os.tmpdir(), 'ymd-journal-outline-'))
app.setPath('home', profile)
app.setPath('userData', profile)
const documents = path.join(profile, '.ymd', 'documents')
const journals = path.join(profile, '.ymd', 'journals')
mkdirSync(path.join(documents, 'Folder'), { recursive: true })
mkdirSync(journals)
const preferencesFile = path.join(profile, 'preferences.json')
writeFileSync(preferencesFile, '{"autoCheckUpdates":false,"autoSave":false,"remoteImages":false,"codeBlocks":{"lineNumbers":false},"outlineCodeLineNumbers":true}')
const day = (age, contents) => {
  const date = new Date()
  date.setDate(date.getDate() - age)
  const stamp = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
  const file = path.join(journals, stamp + '.md')
  writeFileSync(file, contents)
  return file
}
const today = day(0, '1. **Drag alpha**\n   - Nested block\n     - Third level\n1. Drag beta')
const recentBlank = day(3, '-\n')
const olderBlank = day(4, '')
const recentText = day(2, 'Keep this')
const url = 'https://example.com/very/long/destination?unneeded=abcdef123456789'
writeFileSync(path.join(documents, 'Folder', 'Link and code.md'), [
  '- [Readable label](' + url + ')', '- [xxx](https://xxx.xxx.com)', '- ' + url, '- ```js', '  const answer = 42', '  ```',
].join('\n'))
const emptyFile = path.join(documents, 'Empty.md')
writeFileSync(emptyFile, '')
const codeFile = path.join(documents, 'Long code.md')
const code = Array.from({ length: 120 }, (_, index) => 'code line ' + (index + 1))
const codeBlock = ['1. ```text', ...code.map(line => '   ' + line), '   ```', '   - Keep child'].join('\n')
writeFileSync(codeFile, codeBlock + '\n2. Keep sibling')

async function check(window) {
  const { webContents: web } = window
  let run = script => web.executeJavaScript(script)
  const query = selector => `document.querySelector(${JSON.stringify(selector)})`
  const wait = async (predicate, label) => {
    for (let attempt = 0; attempt < 130; attempt++) {
      const value = await predicate()
      if (value) return value
      await delay(45)
    }
    throw new Error(label)
  }
  const has = selector => run(`Boolean(${query(selector)})`)
  const click = async selector => {
    await wait(() => has(selector), selector)
    await run(query(selector) + '.click()')
  }
  const menu = async label => {
    const item = `[...document.querySelectorAll('[role=menuitem]')].find(item => item.textContent.trim() === ${JSON.stringify(label)})`
    await wait(() => run(`Boolean(${item})`), label)
    await run(item + '.click()')
  }
  const key = (key, mod = false, shiftKey = false) => run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)},
    bubbles: true, cancelable: true, shiftKey: ${shiftKey}, ${process.platform === 'darwin' ? 'metaKey' : 'ctrlKey'}: ${mod} }))`)
  const input = (selector, text) => run(`(() => {
    const input = ${query(selector)}
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, ${JSON.stringify(text)})
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }))
  })()`)
  await click('.journal-nav')
  await wait(() => has('.journal-editor .outline-preview'), 'Today opens in outline mode')
  assert.equal(JSON.parse(readFileSync(preferencesFile, 'utf8')).remoteImages, true, 'Startup enables remote images for legacy preferences')
  await wait(() => !existsSync(recentBlank), 'The default cleanup removes a blank note within three days')
  for (const file of [today, olderBlank, recentText]) assert.ok(existsSync(file))
  assert.deepEqual(await run("[...document.querySelectorAll('.outline-bullet[data-number]')].map(node => node.dataset.number)"), ['1.', '2.'])
  assert.equal(await has('.outline-add'), false)
  const widths = []
  for (const [label, width] of [['窄', 'narrow'], ['标准', 'normal'], ['宽', 'wide']]) {
    await click('.journal-day-actions [aria-label="页宽设置"]')
    await menu(label)
    await wait(() => JSON.parse(readFileSync(preferencesFile, 'utf8')).outlinePageWidth === width, label + ' width saved')
    const editor = query(`.journal-stream[data-width="${width}"] .journal-editor .outline-content`)
    widths.push(await wait(() => run(`${editor}?.getBoundingClientRect().width`), label + ' width rendered'))
  }
  assert.ok(widths[0] < widths[1] && widths[1] <= widths[2], widths.join(' ≤ '))
  await click('[aria-label="显示层级"]')
  const slider = query('input[aria-label="展开到指定层级"]')
  const depth = value => run(`Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(${slider}, ${value});
    ${slider}.dispatchEvent(new Event('input', { bubbles: true }))`)
  await depth(1)
  await wait(() => run("document.querySelectorAll('[data-outline-block]').length === 2"), 'Level one hides both nested blocks')
  await depth(3)
  await wait(() => run("document.querySelectorAll('[data-outline-block]').length === 4"), 'Level three reveals the whole branch')
  await key('Escape')
  const selectText = () => run(`(() => {
    const previews = [...document.querySelectorAll('.outline-preview')]
    const first = previews[0].querySelector('strong').firstChild
    const last = previews.at(-1).querySelector('p').firstChild
    previews[0].focus()
    document.getSelection().setBaseAndExtent(first, 0, last, last.length)
  })()`)
  await run('void (navigator.clipboard.writeText = async text => { window.copiedText = text })')
  await selectText()
  await run("document.querySelector('.outline-preview').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))")
  await menu('复制')
  await menu('复制为纯文本')
  assert.equal(await run('window.copiedText'), 'Drag alpha\n\tNested block\n\t\tThird level\nDrag beta')
  await selectText()
  await run("document.querySelector('.outline-preview').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))")
  await menu('复制')
  await menu('复制为 Markdown')
  assert.equal(await run('window.copiedText'), '1. **Drag alpha**\n   - Nested block\n     - Third level\n1. Drag beta')
  await selectText()
  await key('c', true)
  assert.match(await run('window.copiedText'), /^Drag alpha\b[\s\S]*Drag beta$/)
  await key('Backspace')
  await wait(() => run("!document.querySelector('.journal-editor').textContent.includes('Drag alpha')"), 'Backspace deletes the selected text')
  await key('z', true)
  await wait(() => run("document.querySelector('.journal-editor').textContent.includes('Drag beta')"), 'The entire selection deletion can be undone')
  await selectText()
  await key('x', true)
  await wait(() => run("!document.querySelector('.journal-editor').textContent.includes('Drag beta')"), 'Cut deletes the selected text')

  await click('.tree-row[title="Folder"]')
  await click('.tree-row[title="Link and code.md"]')
  await wait(() => has('.document-name[aria-label="重命名 Link and code.md"]'), 'The link fixture is active')
  await wait(() => has('.cm-content a.md-link'), 'Markdown renders the link labels')
  web.debugger.attach()
  await web.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
  const caret = anchor => run(`(() => {
    const editor = document.querySelector('.cm-content').cmTile.root.view
    editor.focus()
    editor.dispatch({ selection: { anchor: ${anchor} } })
    return editor.hasFocus
  })()`)
  assert.equal(await caret(2), true)
  assert.equal(await run(`${query('.cm-content a.md-link')}.textContent`), 'Readable label')
  await caret(3)
  assert.match(await run(`${query('.cm-content')}.textContent`), /\[Readable label\]\(https:\/\/example.com/)
  await click('[aria-label="更多操作"]')
  await menu('源码模式')
  await wait(async () => !await has('.cm-content a.md-link'), 'Source mode shows link syntax')
  await click('[aria-label="更多操作"]')
  await menu('更多')
  await menu('阅读模式')
  await wait(() => has('.cm-content a.md-link'), 'Reading mode restores rendered links')
  await click('[aria-label="更多操作"]')
  await menu('更多')
  await menu('编辑模式')
  await click('.mode-switch [aria-label="大纲"]')
  const links = 'Array.from(document.querySelectorAll(".outline-preview a"), link => link.textContent)'
  await wait(() => run(links + '.length === 3'), 'Outline renders all link labels')
  assert.deepEqual(await run(links), ['Readable label', 'xxx', 'example.com'])
  web.send('ymd:command', 'find')
  await wait(() => has('.document-find input[aria-label="查找"]'), 'Outline find opened')
  await input('.document-find input[aria-label="查找"]', 'xxx')
  await click('.document-find [aria-label="下一个匹配"]')
  await wait(() => run("document.querySelector('.outline-preview a mark')?.textContent === 'xxx'"),
    'Find highlights the label without exposing the destination')
  await key('Escape')
  await click('[aria-label="收起所有文件夹"]')
  await wait(async () => !await has('.tree-row[title="Link and code.md"]'), 'All folders close without closing the current document')
  await click('.mode-switch [aria-label="思维导图"]')
  await wait(() => run("document.querySelector('.smm-richtext-node-wrap pre code')?.textContent.includes('const answer = 42')"), 'Mind map renders an intact fenced code block')
  assert.deepEqual((await run('Array.from(document.querySelectorAll(".smm-richtext-node-wrap a"), link => link.textContent)')).sort(), ['Readable label', 'xxx', 'example.com'].sort())

  await click('.tree-row[title="Long code.md"]')
  await wait(() => has('.document-name[aria-label="重命名 Long code.md"]'), 'The long code fixture is active')
  await click('.mode-switch [aria-label="大纲"]')
  const outlineCode = '.outline-code-card > pre.md-code-body'
  const targetLine = outlineCode + ' [data-line="80"]'
  await wait(() => has(targetLine), 'The legacy outline line-number setting applies to the code preview')
  const scrolls = selector => run(`(() => {
    const element = ${query(selector)}
    return element && element.scrollHeight > element.clientHeight + 1
  })()`)
  assert.equal(await scrolls(outlineCode), true)
  await run(`(() => {
    const line = ${query(targetLine)}
    line.scrollIntoView({ block: 'center' })
    const range = document.createRange()
    range.setStart(line.firstChild, 4)
    range.collapse(true)
    const rect = range.getBoundingClientRect()
    line.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: rect.x, clientY: rect.y + rect.height / 2 }))
  })()`)
  const codeCaret = () => run(`(() => {
    const view = document.querySelector('.outline-code-edit .cm-content')?.cmTile.root.view
    if (!view) return
    const position = view.state.selection.main.head
    const line = view.state.doc.lineAt(position)
    const caret = view.coordsAtPos(position)
    const scroller = view.scrollDOM.getBoundingClientRect()
    return { line: line.number, column: position - line.from, visible: !!caret && caret.top >= scroller.top && caret.bottom <= scroller.bottom }
  })()`)
  await wait(async () => (await codeCaret())?.visible, 'The clicked code line scrolls into view in the editor')
  assert.deepEqual(await codeCaret(), { line: 80, column: 4, visible: true })
  await key('Enter', false, true)
  const siblingInput = '.outline-editor textarea:focus'
  await wait(() => has(siblingInput), 'Shift+Enter focuses a new outline node')
  assert.equal(await run(`document.activeElement.closest('li').previousElementSibling.querySelector('.outline-code-card').tagName`), 'FIGURE')
  await key('z', true)
  await wait(async () => (await codeCaret())?.visible, 'Undo restores the code caret')
  assert.deepEqual(await codeCaret(), { line: 80, column: 4, visible: true })
  await key('Enter', false, true)
  await wait(() => has(siblingInput), 'Shift+Enter creates the sibling again')
  await input(siblingInput, 'Continue here')
  web.send('ymd:command', 'save')
  await wait(() => readFileSync(codeFile, 'utf8') === codeBlock + '\n2. Continue here\n2. Keep sibling',
    'Saving preserves the code and its child, with the new node before the existing sibling')

  await click('.sidebar-footer')
  await wait(() => has('input[aria-label="搜索设置"]'), 'Settings opened for the code preferences')
  await input('input[aria-label="搜索设置"]', '代码')
  const cap = '[role="switch"][aria-label="限制代码卡片高度"]'
  const numbers = '[role="switch"][aria-label="代码块显示行号"]'
  await wait(() => has(cap), 'The shared height setting is available')
  assert.equal(await run(`${query(cap)}.getAttribute('aria-checked')`), 'true')
  assert.equal(await run(`${query(numbers)}.getAttribute('aria-checked')`), 'true')
  await click(cap)
  await click(numbers)
  await wait(() => {
    const saved = JSON.parse(readFileSync(preferencesFile, 'utf8'))
    return saved.codeBlocks.limitHeight === false && saved.codeBlocks.lineNumbers === false && !Object.hasOwn(saved, 'outlineCodeLineNumbers')
  }, 'The shared code preferences are persisted and the legacy flag is retired')
  await click('.sidebar-footer')
  await wait(() => has(outlineCode), 'The outline code preview returns from settings')
  assert.equal(await scrolls(outlineCode), false)
  assert.equal(await has(targetLine), false)
  await click('.outline-code-card button[aria-label="编辑代码块"]')
  await wait(() => has('.outline-code-edit .cm-scroller'), 'The expanded card opens for editing')
  assert.equal(await scrolls('.outline-code-edit .cm-scroller'), false)
  assert.equal(await has('.outline-code-edit .cm-lineNumbers'), false)
  await click('.mode-switch [aria-label="Markdown"]')
  const markdownCode = '.markdown-surface .md-code-preview > pre.md-code-body'
  await wait(() => has(markdownCode), 'The Markdown code card uses the shared settings')
  assert.equal(await scrolls(markdownCode), false)
  assert.equal(await has(markdownCode + ' .md-code-line'), false)

  await click('.tree-row[title="Empty.md"]')
  await wait(() => has('.document-name[aria-label="重命名 Empty.md"]'), 'The empty fixture is active')
  await click('.mode-switch [aria-label="大纲"]')
  await wait(() => has('.outline-add'), 'An empty document offers to add a block')
  await click('.outline-add')
  const activeInput = '.outline-editor textarea:focus'
  await wait(() => has(activeInput), 'The new block starts editing')
  const marker = () => run(`document.activeElement.closest('.outline-row')?.querySelector('.outline-bullet')?.dataset.number ?? ''`)
  await input(activeInput, 'Intro')
  await key('Enter')
  await input(activeInput, '1. ')
  assert.equal(await marker(), '1.')
  assert.equal(await run('document.activeElement.value'), '')
  await input(activeInput, 'Numbered')
  await key('Enter')
  assert.equal(await marker(), '2.')
  await key('Backspace')
  assert.equal(await marker(), '')
  await input(activeInput, '1. ')
  assert.equal(await marker(), '2.')
  await key('Enter')
  assert.equal(await marker(), '')
  await input(activeInput, 'Following')
  const saved = '- Intro\n1. Numbered\n- Following'
  web.send('ymd:command', 'save')
  await wait(() => readFileSync(emptyFile, 'utf8') === saved, 'Saving preserves mixed list markers')
  web.debugger.detach()
  const reopened = once(app, 'browser-window-created')
  await run('window.desktop.newWindow()')
  const [, newWindow] = await reopened
  run = script => newWindow.webContents.executeJavaScript(script)
  await click('.tree-row[title="Empty.md"]')
  await wait(() => has('.document-name[aria-label="重命名 Empty.md"]'), 'The saved file opened in a new window')
  await click('.mode-switch [aria-label="大纲"]')
  await wait(() => run(`[...document.querySelectorAll('.outline-preview')].map(node => node.textContent.trim()).join('|') === 'Intro|Numbered|Following'`),
    'Reopening restores three distinct blocks')
  assert.equal(await run("document.querySelector('.outline-bullet[data-number]').dataset.number"), '1.')
  await click('.sidebar-footer')
  await wait(() => has('input[aria-label="搜索设置"]'), 'Settings opened')
  await input('input[aria-label="搜索设置"]', '空小记')
  assert.equal(await run(`${query('[aria-label="自动清理空小记"]')}.closest('.settings-page').querySelector('h1').textContent`), '存储')
  assert.equal(await run(`${query('[aria-label="自动清理空小记"]')}.closest('.settings-group').previousElementSibling.textContent`), '每日小记')
  await input('input[aria-label="搜索设置"]', '自动下载网络图片')
  const remoteImages = '[role="switch"][aria-label="自动下载网络图片"]'
  assert.equal(await run(`${query(remoteImages)}.getAttribute('aria-checked')`), 'true')
  await click(remoteImages)
  await wait(() => JSON.parse(readFileSync(preferencesFile, 'utf8')).remoteImages === false, 'The user can turn remote images off after migration')
  console.log('Verified journal settings, outline editing and code-card shortcuts, scrolling and shared display settings on ' + process.platform)
}

const timeout = setTimeout(() => app.exit(1), 50000)
app.once('browser-window-created', (_event, window) => {
  window.webContents.once('did-finish-load', () => {
    void check(window).then(() => { clearTimeout(timeout); app.exit(0) }, error => {
      console.error(error)
      clearTimeout(timeout)
      app.exit(1)
    })
  })
})
require('../dist/main/index.js')
