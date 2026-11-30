const assert = require('node:assert/strict')
const { mkdirSync, mkdtempSync, writeFileSync, existsSync } = require('node:fs')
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
writeFileSync(path.join(profile, 'preferences.json'), '{"autoCheckUpdates":false,"autoSave":false}')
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
  '- [Readable label](' + url + ')', '- ' + url, '- ```js', '  const answer = 42', '  ```',
].join('\n'))
writeFileSync(path.join(documents, 'Empty.md'), '')

async function check(window) {
  const { webContents: web } = window
  const run = script => web.executeJavaScript(script)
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
  const key = (key, mod = false) => run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)},
    bubbles: true, cancelable: true, ${process.platform === 'darwin' ? 'metaKey' : 'ctrlKey'}: ${mod} }))`)
  await click('.journal-nav')
  await wait(() => has('.journal-editor .outline-preview'), 'Today opens in outline mode')
  await wait(() => !existsSync(recentBlank), 'The default cleanup removes a blank note within three days')
  for (const file of [today, olderBlank, recentText]) assert.ok(existsSync(file))
  assert.deepEqual(await run("[...document.querySelectorAll('.outline-bullet[data-number]')].map(node => node.dataset.number)"), ['1.', '2.'])
  assert.equal(await has('.outline-add'), false)
  const widths = []
  for (const label of ['窄', '标准', '宽']) {
    await click('.journal-day-actions [aria-label="页宽设置"]')
    await menu(label)
    await wait(() => has(`.journal-stream[data-width="${({ 窄: 'narrow', 标准: 'normal', 宽: 'wide' })[label]}"]`), label + ' width')
    widths.push(await run(`${query('.journal-editor .outline-content')}.getBoundingClientRect().width`))
  }
  assert.ok(widths[0] < widths[1] && widths[1] < widths[2], widths.join(' < '))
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
  assert.match(await run('window.copiedText'), /Drag alpha/)
  assert.doesNotMatch(await run('window.copiedText'), /\*\*/)
  await selectText()
  await run("document.querySelector('.outline-preview').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))")
  await menu('复制')
  await menu('复制为 Markdown')
  assert.equal(await run('window.copiedText'), '**Drag alpha**\nNested block\nThird level\nDrag beta')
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
  await click('.mode-switch [aria-label="大纲"]')
  await wait(() => has('.outline-preview a'), 'Outline renders links')
  const links = 'Array.from(document.querySelectorAll(".outline-preview a"), link => link.textContent)'
  assert.deepEqual(await run(links), ['Readable label', 'example.com'])
  await click('[aria-label="收起所有文件夹"]')
  await wait(async () => !await has('.tree-row[title="Link and code.md"]'), 'All folders close without closing the current document')
  await click('.mode-switch [aria-label="思维导图"]')
  await wait(() => run("document.querySelector('.smm-richtext-node-wrap pre code')?.textContent.includes('const answer = 42')"), 'Mind map renders an intact fenced code block')
  assert.deepEqual((await run('Array.from(document.querySelectorAll(".smm-richtext-node-wrap a"), link => link.textContent)')).sort(), ['Readable label', 'example.com'].sort())

  await click('.tree-row[title="Empty.md"]')
  await wait(() => has('.document-name[aria-label="重命名 Empty.md"]'), 'The empty fixture is active')
  await click('.mode-switch [aria-label="大纲"]')
  await wait(() => has('.outline-add'), 'An empty document offers to add a block')
  console.log('Verified journal cleanup and width, outline depth, clipboard, deletion, links, mind map code and folder collapse on ' + process.platform)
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
