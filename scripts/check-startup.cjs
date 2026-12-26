// Run after npm run build with "node scripts/check-startup.cjs home", "file" or "slow".
// Each sample launches a fresh Electron process and an isolated local profile.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const scenario = process.argv[2] || 'home'
const launchesFile = scenario !== 'home'

if (!process.versions.electron) {
  const { spawnSync } = require('node:child_process')
  const os = require('node:os')
  assert.ok(['home', 'file', 'slow'].includes(scenario))
  const profile = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ymd-startup-')))
  try {
    const library = path.join(profile, 'library')
    fs.mkdirSync(library)
    fs.writeFileSync(path.join(profile, 'preferences.json'), JSON.stringify({
      autoCheckUpdates: false, autoDownloadUpdates: false, autoSave: false,
      libraryDirectory: library, theme: 'light', windowTransparent: false, windowBlur: false,
    }))
    for (let i = 0; i < 1200; i++) fs.writeFileSync(path.join(library, 'Note ' + i + '.md'), '# Startup entry')
    fs.writeFileSync(path.join(profile, 'Launch.md'), '# Startup entry\n\n' + 'Mixed Markdown 内容。\n\n'.repeat(160))
    const electron = require('electron')
    const env = { ...process.env, YMD_STARTUP_PROFILE: profile, YMD_STARTUP_TIME: String(Date.now()) }
    const result = spawnSync(electron, [__filename, scenario], { env, stdio: 'inherit', timeout: 30000 })
    if (result.error) throw result.error
    process.exitCode = result.status ?? 1
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
} else {
  const { app, ipcMain } = require('electron')
  const { setTimeout: delay } = require('node:timers/promises')
  const profile = process.env.YMD_STARTUP_PROFILE
  const timing = { scenario }
  const mark = stage => { timing[stage] ??= Date.now() - Number(process.env.YMD_STARTUP_TIME) }
  mark('entry')
  app.setPath('home', profile)
  app.setPath('userData', profile)
  if (launchesFile) process.argv.push(path.join(profile, 'Launch.md'))
  const promises = require('node:fs/promises')
  const readFile = promises.readFile
  promises.readFile = async (file, ...args) => {
    const data = await readFile(file, ...args)
    if (file === path.join(profile, 'preferences.json')) mark('settings')
    return data
  }
  if (scenario === 'slow') {
    const realpath = promises.realpath
    promises.realpath = async (file, ...args) => {
      if (file === path.join(profile, 'library') && !timing.library) {
        await delay(450)
        mark('library')
      }
      return realpath(file, ...args)
    }
  }
  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, invoke) => handle(channel, async (...args) => {
    if (channel === 'ymd:initialize') mark('bootstrap')
    if (channel === 'ymd:workspacePainted') mark('showStart')
    if (channel === 'ymd:list') timing.lists = (timing.lists || 0) + 1
    const result = await invoke(...args)
    if (channel === 'ymd:initialize') mark('initialized')
    return result
  })
  app.once('ready', () => mark('ready'))
  app.once('browser-window-created', (_, win) => {
    mark('created')
    win.once('show', () => mark('shown'))
    win.webContents.once('dom-ready', () => mark('dom'))
    win.webContents.once('did-finish-load', () => {
      mark('loaded')
      run(win).then(() => app.exit(0), error => { console.error(error); app.exit(1) })
    })
  })
  async function run(win) {
    const evaluate = source => win.webContents.executeJavaScript(source)
    const until = async condition => {
      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        // macOS can report a visible window without delivering the show event.
        if (win.isVisible()) {
          mark('shown')
          if (await evaluate(condition)) return
        }
        await delay(5)
      }
      const text = await evaluate('document.body.innerText.slice(0, 200)')
      throw new Error('Not interactive: ' + condition + '\n' + JSON.stringify({ timing, visible: win.isVisible(), text }))
    }
    const entry = "document.querySelector('.sidebar .tree-row[title=\"Note 0.md\"]')"
    const editor = "document.querySelector('.markdown-surface .cm-content[contenteditable=true]')"
    if (!launchesFile) {
      await until("!!document.querySelector('.home-screen') && !!" + entry)
      mark('home')
      await evaluate(entry + '.click()')
    }
    await until(editor + '?.textContent.includes("Startup entry")')
    mark('editable')
    await evaluate(editor + '.focus()')
    win.webContents.insertText('✓')
    await until(editor + '?.textContent.includes("✓")')
    mark('typed')
    await until('!!' + entry)
    mark('treeAndEditor')
    console.log(JSON.stringify(timing))
  }
  require('../dist/main/index.js')
}
