import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { installedRelease, releaseLabel } from '../server/release.js'
import { chromium } from 'playwright'
import { verifyPasskey } from './passkey-smoke.mjs'
import { verifyStorageQuota } from './test-storage-quota.mjs'
import { verifyAnalytics } from './analytics-smoke.mjs'
import { verifyScheduleConflict } from './test-schedule-conflict.mjs'
import { verifyScheduleImage } from './test-schedule-image.mjs'
import { checkDisclosure, checkViewport } from './interaction-checks.mjs'
import { verifyOverviewRecovery } from './test-overview-recovery.mjs'

const data = await mkdtemp(join(tmpdir(), 'fileupra-browser-'))
const password = randomBytes(24).toString('base64url')
// Run the actual tablet layout outside the checkout, without node_modules.
const root = join(data, 'app')
for (const name of ['dist', 'server', 'src', 'package.json']) {
  await cp(name, join(root, name), { recursive: true })
}
const manifest = JSON.parse(await readFile('dist/release.json', 'utf8'))
assert.equal(installedRelease(root), releaseLabel(manifest))
await copyFile('dist-server/webauthn.mjs', join(root, 'server/webauthn.mjs'))
await copyFile('dist-server/payroll-math.js', join(root, 'src/payroll-math.js'))
assert.equal(installedRelease(root), releaseLabel(manifest))
const server = spawn(process.execPath, ['server/index.js'], {
  cwd: root,
  env: { ...process.env, HOST: '127.0.0.1', PORT: '0', FILEUPRA_DATA_DIR: data,
    FILEUPRA_BACKUP_DIR: join(data, 'backups'), FILEUPRA_REMOTE_PORT: '', FILEUPRA_PASSWORD: password },
  stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
})
const stopped = once(server, 'exit')
const output = createInterface({ input: server.stdout })
let browser
try {
  const [line] = await Promise.race([
    once(output, 'line', { signal: AbortSignal.timeout(15000) }),
    stopped.then(() => { throw new Error('Сервер завершился до запуска браузера') }),
  ])
  const base = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
  assert.ok(base, line)
  browser = await chromium.launch({ executablePath: process.env.FILEUPRA_TEST_CHROMIUM || undefined })
  await verifyPasskey(browser, root)
  await verifyStorageQuota(browser, base, password)
  // The initial HTML must remain usable even when the entry module never runs.
  const startup = await browser.newPage({ serviceWorkers: 'block' })
  await startup.route('**/assets/index-*.js', route => route.abort(), { times: 1 })
  await startup.goto(base)
  await startup.locator('[data-startup] a').click({ timeout: 5000 })
  await startup.locator('#login').waitFor({ timeout: 5000 })
  await startup.waitForFunction(() => window.performance.getEntriesByName('first-contentful-paint').length > 0,
    null, { timeout: 5000 })
  assert.equal(await startup.locator('[data-startup]').isVisible(), false)
  await startup.close()
  const noScript = await browser.newPage({ javaScriptEnabled: false })
  await noScript.goto(base)
  await noScript.locator('[data-startup] a').waitFor({ timeout: 5000 })
  assert.match(await noScript.locator('[data-startup]').innerText(), /включите JavaScript/)
  assert.equal(await noScript.locator('#login').isVisible(), false)
  await noScript.close()

  for (const blocked of ['localStorage', 'sessionStorage', 'quota']) {
    const restricted = await browser.newPage({ serviceWorkers: 'block' })
    const failures = []
    restricted.on('pageerror', error => failures.push(error.message))
    restricted.on('request', request => {
      if (new URL(request.url()).pathname.startsWith('/api/')) failures.push('Unexpected API request')
    })
    await restricted.addInitScript(key => {
      if (key === 'quota') {
        window.Storage.prototype.setItem = () => { throw new window.DOMException('Full', 'QuotaExceededError') }
      } else {
        Object.defineProperty(window, key, { get() { throw new window.DOMException('Denied', 'SecurityError') } })
      }
    }, blocked)
    await restricted.goto(base)
    if (blocked === 'sessionStorage') {
      assert.equal(await restricted.locator('#login input').isVisible(), true)
    } else {
      assert.equal(await restricted.locator('#login').isVisible(), false)
      assert.equal(await restricted.locator('[data-startup] a').isVisible(), true)
      assert.match(await restricted.locator('[data-startup]').innerText(), /сохранять данные/)
    }
    assert.deepEqual(failures, [])
    await restricted.close()
  }
  // Storage permissions can change after sign-in. A failed removal must not leave the dashboard visible.
  const revoked = await browser.newPage({ serviceWorkers: 'block' })
  const logoutErrors = []
  revoked.on('pageerror', error => logoutErrors.push(error.name))
  await revoked.goto(base)
  await revoked.locator('#login input').fill(password)
  await revoked.locator('#login .button-primary').click()
  await revoked.locator('#goals h1').waitFor()
  await revoked.evaluate(() => {
    const remove = window.Storage.prototype.removeItem
    window.Storage.prototype.removeItem = function (key) {
      if (!key.startsWith('fileupra-session:')) return remove.call(this, key)
      window.Storage.prototype.removeItem = remove
      throw new window.DOMException('Denied', 'SecurityError')
    }
  })
  await revoked.locator('.menu-toggle').click()
  await revoked.locator('[data-logout]').click()
  const clearLogin = revoked.locator('[data-startup] a:visible')
  await clearLogin.waitFor({ timeout: 5000 })
  assert.equal(await revoked.locator('.app-shell, dialog').count(), 0)
  assert.equal(await clearLogin.evaluate(link => link === document.activeElement), true)
  await clearLogin.click()
  await revoked.locator('#login[open]').waitFor({ timeout: 5000 })
  assert.equal(await revoked.evaluate(() =>
    Object.keys(window.localStorage).some(key => key.startsWith('fileupra-session:'))), false)
  assert.deepEqual(logoutErrors, [])
  await revoked.close()

  // A failed dynamic import must not strand an authenticated user on a blank page.
  const interrupted = await browser.newContext({ serviceWorkers: 'block' })
  const retryPage = await interrupted.newPage()
  let workspaceRequests = 0
  let interruptedNetwork = true
  await retryPage.route('**/assets/workspace-*.js', route => {
    workspaceRequests++
    return interruptedNetwork ? route.abort('failed') : route.continue()
  })
  await retryPage.goto(base + '/#growth', { waitUntil: 'networkidle' })
  assert.equal(workspaceRequests, 0)
  await retryPage.locator('#login input').fill(password)
  await retryPage.locator('#login .button-primary').click()
  const retry = retryPage.getByRole('button', { name: 'Обновить страницу' })
  await retry.waitFor({ timeout: 5000 })
  assert.equal(await retryPage.locator('[data-opening] [data-logout]').isVisible(), true)
  assert.ok(workspaceRequests > 0)
  interruptedNetwork = false
  await retry.click()
  await retryPage.locator('#growth h1').waitFor({ timeout: 5000 })
  await retryPage.getByRole('button',{name:'Меню', exact:true}).click()
  await retryPage.locator('[data-logout]').click()
  await retryPage.locator('#login').waitFor()
  await interrupted.close()

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await context.route(/^https?:\/\//, route => {
    if (new URL(route.request().url()).origin === base) return route.continue()
    return route.abort('blockedbyclient')
  })
  const page = await context.newPage()
  const menu = page.getByRole('button', { name: 'Меню', exact: true })
  async function checkLocation(id) {
    const heading = page.locator('#' + id + ' h1:focus')
    await heading.waitFor({ timeout: 5000 })
    assert.equal(await page.title(), 'УПРА · ' + await heading.textContent())
    assert.equal(await page.locator('.rail-link[aria-current="location"]').getAttribute('data-page'), id)
  }
  async function navigate(id) {
    const link = page.locator('[data-page='+id+']')
    if (!await link.isVisible()) await menu.click()
    await link.click()
    await page.locator('#'+id).waitFor()
  }
  const errors = []
  const beforeLogin = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.text().startsWith('CSP violation:')) errors.push(message.text())
  })
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', event => {
      console.error('CSP violation:', event.effectiveDirective)
    })
  })
  function recordRequest(req) {
    if (new URL(req.url()).pathname.startsWith('/api/')) beforeLogin.push(req.url())
  }
  page.on('request', recordRequest)
  const documentResponse = await page.goto(base, { waitUntil: 'networkidle' })
  assert.equal(documentResponse.headers()['content-security-policy'], "frame-ancestors 'self'")
  assert.equal(documentResponse.headers()['x-frame-options'], 'SAMEORIGIN')
  assert.equal(documentResponse.headers()['referrer-policy'], 'same-origin')
  assert.equal(documentResponse.headers()['x-content-type-options'], 'nosniff')
  assert.equal(await page.locator('meta[name=referrer]').getAttribute('content'), 'same-origin')
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')
  assert.ok(policy.split('; ').includes("script-src 'self'"))
  assert.ok(policy.split('; ').includes("connect-src 'self'"))
  assert.equal(await page.locator('#login').isVisible(), true)
  assert.deepEqual(beforeLogin, [])
  page.off('request', recordRequest)
  const meta = selector => page.locator('head meta[' + selector + ']').getAttribute('content')
  assert.equal(await meta('name="robots"'), 'noindex')
  assert.match(await meta('name="description"'), /вход/)
  assert.equal(await meta('property="og:title"'), await page.title())
  const site = new URL(await meta('property="og:url"'))
  const image = new URL(await meta('property="og:image"'))
  assert.equal(site.protocol, 'https:')
  assert.equal(image.href, new URL('icon-512.png', site).href)
  for (const path of ['icon-512.png', await page.locator('link[rel="icon"]').getAttribute('href')]) {
    const icon = await page.request.get(new URL(path, base).href)
    assert.equal(icon.status(), 200)
    assert.equal(icon.headers()['content-type'], 'image/png')
  }
  await page.locator('#login input').fill(password)
  const submitLogin = page.locator('#login .button-primary')
  const probe = page.getByRole('button', { name: 'Проверить связь' })
  await page.route('**/api/login', route => route.abort('connectionfailed'), { times: 1 })
  await submitLogin.click()
  await probe.waitFor()
  assert.match(await page.locator('[data-login-status]').innerText(), /связаться/)
  const checking = page.waitForRequest('**/api/goals')
  await probe.click()
  const request = await checking
  assert.equal(request.method(), 'GET')
  assert.equal(request.headers().authorization, undefined)
  assert.equal(request.postData(), null)
  await page.getByText('Сервер отвечает.', { exact: false }).waitFor()
  await page.route('**/api/login', route => route.fulfill({ status: 502, contentType: 'text/html', body: 'Bad gateway' }), { times: 1 })
  await submitLogin.click()
  await page.getByText(/HTTP 502/).waitFor()
  await page.route('**/api/login', route => route.fulfill({ status: 401, json: { error: 'Неверный пароль.' } }), { times: 1 })
  await submitLogin.click()
  await page.getByText('Неверный пароль.', { exact: true }).waitFor()
  assert.equal(await probe.count(), 0)
  await submitLogin.click()
  await page.locator('#login').waitFor({ state: 'hidden' })
  await checkLocation('goals')
  await menu.press('Enter')
  await page.locator('[data-page=payroll]').press('Enter')
  await checkLocation('payroll')
  await page.locator('#payroll .pay-empty a[href="#report"]').click()
  await checkLocation('report')
  await page.goBack()
  await checkLocation('payroll')
  await page.goForward()
  await checkLocation('report')
  // Back from settings must leave the previous section interactive.
  await menu.click()
  await page.locator('[data-settings]').click()
  await page.locator('.preferences[open]').waitFor()
  await page.goBack()
  await checkLocation('payroll')
  assert.equal(await page.locator('dialog[open]').count(), 0)
  await page.goForward()
  await checkLocation('report')
  const reportInput = page.locator('textarea[name=report]')
  const reportPreview = page.locator('#report .preview-panel')
  assert.equal(await reportPreview.isVisible(), false)
  await reportInput.fill('Текст вместо отчёта')
  assert.equal(await reportInput.getAttribute('aria-invalid'), 'true')
  assert.equal(await page.locator('[data-report] button[type=submit]').isDisabled(), true)
  assert.equal(await reportPreview.isVisible(), false)
  function reportRow(name, fact, total = false) {
    const cells = Array(48).fill('')
    Object.assign(cells, { 0: total ? 'Итого' : 'Тест Архангельск', 1: name, 2: total ? '' : 'Продавец',
      3: '176', 4: '1', 5: '10000000', 6: fact, 13: '200', 14: '100', 17: '220', 18: '200' })
    return cells.join('\t')
  }
  const names = ['Тестов Алексей', 'Другов Алексей']
  const detail=reportRow(names[0],'1000').split('\t')
  Object.assign(detail,{10:'700',22:'200'})
  const sale=[...detail]
  Object.assign(sale,{0:'Чек ККМ 1',1:'',2:''})
  const sum=[...sale]
  sum[0]='Итого'
  await page.locator('textarea[name=report]').fill([detail,sale,sum].map(c=>c.join('\t')).join('\n'))
  await page.locator('.sa-quality .sa-line').first().waitFor()
  assert.equal(await reportInput.getAttribute('aria-invalid'), null)
  assert.equal(await reportPreview.isVisible(), true)
  assert.match(await page.locator('.sa-quality').innerText(),/100%/)
  await page.locator('textarea[name=report]').fill([
    reportRow(names[0], '7000000'), reportRow(names[1], '9000000'), reportRow('', '16000000', true),
  ].join('\n'))
  // Expire only the synchronous start of the history check. The next submit must still work.
  const draft = await reportInput.inputValue()
  const earlyWrites = []
  const recordWrite = request => {
    if (request.method() === 'PUT') earlyWrites.push(new URL(request.url()).pathname)
  }
  page.on('request', recordWrite)
  const readTimeout = await page.evaluate(() => {
    const timeout = window.AbortSignal.timeout
    let ms
    window.AbortSignal.timeout = duration => {
      ms = duration
      return window.AbortSignal.abort(new window.DOMException('Test timeout', 'TimeoutError'))
    }
    try {
      document.querySelector('[data-report]').requestSubmit()
      return ms
    } finally {
      window.AbortSignal.timeout = timeout
    }
  })
  assert.equal(readTimeout, 15000)
  await page.locator('[data-feedback]').getByText(/не ответил вовремя/).waitFor({ timeout: 5000 })
  assert.equal(await reportInput.isEditable(), true)
  assert.equal(await reportInput.inputValue(), draft)
  page.off('request', recordWrite)
  assert.deepEqual(earlyWrites, [])
  const written = page.waitForResponse(r => r.url().endsWith('/api/report') && r.request().method() === 'PUT')
  await page.locator('[data-report] button[type=submit]').click()
  assert.equal((await written).status(), 200)
  const preview=page.getByRole('region',{name:'Предпросмотр отчёта 1С'})
  await preview.focus()
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(()=>(document.activeElement?.scrollLeft??0)>0,null,{timeout:3000})
  for(const section of await page.locator('main > section').all()){
    assert.equal(await section.locator('h1').count(),1)
  }
  const sample={actual:{turnover:358000,accessories:31000,services:9800},
    hours:{turnover:627603,accessories:72135,services:38893}}
  await page.route('**/api/growth',async route=>{
    const response=await route.fetch()
    const json=await response.json()
    assert.ok(json.pulse?.state)
    json.pulse={state:'ready',start:'10:25',asOf:'15:30',fraction:.5,store:sample,
      team:[{...sample,name:'Тестовый сотрудник'}]}
    await route.fulfill({response,json})
  },{times:1})
  await navigate('growth')
  await checkLocation('growth')
  await page.locator('#growth .sp-shell > summary').click()
  assert.match(await page.locator('#growth .sp-grid').first().innerText(),/716.000/)
  await page.locator('#growth .sp-team > summary').click()
  await page.locator('#growth .sp-person > summary').click()
  await page.locator('#growth .sp-person .sp-meter').first().waitFor()
  await checkDisclosure(page.locator('.gr-person summary').first())
  await page.locator('.gr-person summary').first().click()
  await page.locator('.gr-person[open] .gr-below').first().waitFor()
  assert.equal(await page.locator('#growth select').count(),1)
  assert.equal(await page.locator('#growth input').count(),0)
  assert.doesNotMatch(await page.locator('#growth').innerText(),/Мурманск|Дата отчёта|Динамика магазина/)
  const checkWidth=async()=>{
    for (const width of [320,390,768,1440]) {
      await page.setViewportSize({width,height:844})
      await checkViewport(page,width)
    }
  }
  await checkWidth()
  await page.locator('[data-kpi]').selectOption('accessories')
  assert.equal(await page.locator('.gr-person').count(), 2)
  assert.equal(await page.locator('.gr-person.gr-below').count(), 2)
  assert.equal(await page.locator('.gr-team .gr-recovery').count(),2)
  await checkWidth()
  await page.locator('[data-kpi]').selectOption('insurance')
  assert.match(await page.locator('.gr-store').innerText(),/Нет данных для расчёта/)
  await checkWidth()
  await page.setViewportSize({width:390,height:844})
  await navigate('report')
  await page.locator('#report .extra summary').click()
  await page.locator('[data-result] table').waitFor()
  await navigate('goals')
  await page.locator('[data-fold=pace] summary').waitFor()
  await verifyOverviewRecovery(page)
  assert.equal(await page.locator('#goals [data-pulse], #goals [data-fold=changes]').count(),0)
  assert.equal(await page.locator('.overview-head button:visible').count(),1)
  assert.equal(await page.locator('[data-fold=month]').count(),0)
  assert.equal(await page.locator('[data-page=forecast]').count(),0)
  await page.evaluate(()=>navigator.serviceWorker.ready)
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller)
  const forecastAssets=async()=>page.evaluate(async()=>{
    const keys=await caches.keys()
    const files=await Promise.all(keys.map(async key=>(await caches.open(key)).keys()))
    return files.flat().map(request=>request.url).filter(url=>url.includes('/assets/forecast-view-'))
  })
  assert.deepEqual(await forecastAssets(),[],'React should not be precached with the overview')
  const turnover=page.locator('[data-forecast=turnover]')
  await turnover.click()
  await page.locator('#forecast [data-projected]').waitFor()
  assert.match(await page.locator('#forecast .fc-estimate').innerText(),/16\s000\s000/)
  await checkWidth()
  await page.locator('.sales-close').click()
  await page.waitForFunction(async()=>await caches.has('fileupra-forecast') &&
    (await (await caches.open('fileupra-forecast')).keys()).length>=2)
  const cached=await forecastAssets()
  assert.equal(cached.length,2)
  assert.equal(cached.some(url=>url.endsWith('.js')),true)
  assert.equal(cached.some(url=>url.endsWith('.css')),true)
  await page.locator('[data-fold=pace] summary').click()
  assert.match(await page.locator('[data-fold=pace]').innerText(),/Качество продаж/)
  await checkWidth()
  await page.locator('[data-open-brief]').click()
  const briefing=page.locator('[data-briefing]')
  assert.match(await briefing.locator('textarea').inputValue(),/Цели на/)
  await checkWidth()
  await briefing.locator('select').selectOption('short')
  assert.match(await briefing.locator('textarea').inputValue(),/^Цели на/)
  const copyBrief = briefing.locator('[data-copy-brief]')
  const warning = briefing.locator('#brief-warning')
  const briefText = await briefing.locator('textarea').inputValue()
  const unavailable = route => route.fulfill({ status: 503, json: { error: 'Ошибка обновления' } })
  await copyBrief.scrollIntoViewIfNeeded()
  const copyPosition = await copyBrief.boundingBox()
  assert.equal(await warning.isVisible(), false)
  await page.route('**/api/goals', unavailable)
  try {
    await warning.waitFor({ timeout: 10000 })
    assert.equal(await copyBrief.getAttribute('aria-describedby'), 'brief-warning')
    assert.equal(await briefing.locator('textarea').inputValue(), briefText)
    assert.ok(Math.abs((await copyBrief.boundingBox()).y - copyPosition.y) < 1)
    await copyBrief.click()
    await briefing.locator('[role=status]').getByText(/скопир/i).waitFor()
    assert.ok(await warning.isVisible())
  } finally {
    await page.unroute('**/api/goals', unavailable)
  }
  await page.keyboard.press('Escape')
  await briefing.waitFor({state:'hidden'})
  await menu.click()
  await page.locator('#app-menu [data-refresh]').click()
  await page.locator('#goals [data-status]').filter({ hasText: /Показаны последние/ }).waitFor({ state: 'hidden' })
  assert.equal(await copyBrief.getAttribute('aria-describedby'), null)
  await page.setViewportSize({width:390,height:844})
  await page.locator('.person-link').first().click()
  await page.locator('[data-more] .numbers').waitFor()
  await page.locator('[data-person-dialog] button').click()
  await page.locator('[data-open-brief]').click()
  await page.goBack()
  await checkLocation('report')
  assert.equal(await page.locator('dialog[open]').count(), 0)
  await page.goForward()
  await checkLocation('goals')
  const apiRelease = page.locator('[data-api-release]')
  assert.equal(await apiRelease.textContent(), releaseLabel(manifest))
  await menu.click()
  await page.locator('[data-settings]').click()
  await page.locator('[data-all]').waitFor()
  assert.equal(await apiRelease.textContent(), releaseLabel(manifest))
  for (const selector of ['[data-theme]', '[data-density]']) {
    const control = page.locator(selector)
    assert.equal(await control.getAttribute('role'), 'switch')
    const initial = await control.getAttribute('aria-checked')
    await control.click()
    assert.equal(await control.getAttribute('aria-checked'), String(initial !== 'true'))
    await control.click()
    assert.equal(await control.getAttribute('aria-checked'), initial)
  }
  await page.locator('.sheet[open] form button').click()
  await page.locator('.menu-toggle:focus').waitFor({timeout:1500})
  await navigate('game')
  await checkLocation('game')
  await page.locator('.gm-hero').waitFor({timeout:6000})
  assert.equal(await page.locator('[data-player] option').count(),2)
  await page.locator('[data-player]').selectOption({index:1})
  assert.equal(await page.locator('[data-stage]').count(),7)
  assert.match(await page.locator('[data-stage]').last().innerText(),/120%/)
  await page.locator('[data-stage="4"]').click()
  await page.locator('[data-gm-events] summary').click()
  assert.match(await page.locator('[data-stage-label]').innerText(),/Северное сияние/)
  await checkWidth()
  const locked=page.locator('.gm-badge').filter({hasText:'Закрыто'}).first()
  assert.match(await locked.ariaSnapshot(),/button ".*Закрыто"/)
  await page.locator('.gm-badge').first().click()
  await page.locator('.gm-prize[open] canvas').press('ArrowRight')
  await page.keyboard.press('Escape')
  await page.locator('[data-motion]').click()
  await page.locator('[data-scenario]').click()
  await page.locator('#payroll .eg-box[open]').waitFor()
  assert.equal(await page.locator('[data-payroll-person] option:checked').innerText(),names[1])
  await page.locator('.eg-box > summary').click()
  await page.setViewportSize({width:390,height:844})
  await navigate('payroll')
  const employees = page.locator('[data-payroll-person]')
  await page.locator('#payroll [data-payroll-results]:not([aria-busy])').waitFor()
  await page.locator('.payroll-panel:visible [data-employee="0"]').click()
  assert.equal(await employees.locator('option:checked').innerText(), names[0])
  assert.equal(await employees.evaluate(e => e === document.activeElement), true)
  await employees.selectOption({ label: names[1] })
  assert.equal(await page.locator('.payroll-panel:visible [aria-current=true]').innerText(),names[1])
  assert.equal(await page.locator('.pay-earned a[href="#report"]').isVisible(), true)
  const game=page.locator('.eg-box')
  const field=key=>game.locator('[data-amount='+key+']')
  await game.locator(':scope > summary').click()
  await game.locator('.eg-base').evaluate(d=>d.open=true)
  await field('base').fill('35000')
  await field('goal').fill('100000')
  await game.locator('.eg-pay').waitFor()
  const suggested=await field('turnover').inputValue()
  assert.ok(suggested)
  await game.locator('.eg-manual summary').click()
  await game.locator('[data-fact]').click()
  assert.equal((await field('turnover').inputValue()).replace(/\s/g,''),'9000000')
  await game.locator('[data-auto]').click()
  assert.equal(await field('turnover').inputValue(),suggested)
  await field('turnover').fill('1')
  await game.locator('.eg-alert').waitFor()
  await game.locator('[data-auto]').click()
  await game.locator('.eg-ladder summary').click()
  assert.equal(await game.locator('[data-step]').last().getAttribute('data-step'),'120')
  await game.locator('[data-step="110"]').click()
  assert.equal((await field('turnover').inputValue()).replace(/\s/g,''),'11000000')
  await checkWidth()
  await employees.selectOption({label:names[0]})
  assert.equal(await field('goal').inputValue(),'')
  await employees.selectOption({label:names[1]})
  assert.equal((await field('goal').inputValue()).replace(/\s/g,''),'100000')
  await game.locator(':scope > summary').click()
  await page.locator('[data-phase=hours]').click()
  await page.getByRole('heading',{name:'Зарплата',exact:true}).waitFor()
  assert.equal(await page.locator('.payroll-panel:visible').count(),1)
  await checkWidth()
  await page.setViewportSize({width:390,height:844})
  await page.locator('[data-phase=forecast]').click()
  await page.locator('#payroll-forecast').waitFor()
  await page.locator('#payroll .extra summary').click()
  await page.locator('.slide input').first().fill('95')
  // Архангельск, план 10 млн, грейд 51 000 × (10 × 3% + 5 × 7%).
  assert.match(await page.locator('[data-sum]').innerText(),/33\s150/)
  const summary = await page.locator('[data-salary-summary]').innerText()
  const oldSelect = await employees.elementHandle()
  await page.locator('[data-payroll-refresh]').click()
  await page.waitForFunction(select => !select.isConnected, oldSelect)
  assert.equal(await employees.locator('option:checked').innerText(), names[1])
  assert.equal((await field('goal').inputValue()).replace(/\s/g,''),'100000')
  assert.equal(await page.locator('[data-salary-summary]').innerText(), summary)
  assert.equal(await page.locator('[data-phase=forecast]').getAttribute('aria-pressed'),'true')
  assert.equal(await page.locator('#payroll .slide input').first().inputValue(),'95')
  // Verify a real zero bonus and both kinds of projections, independent of the current date.
  await page.route('**/api/payroll',async route=>{
    const response=await route.fetch()
    const json=await response.json()
    const row=json.rows[1]
    row.payment={regular:33500,overtime:0,holiday:0,total:33500,actual:33500,forecast:38500}
    row.actual.bonus=0
    row.forecast.bonus=5000
    row.monthPay=43500
    row.future=20
    await route.fulfill({response,json})
  },{times:1})
  await page.locator('[data-payroll-refresh]').click()
  await page.locator('.pay-amount').waitFor()
  assert.match(await page.locator('.pay-amount').innerText(),/33\s500/)
  assert.match(await page.locator('.pay-earned dd').last().innerText(),/^0\s₽$/)
  assert.match(await page.locator('.pay-estimate').innerText(),/43\s500/)
  await page.locator('.pay-info summary').click()
  assert.match(await page.locator('.pay-info').innerText(),/38\s500/)
  await page.locator('[data-phase=hours]').click()
  for (const width of [320,390,430]) {
    await page.setViewportSize({width,height:844})
    // Each amount gets a separate line on narrow screens.
    const cells=page.locator('.pay-wages tr').filter({has:page.locator('[aria-current=true]')}).locator('td')
    assert.ok(await cells.count()>=5)
    assert.ok(await cells.evaluateAll(items=>items.every((item,i)=>!i || item.offsetTop>items[i-1].offsetTop)))
    await checkViewport(page,width)
  }
  await page.setViewportSize({width:390,height:844})
  await navigate('schedule')
  await checkLocation('schedule')
  const tools = page.locator('[data-schedule-tools]')
  await tools.waitFor()
  assert.equal(await tools.evaluate(el => el.open), true)
  await page.locator('[data-add] input').fill(names[0])
  await page.locator('[data-add] input').press('Enter')
  await page.locator('[data-add] input').fill('Александра-Екатерина Константинопольская')
  await page.locator('[data-add] input').press('Enter')
  const shifts = page.locator('.schedule-table tbody tr').first().locator('.shift-input')
  await page.setViewportSize({width:320,height:844})
  await checkWidth()
  for (const cell of [shifts.first(), shifts.last()]) {
    await cell.focus()
    assert.ok(await cell.evaluate(el => {
      const input = el.getBoundingClientRect()
      const row = el.closest('tr')
      return input.left >= row.querySelector('th').getBoundingClientRect().right - 1 &&
        input.right <= row.closest('.table-wrap').getBoundingClientRect().right + 1
    }), 'Focused shift is visible beside the sticky employee column')
  }
  await shifts.first().fill('25')
  await page.locator('[data-save]').click()
  assert.equal(await shifts.first().getAttribute('aria-invalid'), 'true')
  await shifts.first().fill('8')
  assert.equal(await shifts.first().getAttribute('aria-invalid'), null)
  const scheduleMonth = page.locator('#schedule [data-month]')
  const selectedMonth = await scheduleMonth.inputValue()
  await scheduleMonth.evaluate(field => { field.value = '' })
  await scheduleMonth.dispatchEvent('change')
  assert.equal(await scheduleMonth.inputValue(), selectedMonth)
  assert.equal(await scheduleMonth.getAttribute('aria-describedby'), 'schedule-month-note')
  assert.ok((await page.locator('#schedule-month-note').innerText()).includes(selectedMonth))
  assert.equal(await shifts.first().inputValue(), '8')
  assert.equal(await page.locator('#schedule [data-save]').isEnabled(), true)
  await checkWidth()
  await scheduleMonth.dispatchEvent('input')
  assert.equal(await scheduleMonth.getAttribute('aria-describedby'), null)
  assert.equal(await page.locator('#schedule-month-note').innerText(), '')
  await shifts.first().press('Enter')
  assert.equal(await page.locator('.shift-input:focus').getAttribute('data-row'), '1')
  await page.keyboard.press('Shift+Enter')
  assert.equal(await page.locator('.shift-input:focus').getAttribute('data-row'), '0')
  await page.locator('[data-remove="1"]').click()
  await page.setViewportSize({width:390,height:844})
  const unexpectedWrites = []
  function recordScheduleWrite(request) {
    if (request.method() === 'PUT' && request.url().endsWith('/api/schedule')) unexpectedWrites.push(request.url())
  }
  page.on('request', recordScheduleWrite)
  await page.locator('[data-reset]').click()
  await page.locator('#schedule .reset-dialog[open]').waitFor()
  await page.goBack()
  await checkLocation('payroll')
  assert.equal(await page.locator('dialog[open]').count(), 0)
  await page.goForward()
  await checkLocation('schedule')
  await shifts.first().waitFor()
  assert.equal(await shifts.first().inputValue(), '8')
  page.off('request', recordScheduleWrite)
  assert.deepEqual(unexpectedWrites, [])
  await page.locator('[data-save]').click()
  await page.getByText('График сохранён.', { exact: true }).waitFor()
  await page.reload()
  await page.waitForFunction(() => document.querySelector('.shift-input')?.value === '8')
  assert.equal(await tools.evaluate(el => el.open), false)
  assert.equal(await page.locator('[data-remove="0"]').isVisible(), false)
  const firstDay = await shifts.first().boundingBox()
  await tools.locator('summary').click()
  assert.equal(await page.locator('[data-remove="0"]').isVisible(), true)
  assert.ok(Math.abs((await shifts.first().boundingBox()).x-firstDay.x)<1, 'Opening tools moved the day columns')
  await page.locator('[data-reset]').click()
  await page.locator('#schedule .reset-dialog[open]').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('#schedule .reset-dialog').waitFor({state:'hidden'})
  assert.equal(await shifts.first().inputValue(), '8')
  await verifyScheduleConflict(page)
  if (await tools.evaluate(el => el.open)) await tools.locator('summary').click()
  if (!await page.locator('[data-page=schedule]').isVisible()) await menu.click()
  await verifyScheduleImage(page)
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await context.setOffline(true)
  await page.reload()
  await page.locator('#schedule h1').waitFor({ timeout: 5000 })
  const offline = await page.evaluate(async () => {
    const manifest = await fetch(document.querySelector('link[rel=manifest]').href)
    const { icons } = await manifest.json()
    const available = await Promise.all(icons.map(async icon => {
      const response = await fetch(new URL(icon.src, manifest.url))
      return response.ok && response.headers.get('content-type') === 'image/png' && (await response.blob()).size > 0
    }))
    const entries = await Promise.all((await caches.keys()).map(async key => (await caches.open(key)).keys()))
    const cachedApi = entries.flat().some(request => new URL(request.url).pathname.startsWith('/api/'))
    return { available, cachedApi }
  })
  assert.deepEqual(offline, { available: [true, true], cachedApi: false })
  await menu.click()
  assert.equal(await page.locator('[data-page=schedule]').isVisible(), true)
  assert.equal(await page.locator('[data-logout]').isVisible(), true)
  await context.setOffline(false)
  await navigate('report')
  const history=page.locator('#report .extra')
  await history.locator('summary').click()
  const lists=history.locator('select')
  await lists.first().waitFor()
  const saveDetail=async total=>{
    const row=[...sum]
    row[6]=total
    await page.locator('textarea[name=report]').fill([detail,sale,row].map(c=>c.join('\t')).join('\n'))
    const saved=page.waitForResponse(r=>r.url().endsWith('/api/report') && r.request().method()==='PUT')
    if(total==='1000') page.once('dialog',d=>d.accept())
    await page.locator('[data-report] button[type=submit]').click()
    assert.equal((await saved).status(),200)
  }
  await saveDetail('1000')
  await history.getByText(/версия 2 · с чеками · сверено/).first().waitFor({state:'attached'})
  await saveDetail('1010')
  await history.getByText(/версия 3 · с чеками · проверить/).first().waitFor({state:'attached'})
  for(const list of await lists.all()){
    const labels=await list.locator('option').allTextContents()
    assert.match(labels[0],/с чеками · проверить/)
    assert.match(labels[1],/с чеками · сверено/)
    assert.match(labels[2],/без чеков/)
  }
  await lists.first().selectOption('1')
  await history.locator('.sa-quality').waitFor()
  await checkWidth()
  // An old request can fail after a newer history selection has already loaded.
  const historyMonth = history.locator('input[type=month]')
  const originalMonth = await historyMonth.inputValue()
  const delayedHistory = base + '/api/history?month=2001-01'
  const resumeHistory = Promise.withResolvers()
  await page.route(delayedHistory, async route => {
    await resumeHistory.promise
    await route.fulfill({ status: 503, json: { error: 'Ошибка предыдущего месяца' } })
  }, { times: 1 })
  const firstRead = page.waitForRequest(delayedHistory)
  try {
    await historyMonth.fill('2001-01')
    await firstRead
    await historyMonth.fill(originalMonth)
    await lists.first().waitFor({ timeout: 5000 })
  } finally {
    resumeHistory.resolve()
  }
  const lateResponse = await (await firstRead).response()
  await lateResponse.finished()
  await page.waitForLoadState('networkidle')
  assert.equal(await lists.first().isVisible(), true)
  const invalidReads = []
  const watchHistory = req => {
    if (req.url().includes('/api/history?')) invalidReads.push(req.url())
  }
  page.on('request', watchHistory)
  await historyMonth.fill('')
  await history.getByRole('button', { name: 'Обновить историю' }).click()
  await history.getByRole('status').filter({ hasText: /ГГГГ-ММ/ }).waitFor({ timeout: 5000 })
  assert.equal(await historyMonth.getAttribute('aria-invalid'), 'true')
  assert.equal(await historyMonth.getAttribute('aria-describedby'), 'history-list')
  assert.match(await history.locator('#history-list').innerText(), /ГГГГ-ММ/)
  page.off('request', watchHistory)
  assert.deepEqual(invalidReads, [])
  await historyMonth.fill(originalMonth)
  await lists.first().waitFor({ timeout: 5000 })
  assert.equal(await historyMonth.getAttribute('aria-invalid'), null)
  assert.equal(await historyMonth.getAttribute('aria-describedby'), null)
  await verifyAnalytics(page, base, navigate)
  await menu.click()
  await page.getByRole('button', { name: 'Выйти', exact: true }).click()
  await page.locator('#login').waitFor()
  await page.reload()
  assert.equal(await page.locator('#login').isVisible(), true)
  assert.deepEqual(errors, [])
  console.log('Вход, отчёт, аналитика, выбор тёзки, график, офлайн и выход прошли проверку.')
} finally {
  await browser?.close()
  output.close()
  server.kill()
  await stopped
  await rm(data, { recursive: true, force: true })
}
