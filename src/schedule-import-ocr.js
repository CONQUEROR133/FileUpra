import { createWorker, OEM, PSM } from 'tesseract.js'
import workerPath from 'tesseract.js/dist/worker.min.js?url'
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url'
import modelPath from '@tesseract.js-data/rus/4.0.0_best_int/rus.traineddata.gz?url'
import { parseScheduleWords, wordsFromTsv } from './schedule-import.js'

async function highContrastImage(image) {
  const bitmap = await createImageBitmap(image)
  try {
    const { width, height } = bitmap
    if (width * height > 15_000_000) throw new Error()
    const scale = Math.min(1, 3600 / width, 2400 / height, Math.sqrt(6_000_000 / (width * height)))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)

    // Removing light grid lines stops them from being read as part of a shift.
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const luminance = (i) => .21 * pixels.data[i] + .72 * pixels.data[i + 1] + .07 * pixels.data[i + 2]
    let bright = 0
    for (let i = 0; i < pixels.data.length; i += 32) if (luminance(i) > 130) bright++
    const lightBackground = bright >= Math.ceil(pixels.data.length / 32) / 2
    for (let i = 0; i < pixels.data.length; i += 4) {
      const value = (luminance(i) > 130) === lightBackground ? 255 : 0
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = value
    }
    ctx.putImageData(pixels, 0, 0)
    return await new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error()), 'image/png'))
  } finally {
    bitmap.close()
  }
}

export async function recognizeSchedule(image, month, onProgress) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(image.type) || image.size > 12 * 1024 * 1024) {
    throw new Error('Выберите PNG, JPEG или WebP размером до 12 МБ.')
  }
  let cleanImage
  try {
    cleanImage = await highContrastImage(image)
  } catch {
    throw new Error('Не удалось открыть изображение. Обрежьте скриншот до таблицы и попробуйте ещё раз.')
  }
  let worker
  let abandoned = false
  let timer
  const stop = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Распознавание заняло слишком много времени. Попробуйте уменьшить скриншот.')), 90_000)
  })
  async function run() {
    onProgress('Загружаю модуль распознавания…')
    const langPath = new URL('.', new URL(modelPath, document.baseURI)).href
    let fail
    const error = new Promise((_, reject) => { fail = reject })
    const pending = createWorker('rus', OEM.LSTM_ONLY, {
      corePath, workerPath, langPath, workerBlobURL: false, cacheMethod: 'none',
      errorHandler: () => fail(new Error('Не удалось запустить распознавание в браузере.')),
      logger: ({ status, progress }) => {
        if (!abandoned && status === 'recognizing text') onProgress(`Распознаю график: ${Math.round(progress * 100)}%…`)
      },
    }).then(async instance => {
      if (abandoned) { await instance.terminate(); return null }
      return (worker = instance)
    })
    await Promise.race([pending, error])
    if (abandoned) return
    let failure
    let best
    for (const [mode, input] of [[PSM.SINGLE_BLOCK, cleanImage], [PSM.SPARSE_TEXT, image]]) {
      if (abandoned) return
      await Promise.race([worker.setParameters({ tessedit_pageseg_mode: mode }), error])
      const result = await Promise.race([worker.recognize(input, {}, { tsv: true }), error])
      try {
        const parsed = parseScheduleWords(wordsFromTsv(result.data.tsv), month)
        if (!parsed.skipped) return parsed
        const score = parsed.candidates.reduce((n, row) => n + row.shifts.length, 0) - parsed.skipped
        if (!best || score > best.score) best = { parsed, score }
      } catch (problem) {
        failure = problem
      }
    }
    if (!best) throw failure
    return best.parsed
  }
  try {
    return await Promise.race([run(), stop])
  } finally {
    abandoned = true
    clearTimeout(timer)
    await worker?.terminate()
  }
}
