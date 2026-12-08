import { createHash } from 'node:crypto'
import { createReadStream, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

// The worker loads its engine with importScripts and its language by a fixed filename.
// Serve the same local URLs during development, from dist and from the offline cache.
export function scheduleOcrAssets() {
  const require = createRequire(import.meta.url)
  const engine = createRequire(require.resolve('tesseract.js/package.json'))
  const files = [
    ['worker.min.js', require.resolve('tesseract.js/dist/worker.min.js')],
    ['tesseract-core-lstm.wasm.js', engine.resolve('tesseract.js-core/tesseract-core-lstm.wasm.js')],
    ['rus.traineddata.gz', require.resolve('@tesseract.js-data/rus/4.0.0_best_int/rus.traineddata.gz')],
  ]
  const hash = createHash('sha256')
  for (const [, file] of files) hash.update(readFileSync(file))
  const directory = `ocr/${hash.digest('hex').slice(0, 16)}/`
  const assets = new Map(files.map(([name, file]) => [directory + name, file]))
  return {
    name: 'schedule-ocr-assets',
    config: () => ({ define: { __FILEUPRA_OCR_DIR__: JSON.stringify(directory) } }),
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = new URL(request.url, 'http://localhost').pathname.slice(1)
        const file = assets.get(path)
        if (!file) return next()
        response.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : 'application/octet-stream')
        createReadStream(file).on('error', next).pipe(response)
      })
    },
    generateBundle() {
      for (const [fileName, file] of assets) this.emitFile({ type: 'asset', fileName, source: readFileSync(file) })
    },
  }
}
