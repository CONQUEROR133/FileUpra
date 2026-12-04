import { defineConfig, loadEnv } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env }

  async function attachApi(server) {
    const { createApi } = await import('./server/api.js')
    const api = createApi(env)
    server.middlewares.use(api.handle)
    server.httpServer?.once('close', api.close)
  }

  return {
    base: './',
    build: {
      rolldownOptions: {
        output: {
          // The OCR worker derives this filename from the language code.
          assetFileNames: asset => asset.names.includes('rus.traineddata.gz')
            ? 'assets/ocr/[name][extname]'
            : 'assets/[name]-[hash][extname]',
        },
      },
    },
    server: { watch: { ignored: ['**/.data/**'] } },
    plugins: [VitePWA({
      injectRegister: 'script-defer',
      manifest: {
        name: 'УПРА — помощник управляющего', short_name: 'УПРА', lang: 'ru',
        start_url: './', scope: './', display: 'standalone',
        theme_color: '#3556a9', background_color: '#ffffff',
        icons: [192, 512].map(size => ({ src: `icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png' })),
      },
      workbox: {
        globPatterns: ['**/*.{html,js,css,png,webmanifest}'],
        // Load the large OCR runtime only when a screenshot is selected.
        globIgnores: ['**/tesseract-core-*.wasm*.js'],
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
