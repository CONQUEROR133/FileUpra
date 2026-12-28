import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { scheduleOcrAssets } from './scripts/schedule-ocr-assets.js'
import { buildRelease, releaseLabel } from './server/release.js'

export default defineConfig(({ mode, command }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env }
  const release = buildRelease(process.cwd(), env, command === 'build')

  async function attachApi(server) {
    if (mode === 'test') return
    const { createApi } = await import('./server/api.js')
    const api = createApi(env, { release: releaseLabel(release) })
    server.middlewares.use(api.handle)
    server.httpServer?.once('close', api.close)
  }

  return {
    base: './',
    test: { exclude: ['**/node_modules/**', '**/.git/**', '**/.pnpm-store/**'] },
    define: { __FILEUPRA_CLIENT_RELEASE__: JSON.stringify(releaseLabel(release)) },
    server: {
      fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.data/**', '**/browser-access.json', '**/*.sqlite*'] },
      watch: { ignored: ['**/.data/**','**/.pnpm-store/**','**/dist-server/**'] },
    },
    plugins: [react(), {
      name: 'fileupra-page-policy',
      apply: 'build',
      transformIndexHtml() {
        // Pages serves a static document. Only include the API origin, never its raw URL.
        const api = URL.parse(env.VITE_API_URL ?? '')
        const remote = api && ['https:', 'http:'].includes(api.protocol) ? ' ' + api.origin : ''
        const content = [
          "base-uri 'none'", "object-src 'none'", "form-action 'self'", "frame-src 'none'",
          "script-src 'self'", "worker-src 'self'", "connect-src 'self'" + remote,
        ].join('; ')
        return [
          { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content }, injectTo: 'head-prepend' },
          { tag: 'meta', attrs: { name: 'referrer', content: 'same-origin' }, injectTo: 'head-prepend' },
        ]
      },
    }, {
      name: 'fileupra-release',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'release.json', source: JSON.stringify(release) })
      },
    }, scheduleOcrAssets(), VitePWA({
      injectRegister: 'script-defer',
      manifest: {
        name: 'УПРА — помощник управляющего', short_name: 'УПРА', lang: 'ru',
        start_url: './', scope: './', display: 'standalone',
        theme_color: '#ffffff', background_color: '#f7f8fa',
        icons: [192, 512].map(size => ({ src: `icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png' })),
      },
      workbox: {
        skipWaiting: true, clientsClaim: true,
        // VitePWA adds the manifest and its icons separately, with their own revisions.
        globPatterns: ['**/*.{html,js,css}'],
        // Both interactive views share React and are fetched only on first use.
        globIgnores: ['ocr/**', 'assets/{forecast-view,salary-planner,jsx-runtime}-*.{css,js}'],
        runtimeCaching: [{
          urlPattern: ({ url, sameOrigin }) => sameOrigin &&
            url.href.startsWith(new URL('assets/', self.registration.scope).href) &&
            /\/(forecast-view|salary-planner|jsx-runtime)-[\w-]+\.(js|css)$/.test(url.pathname),
          handler: 'CacheFirst',
          options: {
            cacheName: 'fileupra-forecast',
            cacheableResponse: { statuses: [200] },
            expiration: { maxEntries: 10, purgeOnQuotaError: true },
          },
        }, {
          urlPattern: ({ url, sameOrigin }) => sameOrigin && url.href.startsWith(new URL('ocr/', self.registration.scope).href),
          handler: 'CacheFirst',
          options: {
            cacheName: 'fileupra-ocr',
            cacheableResponse: { statuses: [200] },
            expiration: { maxEntries: 6, purgeOnQuotaError: true },
          },
        }],
        navigateFallbackDenylist: [/\/api(?:\/|$)/],
        cleanupOutdatedCaches: true,
      },
    }), {
      name: 'fileupra-api',
      configureServer: attachApi,
      configurePreviewServer: attachApi,
    }],
  }
})
