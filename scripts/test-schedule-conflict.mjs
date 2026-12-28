import assert from 'node:assert/strict'

// Two real editors share the temporary database. Simulate incomplete responses and one failed read.
export async function verifyScheduleConflict(page) {
  const firstDay = page.locator('.shift-input').first()
  await firstDay.fill('7,5')
  await page.route('**/api/manage?*', route => route.abort('failed'), { times: 1 })
  await page.locator('#schedule [data-month]').dispatchEvent('change')
  const retry = page.locator('#schedule [data-retry]')
  await retry.waitFor({ timeout: 5000 })
  assert.equal(await firstDay.inputValue(), '7,5')
  await retry.click()
  await firstDay.waitFor({ timeout: 5000 })
  assert.equal(await firstDay.inputValue(), '7,5')
  assert.equal(await retry.isVisible(), false)
  await page.locator('[data-schedule-tools] summary').click()

  const other = await page.context().newPage()
  try {
    await other.goto(page.url())
    await other.locator('.shift-input').first().fill('9')
    await other.locator('[data-save]').click()
    await other.getByText('График сохранён.', { exact: true }).waitFor({ timeout: 5000 })
  } finally {
    await other.close()
  }

  const save = page.locator('[data-save]')
  const reload = page.locator('#schedule [data-reload]')
  await page.route('**/api/schedule', route => route.fulfill({ json: { revision: 2 } }), { times: 1 })
  await save.click()
  await page.getByText(/Сервер не подтвердил версию графика/).waitFor({ timeout: 5000 })
  assert.equal(await firstDay.inputValue(), '7,5')
  assert.equal(await save.isEnabled(), true)

  const write = page.waitForResponse('**/api/schedule')
  await save.click()
  assert.equal((await write).status(), 409)
  await reload.waitFor({ timeout: 5000 })
  const name = page.locator('[data-add] input')
  await name.fill('Новая строка черновика')
  await name.press('Enter')
  assert.equal(await reload.isVisible(), true)
  assert.equal(await save.isDisabled(), true)

  await page.route('**/api/manage?*', route => route.fulfill({ status: 503, json: { error: 'Ошибка чтения' } }), {
    times: 1,
  })
  await reload.click()
  await page.getByText(/Ошибка чтения/).waitFor({ timeout: 5000 })
  assert.equal(await firstDay.inputValue(), '7,5')
  assert.equal(await page.locator('.schedule-table tbody tr').count(), 2)
  assert.equal(await save.isDisabled(), true)

  await page.route('**/api/manage?*', route => route.fulfill({ json: { schedule: {}, roster: [] } }), { times: 1 })
  await reload.click()
  await page.getByText(/Не удалось прочитать график/).waitFor({ timeout: 5000 })
  assert.equal(await firstDay.inputValue(), '7,5')

  await reload.click()
  await page.locator('.shift-input[value="9"]').first().waitFor({ timeout: 5000 })
  assert.equal(await firstDay.inputValue(), '9')
  assert.equal(await page.locator('.schedule-table tbody tr').count(), 1)
  assert.equal(await reload.isVisible(), false)
  assert.equal(await save.isDisabled(), true)
}
