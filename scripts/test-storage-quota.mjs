/* global window */
import assert from 'node:assert/strict'

export async function verifyStorageQuota(browser, base, password) {
  const page = await browser.newPage({ serviceWorkers: 'block' })
  const failures = []
  page.on('pageerror', error => failures.push(error.name))
  page.setDefaultTimeout(7500)
  try {
    await page.goto(base + '/#game')
    const input = page.locator('#login input')
    const submit = page.locator('#login .button-primary')
    await input.fill(password)
    await page.evaluate(() => {
      const original = window.Storage.prototype.setItem
      let full = true
      window.Storage.prototype.setItem = function (key, value) {
        if (key.startsWith('upra-') || (full && key.startsWith('fileupra-session:'))) {
          full = false
          throw new window.DOMException('Full', 'QuotaExceededError')
        }
        return original.call(this, key, value)
      }
    })
    const cleanup = page.waitForResponse('**/api/logout')
    await submit.click()
    assert.equal((await cleanup).status(), 200)
    await page.getByText(/освободите место/).waitFor()
    assert.equal(await input.evaluate(field => field.value.length), 0)
    assert.equal(await page.locator('.app-shell').isVisible(), false)
    assert.equal(await page.evaluate(() => Object.keys(window.localStorage).length), 0)

    await input.fill(password)
    await submit.click()
    await page.locator('#game h1').waitFor()
    const toggle = async selector => {
      const control = page.locator(selector)
      const initial = await control.getAttribute('aria-checked')
      await control.click()
      assert.equal(await control.getAttribute('aria-checked'), String(initial !== 'true'))
    }
    await toggle('[data-motion]')
    assert.match(await page.locator('[data-motion-status]').innerText(), /вкладке/)
    await page.locator('.menu-toggle').click()
    const access = page.waitForResponse('**/api/access')
    await page.locator('[data-settings]').click()
    assert.equal((await (await access).json()).devices.length, 1)
    await toggle('[data-theme]')
    await toggle('[data-density]')
    assert.match(await page.locator('[data-preference-status]').innerText(), /вкладке/)
    await page.keyboard.press('Escape')
    await page.locator('.menu-toggle').click()
    await page.locator('[data-logout]').click()
    await page.locator('#login[open]').waitFor()
    assert.deepEqual(failures, [])
  } finally {
    await page.close()
  }
}
