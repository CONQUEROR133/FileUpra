// Render one line at a time so OCR cannot move an employee to another grid row.
function labelLine(source, row) {
  const { name, total } = row
  const scale = Math.min(6, Math.max(1, 68 / name.height))
  const padding = 12
  const line = document.createElement('canvas')
  line.width = Math.ceil((name.width + total.width) * scale) + 3 * padding
  line.height = Math.ceil(Math.max(name.height, total.height) * scale) + 2 * padding
  const ctx = line.getContext('2d')
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, line.width, line.height)
  ctx.imageSmoothingQuality = 'high'
  ctx.filter = 'grayscale(1) contrast(2.2)'
  for (const [cell, left] of [[name, padding], [total, padding * 2 + name.width * scale]]) {
    ctx.drawImage(source, cell.x, cell.y, cell.width, cell.height,
      left, padding, cell.width * scale, cell.height * scale)
  }
  return line
}

export async function readScheduleLabels(canvas, rows, onProgress = () => {}, signal) {
  const labels = rows.map(() => ({ name: '', totalHours: null }))
  if (!rows.length || signal?.aborted) return labels
  let worker
  let stop
  const stopped = new Promise((_, reject) => { stop = reject })
  const cancel = () => stop(new Error('Распознавание отменено.'))
  let finished = false
  async function recognize() {
    const { default: { createWorker, OEM, PSM } } = await import('tesseract.js')
    if (finished) return
    const base = new URL(import.meta.env.BASE_URL + __FILEUPRA_OCR_DIR__, document.baseURI)
    worker = await createWorker('rus', OEM.LSTM_ONLY, {
      workerPath: new URL('worker.min.js', base).href,
      corePath: new URL('tesseract-core-lstm.wasm.js', base).href,
      langPath: base.href,
      workerBlobURL: false,
      cachePath: base.href,
      errorHandler: stop,
    })
    if (finished) {
      await worker.terminate()
      return
    }
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE })
    for (const [i, row] of rows.entries()) {
      const { data } = await worker.recognize(labelLine(canvas, row))
      const text = data.text.trim()
      const total = text.match(/(\d+(?:[,.]\d+)?)\s*$/u)
      const name = (total ? text.slice(0, total.index) : text)
        .replace(/[^А-ЯЁа-яёA-Za-z\s'-]/gu, ' ').replace(/\s+/gu, ' ').trim()
      labels[i] = { name, totalHours: total ? Number(total[1].replace(',', '.')) : null }
      onProgress((i + 1) / rows.length)
    }
  }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    await Promise.race([recognize(), stopped])
  } catch {
    // Keep successfully read names; all other rows can be filled from the preview.
  } finally {
    finished = true
    signal?.removeEventListener('abort', cancel)
    await worker?.terminate()
  }
  return labels
}
