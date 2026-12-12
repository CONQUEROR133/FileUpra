import { defineConfig, loadEnv } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { scheduleOcrAssets } from './scripts/schedule-ocr-assets.js'
import { buildRelease, releaseLabel } from './server/release.js'

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env }
  const release = buildRelease(process.cwd(), env)

  async function attachApi(server) {
    if (mode === 'test') return
    const { createApi } = await import('./server/api.js')
    const api = createApi(env, { release: releaseLabel(release) })
    server.middlewares.use(api.handle)
    server.httpServer?.once('close', api.close)
  }

  return {
    base: './',
    define: { __FILEUPRA_CLIENT_RELEASE__: JSON.stringify(releaseLabel(release)) },
    server: { fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.data/**', '**/browser-access.json', '**/*.sqlite*'] }, watch: { ignored: ['**/.data/**'] } },
    plugins: [{
      name: 'fileupra-release',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'release.json', source: JSON.stringify(release) })
      },
    }, scheduleOcrAssets(), VitePWA({
      injectRegister: 'script-defer',
      manifest: {
        name: 'УПРА — помощник управляющего', short_name: 'УПРА', lang: 'ru',
        start_url: './', scope: './', display: 'standalone',
        theme_color: '#3556a9', background_color: '#ffffff',
        icons: [192, 512].map(size => ({ src: `icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png' })),
      },
      workbox: {
        skipWaiting: true, clientsClaim: true,
        globPatterns: ['**/*.{html,js,css,png,webmanifest}'],
        globIgnores: ['ocr/**'],
        runtimeCaching: [{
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
