import assert from 'node:assert/strict'
import { checkViewport } from './interaction-checks.mjs'

// A separate month in the disposable browser-test database. Keep financial
// fixtures synthetic, including identifiers that must never reach this page.
const month = '2024-02'
const name = 'Продавец для теста аналитики'
function sampleReport() {
  const sales = []
  for (let day = 1; day <= 21; day++) {
    const dayLabel = String(day).padStart(2, '0') + '.02.2024'
    const sale = (hour, base, acc, work) => sales.push({
      label: `Чек ККМ TEST-PRIVATE-${day}-${hour} от ${dayLabel} ${hour}:30:00`,
      values: [base + acc + work, base, acc, work, work, 0],
    })
    sale(11, 25000, 0, 0)
    sale(14, 70000, 3000, day > 14 ? 2000 : 1000)
    sale(17, 0, day > 14 ? 5000 : 15000, 0)
  }
  const totals = sales[0].values.map((_, i) => sales.reduce((n, r) => n + r.values[i], 0))
  const row = (label, values, person = false) => {
    const cells = Array(48).fill('')
    cells[0] = label
    if (person) { cells[1] = name; cells[2] = 'Продавец' }
    values.forEach((v, i) => {
      cells[5 + i * 4] = [4000000, 3200000, 680000, 120000, 100000, 20000][i]
      cells[6 + i * 4] = v
    })
    return cells.join('\t')
  }
  return [row('Тестовый магазин', totals, true), ...sales.map(s => row(s.label, s.values)), row('Итого', totals)].join('\n')
}

export async function verifyAnalytics(page, base, navigate) {
  const section = page.locator('#analytics')
  const endpoint = base + '/api/analytics?month=' + month
  assert.equal((await page.request.get(endpoint)).status(), 401)
  const fetching = page.waitForResponse(r => r.url().includes('/api/analytics?'))
  await navigate('analytics')
  const current = await fetching
  assert.equal(current.status(), 200)
  assert.equal(await section.locator('h1:focus').count(), 1)
  assert.equal(await page.title(), 'УПРА · Аналитика')
  const headers = { authorization: (await current.request().allHeaders()).authorization }
  assert.equal((await page.request.get(endpoint + 'x', { headers })).status(), 400)
  const put = async (path, data) => {
    const response = await page.request.put(base + '/api/' + path, { headers, data: { ...data, revision: 0 } })
    assert.equal(response.status(), 200, await response.text())
  }
  await put('report', { date: month + '-21', text: sampleReport() })
  await put('schedule', { month, rows: [{ name, days: Array(29).fill('10М') }] })
  const choose = section.locator('input[type="month"]')
  const selected = page.waitForResponse(endpoint)
  await choose.fill(month)
  const response = await selected
  assert.equal(response.headers()['cache-control'], 'no-store')
  assert.doesNotMatch(await response.text(), /TEST-PRIVATE|Продавец для теста|employees|payroll|receipts/i)
  const stats = await response.json()
  assert.equal(stats.month.count, 63)
  assert.equal(stats.month.hours, 210)
  assert.equal(stats.plan.hours, 80)
  const tab = key => section.locator(`[data-an-tab="${key}"]`).click()
  const checkText = async (selector, pattern) =>
    assert.match((await section.locator(selector).innerText()).replace(/\s/g, ''), pattern)
  await checkText('.an-total', /−70000₽/)
  await section.locator('[data-an-category="services"]').click()
  await checkText('.an-total', /\+7000₽/)
  await section.locator('[data-an-period]').selectOption('-1')
  await checkText('.an-total', /^28000₽$/)
  await section.locator('[data-an-period]').selectOption('0')
  await tab('basket')
  await section.locator('[data-an-units]').fill('2')
  await checkText('[data-an-gain] strong', /\+6000₽/)
  await section.locator('[data-an-what="services"]').click()
  await checkText('[data-an-gain] strong', /\+2000₽/)
  await tab('time')
  await section.locator('[data-an-hour="count"]').click()
  await section.locator('[data-an-check]').selectOption('19')
  assert.equal(await section.locator('[data-an-check]').inputValue(), '19')
  await tab('plan')
  await section.locator('[data-an-target]').selectOption('accessories')
  const initial = await section.locator('[data-an-needed] strong').innerText()
  await section.locator('[data-an-factor]').fill('200')
  assert.notEqual(await section.locator('[data-an-needed] strong').innerText(), initial)
  await section.locator('[data-an-reset]').click()
  assert.equal(await section.locator('[data-an-needed] strong').innerText(), initial)
  for (const width of [320, 390, 768, 851, 1280]) {
    await page.setViewportSize({ width, height: 860 })
    for (const key of ['trend', 'basket', 'time', 'plan']) {
      await tab(key)
      await checkViewport(page, width)
      assert.doesNotMatch(await section.innerText(), /NaN|undefined|Infinity/)
    }
  }
  await choose.fill('2024-01')
  await section.locator('.empty-state').waitFor()
  assert.equal(await section.locator('[data-an-needed]').count(), 0)
  // Exercise both the native picker and browsers that fall back to a plain text field.
  const field = section.getByLabel('Месяц аналитики')
  const reads = []
  const track = req => {
    if (req.url().includes('/api/analytics?')) reads.push(req.url())
  }
  page.on('request', track)
  await field.fill('')
  assert.equal(await field.getAttribute('aria-invalid'), 'true')
  await field.evaluate(input => { input.type = 'text' })
  for (const [value, expected] of [['2024-13', /ГГГГ-ММ/], ['9999-12', /прошедший/]]) {
    await field.fill(value)
    await field.blur()
    await section.locator('[data-an-refresh]').click()
    assert.match(await section.locator('#an-month-error').innerText(), expected)
    assert.equal(await field.getAttribute('aria-describedby'), 'an-month-error')
  }
  page.off('request', track)
  assert.deepEqual(reads, [])
  await field.fill(month)
  await field.blur()
  await section.locator('[data-an-needed]').waitFor()
  assert.equal(await field.getAttribute('aria-invalid'), null)
  assert.equal(await field.getAttribute('aria-describedby'), null)
  await field.evaluate(input => { input.type = 'month' })
  await page.setViewportSize({ width: 390, height: 844 })
}
