// Ymd 官网本地预览服务器（零依赖）：npm run dev [-- --port 1234 --host 0.0.0.0]
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join, extname, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))
const { version } = JSON.parse(await readFile(join(root, '..', 'package.json'), 'utf8'))
const args = process.argv.slice(2)
const flag = (name) => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}
const port = Number(flag('--port') ?? flag('-p') ?? process.env.PORT ?? 7100)
const host = flag('--host') ?? process.env.HOST ?? '127.0.0.1'

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost')
    let pathname = normalize(decodeURIComponent(url.pathname)).replace(/^[/\\]+/, '')
    if (!pathname || pathname.endsWith(sep) || url.pathname.endsWith('/')) pathname = join(pathname, 'index.html')
    const file = join(root, pathname)
    if (!file.startsWith(root)) throw new Error('forbidden')
    const body = await readFile(file)
    response.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' })
    response.end(extname(file) === '.html' ? body.toString().replaceAll('__YMD_VERSION__', version) : body)
  } catch {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    response.end('Not found')
  }
}).listen(port, host, () => console.log(`Ymd 官网预览 → http://${host}:${port}`))
