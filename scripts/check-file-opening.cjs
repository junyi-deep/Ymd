const assert = require('node:assert/strict')
const { mkdirSync, mkdtempSync, realpathSync, writeFileSync, existsSync } = require('node:fs')
const { spawn } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const { app } = require('electron')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { performance } = require('node:perf_hooks')

const started = performance.now()
const profile = realpathSync.native(process.env.YMD_OPEN_CHECK_PROFILE || mkdtempSync(path.join(os.tmpdir(), 'ymd-file-opening-')))
const outside = path.join(profile, 'Outside project')
const cold = path.join(outside, '启动文档.MD')
const warm = path.join(outside, 'Warm document.md')
const drop = path.join(outside, 'Drop sample.md')
const sibling = path.join(outside, 'Keep another.md')
const slowRecent = path.join(outside, 'Slow recent path.md')
app.setPath('home', profile)
app.setPath('userData', profile)
const second = process.env.YMD_OPEN_CHECK_PROFILE !== undefined
let restoreRecent
if (!second) {
  mkdirSync(outside)
  for (const [file, text] of [[cold, 'Cold document text'], [warm, 'Warm document text'], [drop, 'Dropped document text'], [sibling, 'Other document text']]) {
    writeFileSync(file, '# ' + text)
  }
  writeFileSync(path.join(profile, 'preferences.json'), '{"autoCheckUpdates":false,"autoSave":false}')
  writeFileSync(path.join(profile, 'recent.json'), JSON.stringify([slowRecent, warm, sibling].map(file => ({ path: file, kind: 'markdown' }))))
  const result = new Promise(resolve => { restoreRecent = resolve })
  const resolvePath = fs.realpath
  fs.realpath = async (file, ...args) => {
    if (file === slowRecent) await result
    return resolvePath(file, ...args)
  }
  process.argv.push(cold)
}

