import { defineConfig, loadEnv } from 'vite'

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
    server: { watch: { ignored: ['**/.data/**'] } },
    plugins: [{
      name: 'fileupra-api',
      configureServer: attachApi,
      configurePreviewServer: attachApi,
    }],
  }
})
