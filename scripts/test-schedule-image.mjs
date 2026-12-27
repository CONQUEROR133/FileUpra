import assert from 'node:assert/strict'
import { checkDisclosure } from './interaction-checks.mjs'

// Use the same user-visible import path as a PNG selected from the device.
export async function verifyScheduleImage(page) {
  const month = '2096-03'
  const names = ['Иванов Иван', 'Петров Иван']
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await page.locator('[data-page=schedule]').click()
  const monthField = page.locator('[data-month]')
  await monthField.fill(month)
  await monthField.dispatchEvent('change')
  await page.locator('[data-image-file]').waitFor({ state: 'attached' })
  const cachedAssets = () => page.evaluate(async () => {
    const cache = await caches.open('fileupra-ocr')
    return (await cache.keys()).map(request => new URL(request.url).pathname)
  })
  assert.equal((await cachedAssets()).length, 0, 'OCR assets loaded before the first import')

  const png = await page.evaluate(names => {
    const canvas = document.createElement('canvas')
    const rowHeight = 32
    const dayWidth = 24
    const days = 31
    const start = 218
    const end = start + days * dayWidth
    canvas.width = end + 61
    canvas.height = rowHeight * names.length + 1
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = '#000'
    const borders = [0, 200, ...Array.from({ length: days + 1 }, (_, i) => start + i * dayWidth), end + 60]
    for (const x of borders) ctx.fillRect(x, 0, 1, canvas.height)
    for (let i = 0; i <= names.length; i++) ctx.fillRect(0, i * rowHeight, canvas.width, 1)
    ctx.font = '20px Arial'
    const eight = ['.###.', '#...#', '#...#', '.###.', '.###.', '#...#', '#...#', '.###.']
    names.forEach((name, i) => {
      const y = i * rowHeight
      ctx.fillText(name, 6, y + 23)
      ctx.fillText('8', end + 8, y + 23)
      eight.forEach((line, dy) => [...line].forEach((pixel, dx) => {
        if (pixel === '#') ctx.fillRect(start + i * dayWidth + 7 + dx * 2, y + 8 + dy * 2, 2, 2)
      }))
    })
    return canvas.toDataURL('image/png').split(',')[1]
  }, names)

  const image = { name: 'synthetic-schedule.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') }
  async function review() {
    await page.locator('[data-image-file]').setInputFiles(image)
    const rows = page.locator('[data-image-row]')
    await rows.nth(1).waitFor({ timeout: 45_000 })
    for (const [i, name] of names.entries()) {
      assert.equal(await rows.nth(i).locator('[data-name]').inputValue(), name)
      assert.equal(await rows.nth(i).locator('[data-hours]').textContent(), '8')
      assert.equal(await rows.nth(i).locator('[data-shift]').nth(i).inputValue(), '8')
      assert.equal(await rows.nth(i).locator('[data-shift]').nth(2).inputValue(), '')
    }
  }
  await review()
  assert.equal((await cachedAssets()).length, 3)
  await checkDisclosure(page.locator('.image-dialog summary'))
  const include = page.locator('[data-include]')
  for (const row of await include.all()) await row.uncheck()
  assert.ok(await page.locator('[data-apply]').isDisabled())
  for (const row of await include.all()) await row.check()
  assert.ok(await page.locator('[data-apply]').isEnabled())
  await page.locator('[data-cancel]').click()
  await page.locator('.image-dialog').waitFor({ state: 'detached' })
  const context = page.context()
  await context.setOffline(true)
  try {
    await review()
    await page.locator('[data-apply]').click()
  } finally {
    await context.setOffline(false)
  }
  await page.locator('[data-save]').click()
  await page.getByText('График сохранён.', { exact: true }).waitFor()
  await page.reload()
  await page.locator('[data-month]').fill(month)
  await page.locator('[data-month]').dispatchEvent('change')
  for (const [i, name] of names.entries()) {
    const row = page.locator('.schedule-table tbody tr').filter({ hasText: name })
    await row.waitFor()
    assert.equal(await row.locator('.shift-input').nth(i).inputValue(), '8')
  }
}
