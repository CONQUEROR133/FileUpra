import assert from 'node:assert/strict'

export async function verifyOverviewRecovery(page) {
  const root = page.locator('#goals')
  const status = root.locator('[data-status]')
  const filter = root.locator('[data-on-shift]')
  const snapshot = () => root.locator('[data-store], [data-day], [data-team]').allInnerTexts()
  const before = await snapshot()
  const error = status.filter({ hasText: /Показаны последние загруженные данные/ })
  const refresh = async () => {
    await page.locator('.menu-toggle').click()
    await page.locator('#app-menu [data-refresh]').click()
  }
  const path = '**/api/goals'
  const broken = async route => {
    const response = await route.fetch()
    const json = await response.json()
    await route.fulfill({ response, json: { ...json, storeName: 'Неполный ответ', employees: null } })
  }
  await page.route(path, broken)
  try {
    await refresh()
    await error.waitFor({ timeout: 5000 })
    assert.deepEqual(await snapshot(), before)
    await filter.check()
    await filter.uncheck()
    assert.deepEqual(await snapshot(), before)
    assert.doesNotMatch(await status.innerText(), /TypeError|null|undefined|filter/)
  } finally {
    await page.unroute(path, broken)
  }
  await refresh()
  await error.waitFor({ state: 'hidden', timeout: 5000 })
  assert.deepEqual(await snapshot(), before)
  assert.equal(await root.getAttribute('aria-busy'), null)
}