async function check(window) {
  const web = window.webContents
  const evaluate = code => web.executeJavaScript(code)
  const query = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
  const wait = async (code, label) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await evaluate(code)) return
      await delay(40)
    }
    throw new Error(label)
  }
  const click = async selector => {
    await wait('Boolean(' + query(selector) + ')', selector)
    await evaluate(query(selector) + '.click()')
  }
  const content = text => wait(`${query('.markdown-surface .cm-content')}?.textContent.includes(${JSON.stringify(text)})`, `Editor shows ${text}`)
  await content('Cold document text')
  console.log('Cold launch to editable Markdown with a blocked recent path: ' + Math.round(performance.now() - started) + ' ms')
  restoreRecent()
  const child = spawn(process.execPath, [__filename, warm], { env: { ...process.env, YMD_OPEN_CHECK_PROFILE: profile }, stdio: 'ignore' })
  const exited = new Promise(resolve => child.once('exit', resolve))
  await content('Warm document text')
  assert.equal(await exited, 0, 'The launch hands the file to the running instance')
  await click('.tree-row[title="Keep another.md"]')
  await content('Other document text')
  await click('.tree-row[title="Warm document.md"]')
  await content('Warm document text')
  await click('button[aria-label="移除 Warm document.md"]')
  await wait('Boolean(' + query('.home-screen') + ')', 'Removing the active local file returns home')
  assert.ok(existsSync(warm), 'Removing keeps the file on disk')
  web.debugger.attach()
  try {
    const point = await evaluate(`(() => {
      const area = document.querySelector('.home-screen').getBoundingClientRect()
      return { x: area.left + area.width / 2, y: area.top + area.height / 2 }
    })()`)
    const data = { items: [], files: [drop], dragOperationsMask: 1 }
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await web.debugger.sendCommand('Input.dispatchDragEvent', { type, ...point, data })
    }
  } finally { web.debugger.detach() }
  await content('Dropped document text')
  await click('button[aria-label="删除 Drop sample.md"]')
  await click('button[aria-label="确认删除 Drop sample.md"]')
  await wait('Boolean(' + query('.home-screen') + ')', 'Deleting the active local file returns home even with other sessions')
  assert.equal(existsSync(drop), false)

  // A standalone selection grants the file, not the parent. A successful
  // rename must transfer the grant, and recent records must omit drafts.
  const renamed = path.join(outside, 'Renamed.md')
  await click('.sidebar .tree-row[title="Keep another.md"]')
  await content('Other document text')
  await evaluate(`${query('.document-name')}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`)
  await wait('Boolean(' + query('.document-rename') + ')', 'Inline rename is available')
  await evaluate(`(() => {
    const input = document.querySelector('.document-rename')
    input.select()
    document.execCommand('insertText', false, 'Renamed')
    input.blur()
  })()`)
  await wait(`${query('.document-name')}?.textContent === 'Renamed.md'`, 'Blur renames the active local document')
  // Windows TEMP may use a short alias. Exercise the exact path granted to
  // the renderer after renaming, and verify it against the real file.
  const entry = await evaluate("window.desktop.listRecent().then(items => items.find(item => item.name === 'Renamed.md'))")
  assert.equal(entry?.path, await fs.realpath(renamed))
  const file = JSON.stringify(entry.path)
  const version = await evaluate(`window.desktop.readDocumentState(${file}).then(item => item.version)`)
  assert.equal(await evaluate(`window.desktop.readDocumentState(${file}, ${JSON.stringify(version)})`), 'unchanged')
  const changes = await evaluate(`window.desktop.mutateTree({ operation: 'copy', entries: [
    { path: ${file}, kind: 'markdown', name: 'Renamed.md', text: 'Unsaved copy' },
  ] })`)
  assert.equal(changes[0].error, undefined)
  assert.equal(await fs.readFile(changes[0].target.path, 'utf8'), 'Unsaved copy')
  assert.equal(await fs.readFile(renamed, 'utf8'), '# Other document text')
  for (const entry of [changes[0].target, ...await evaluate('window.desktop.listRecent()'),
    ...JSON.parse(await fs.readFile(path.join(profile, 'recent.json'), 'utf8'))]) {
    assert.ok(!('text' in entry || 'version' in entry), 'Document data stays out of tree and recent entries')
  }
  // A second window can open the same file while the first has a draft.
  // Committing composition in the new window must not overwrite that draft.
  const editor = query('.markdown-surface .cm-content')
  await evaluate(editor + '.focus()')
  web.insertText('窗口草稿')
  await content('窗口草稿')
  const created = new Promise(resolve => app.once('browser-window-created', (_, other) => resolve(other)))
  await evaluate(`window.desktop.newWindow(${file})`)
  const other = (await created).webContents
  other.debugger.attach()
  try {
    await other.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
    await other.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
      width: 960, height: 680, deviceScaleFactor: 2, mobile: false,
    })
    for (let attempt = 0; attempt < 150; attempt++) {
      if (await other.executeJavaScript(editor + '?.textContent.includes("Other document text")')) break
      await delay(40)
    }
    await other.executeJavaScript(editor + '.focus()')
    await other.debugger.sendCommand('Input.imeSetComposition', { text: 'shan', selectionStart: 4, selectionEnd: 4 })
    await other.debugger.sendCommand('Input.insertText', { text: '山间笔记' })
    await other.executeJavaScript(query('button.save-status') + '.click()')
    await wait('!!' + query('.conflict-load'), 'A competing edit prompts the first window to resolve its conflict')
    await content('窗口草稿')
    const saved = await fs.readFile(renamed, 'utf8')
    assert.ok(saved.includes('山间笔记') && !saved.includes('shan') && !saved.includes('窗口草稿'))
    await click('.conflict-load')
    await content('山间笔记')
  } finally {
    other.debugger.detach()
  }
  console.log('Verified composition and conflict recovery across windows at 2x scale')
  console.log('Verified cold and warm open, file drag/drop, local removal and deletion on ' + process.platform)
}

if (!second) {
  const timeout = setTimeout(() => app.exit(1), 35000)
  app.once('browser-window-created', (_event, window) => {
    window.webContents.once('did-finish-load', () => {
      void check(window).then(() => { clearTimeout(timeout); app.exit(0) }, error => {
        console.error(error)
        clearTimeout(timeout)
        app.exit(1)
      })
    })
  })
}
require('../dist/main/index.js')
