import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'
import { createApi } from './api.js'
import { installedRelease } from './release.js'

const directory = resolve('dist')
if (!existsSync(join(directory, 'index.html'))) throw new Error('Сначала выполните pnpm build.')

const localHost = process.env.HOST || '127.0.0.1'
if (!['127.0.0.1', '::1', 'localhost'].includes(localHost)) {
  throw new Error('Рабочая база доступна через loopback. Для удалённого доступа настройте Tailscale Serve.')
}
const localPort = Number(process.env.PORT || 8080)
const remotePort = Number(process.env.FILEUPRA_REMOTE_PORT || 0)
const accessPath = resolve(process.env.FILEUPRA_DATA_DIR || '.data', 'browser-access.json')
const browserAccess = existsSync(accessPath) ? JSON.parse(readFileSync(accessPath, 'utf8')) : null
if (browserAccess && (browserAccess.mode !== 'shared' || !/^[a-f0-9]{32}$/.test(browserAccess.salt)
    || !/^[a-f0-9]{64}$/.test(browserAccess.hash))) throw new Error('Проверьте параметры доступа FileUpra.')
let remoteAccess
if (process.env.FILEUPRA_REMOTE_PORT) {
  const origin = process.env.FILEUPRA_WEB_ORIGIN?.trim()
  const login = process.env.FILEUPRA_TAILSCALE_USER?.trim()
  const publicDemo = !browserAccess && process.env.FILEUPRA_PUBLIC_DEMO === '1'
  const address = URL.parse(origin ?? '')
  if (!Number.isInteger(remotePort) || remotePort < 1024 || remotePort > 65535 || remotePort === localPort
    || address?.protocol !== 'https:' || address.origin !== origin || (!browserAccess && !publicDemo && !login)) {
    throw new Error('Для Tailscale задайте отдельный FILEUPRA_REMOTE_PORT, HTTPS FILEUPRA_WEB_ORIGIN и FILEUPRA_TAILSCALE_USER.')
  }
  remoteAccess = { origin, login, publicDemo }
}

const types = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.webmanifest', 'application/manifest+json'],
])

const release = installedRelease(process.cwd())
const api = createApi(process.env, { release, browserAccess })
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
    if (extname(file) === '.html') {
      response.setHeader('Content-Security-Policy', "frame-ancestors 'self'")
      response.setHeader('X-Frame-Options', 'SAMEORIGIN')
      response.setHeader('Referrer-Policy', 'same-origin')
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

let openServers = remoteAccess ? 2 : 1
function closeApi() {
  if (--openServers === 0) api.close()
}

server.once('close', closeApi)
server.listen(localPort, localHost, () => {
  const { address, port } = server.address()
  console.log(`УПРА: http://${address}:${port}`)
})

if (remoteAccess) {
  const remoteApi = remoteAccess.publicDemo ? createApi({ FILEUPRA_PASSWORD: process.env.FILEUPRA_DEMO_PASSWORD }, { publicDemo: true, release }) : api
  const remoteServer = createServer((request, response) => {
    void remoteApi.handle(request, response, () => response.writeHead(404).end(), remoteAccess)
  })
  remoteServer.once('close', () => {
    if (remoteApi !== api) remoteApi.close()
    closeApi()
  })
  remoteServer.listen(remotePort, '127.0.0.1', () => {
    console.log(`API для Tailscale Serve: http://127.0.0.1:${remotePort}/api/`)
  })
}
