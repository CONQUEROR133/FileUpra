import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'
import { createApi } from './api.js'

const directory = resolve('dist')
if (!existsSync(join(directory, 'index.html'))) throw new Error('Сначала выполните pnpm build.')

const types = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
])

const api = createApi(process.env)
const server = createServer((request, response) => {
  void api.handle(request, response, () => {
    let pathname
    try {
      pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname)
    } catch {
      response.writeHead(400).end()
      return
    }

    const file = resolve(directory, pathname === '/' ? 'index.html' : `.${pathname}`)
    if (!['GET', 'HEAD'].includes(request.method) || !file.startsWith(`${directory}${sep}`) || !existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, {
      'Content-Type': types.get(extname(file)) ?? 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-cache',
    })
    if (request.method === 'HEAD') response.end()
    else createReadStream(file).pipe(response)
  })
})

server.once('close', api.close)
server.listen(Number(process.env.PORT || 8080), process.env.HOST || '127.0.0.1', () => {
  const { address, port } = server.address()
  console.log(`УПРА: http://${address}:${port}`)
})
