/* global document, window */
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { examplePayroll } from './salary-fixture.mjs'
import { checkDisclosure, checkDrag, checkViewport } from './interaction-checks.mjs'

const dir=resolve('dist')
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.webmanifest':'application/manifest+json'}
const server=createServer(async(req,res)=>{
  const path=new URL(req.url,'http://127.0.0.1').pathname
  const file=join(dir,path==='/'?'index.html':path)
  if (file.startsWith(dir+sep) && req.method==='GET' && mime[extname(file)]) {
    try {
      const data=await readFile(file)
      res.writeHead(200,{'Content-Type':mime[extname(file)]})
      res.end(data)
      return
    } catch { /* Missing build asset. */ }
  }
  res.writeHead(404).end()
})
const password=randomUUID()
const token=randomUUID()
const fixture=examplePayroll()
const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe'
const executablePath=process.env.FILEUPRA_TEST_CHROMIUM || (existsSync(chrome)?chrome:undefined)
const pictures=process.env.FILEUPRA_SALARY_SCREENSHOTS==='1'
if (pictures) await mkdir('.data/salary',{recursive:true})
const browser=await chromium.launch({executablePath})
server.listen(0,'127.0.0.1')
await once(server,'listening')
try {
  const base='http://127.0.0.1:'+server.address().port
  const page=await browser.newPage({viewport:{width:1440,height:1040},serviceWorkers:'block'})
  page.setDefaultTimeout(5000)
  const errors=[],writes=[],reads=[]
  page.on('pageerror',err=>errors.push(err.message))
  page.on('console',msg=>{if(msg.type()==='error')console.error(msg.text().slice(0,200))})
  await page.route('**/*',async route=>{
    const req=route.request()
    const {origin,pathname}=new URL(req.url())
    if (origin!==base) return route.abort()
    if (!pathname.startsWith('/api/')) return route.continue()
    if (pathname==='/api/login' && req.postDataJSON().password===password) return route.fulfill({json:{token}})
    if (req.headers().authorization!=='Bearer '+token) return route.fulfill({status:401,json:{error:'Войдите'}})
    if (req.method()!=='GET') writes.push(pathname)
    reads.push(pathname)
    if (pathname==='/api/payroll') return route.fulfill({json:fixture})
    return route.fulfill({status:404,json:{error:'Не найдено'}})
  })
  const box=page.locator('.eg-box')
  const pick=page.locator('[data-payroll-person]')
  const slider=key=>box.locator('[data-slider='+key+']')
  const amount=key=>box.locator('[data-amount='+key+']')
  const current=box.locator('[data-current-pay]')
  const pay=box.locator('[data-scenario-pay]')
  const numeric=async node=>Number((await node.innerText()).replace(/[^\d,]/g,'').replace(',','.'))
  const shot=async(name,fullPage=false)=>{
    if (pictures) await page.screenshot({path:'.data/salary/'+name+'.png',fullPage})
  }
  const a11y=async label=>{
    if (!process.env.FILEUPRA_AXE_PATH) return
    if (!await page.evaluate(()=>Boolean(window.axe))) {
      const url = base + '/test-axe.js'
      await page.route(url, route => route.fulfill({
        path: process.env.FILEUPRA_AXE_PATH, contentType: 'text/javascript',
      }), { times: 1 })
      await page.addScriptTag({ url })
    }
    const violations=await page.evaluate(async()=>{
      const tags=['wcag2a','wcag2aa','wcag21a','wcag21aa','best-practice']
      const results=await window.axe.run(document,{runOnly:{type:'tag',values:tags}})
      return results.violations.map(v=>[v.id,v.nodes.length,v.nodes.slice(0,3).map(n=>n.target)])
    })
    assert.deepEqual(violations,[],label+' '+JSON.stringify(violations))
  }
  async function setCompactNight(enabled) {
    const transitions = await pick.evaluate((select, on) => {
      const classes = document.documentElement.classList
      classes.toggle('night', on)
      classes.toggle('compact', on)
      // Check the switch itself. Waiting for the transition would hide low-contrast frames.
      return select.getAnimations().map(animation => animation.transitionProperty)
        .filter(property => property === 'color' || property === 'background-color')
    }, enabled)
    assert.deepEqual(transitions, [], 'Text and background must switch themes together')
  }
  async function checkLayout(width){
    await page.setViewportSize({width,height:width>=1000?1040:844})
    const layout=await box.evaluate(el=>{
      // The table intentionally uses the outer surface padding on both edges.
      const card=el.closest('.pay-tools').getBoundingClientRect()
      const overflow=Array.from(el.querySelectorAll('button,summary,th,td,output,span,div,strong,b,p,h3,label,input'))
        .filter(n=>n.clientWidth>1 && n.checkVisibility() && !n.closest('thead') &&
          ((!n.matches('.eg-body') && n.scrollWidth-n.clientWidth>2) ||
            n.getBoundingClientRect().right>card.right+1 || n.getBoundingClientRect().left<card.left-1))
        .map(n=>n.tagName+'.'+n.className+' '+(n.scrollWidth-n.clientWidth)+'px '+n.innerText?.slice(0,45))
      return overflow
    })
    await checkViewport(page,width)
    assert.deepEqual(layout,[],width+'px '+JSON.stringify(layout))
  }
  const select=async index=>{
    await pick.selectOption(String(index))
    await page.waitForFunction(()=>!!document.querySelector('.eg-body > :not(:empty)'))
    await page.evaluate(()=>new Promise(resolve=>window.requestAnimationFrame(()=>window.requestAnimationFrame(()=>resolve()))))
  }
  const top=()=>page.evaluate(()=>window.scrollTo(0,0))
  await page.goto(base+'/#payroll')
  await page.locator('#login input').fill(password)
  await page.locator('#login .button-primary').click()
  await current.waitFor()
  await shot('example')
  await shot('desktop',true)
  await a11y('desktop')
  assert.equal(await numeric(current),40000)
  assert.equal(await numeric(pay),157468)
  assert.equal(await page.locator('[data-payroll-bonus-gap]').count(),0)
  assert.match(await box.locator('[data-target-note]').innerText(),/90.000.*10.000.*за смену/)
  assert.equal(await slider('services').inputValue(),'90')
  await box.locator('[data-preset=complete]').click()
  assert.equal(await numeric(pay),170520)
  await box.locator('[data-reset-plan]').click()
  assert.equal(await numeric(pay),40000)
  await slider('services').fill('90')
  assert.equal(await numeric(pay),157468)
  await slider('services').press('ArrowRight')
  assert.equal(await numeric(pay),158773.2)
  await slider('services').press('ArrowLeft')
  assert.equal(await numeric(pay),157468)
  await box.locator('[data-mode=pace]').click()
  assert.equal(await numeric(pay),157468)
  assert.equal(await slider('services').count(),0)
  await slider('turnover').fill('25')
  assert.equal(await numeric(pay),169168)
  await box.locator('[data-mode=percent]').click()
  assert.equal(await slider('turnover').inputValue(),'110')
  await amount('goal').fill('170000')
  assert.equal(await numeric(pay),170520)
  await amount('goal').fill('157000')
  assert.equal(await numeric(pay),157468)
  assert.equal(await slider('turnover').inputValue(),'100')
  assert.equal(await slider('services').inputValue(),'90')
  await box.getByRole('button',{name:'Считать от факта'}).click()
  assert.ok(await numeric(pay)>=157000)
  await box.getByRole('button',{name:'Сохранить темп'}).click()
  await amount('goal').fill('170000')
  const shifts=box.locator('.eg-days tbody tr')
  assert.equal(await shifts.count(),0)
  await box.locator('.eg-calendar summary').click()
  // The native toggle event mounts the rows after the click has completed.
  await shifts.first().waitFor({state:'visible'})
  assert.equal(await shifts.count(),9)
  await box.locator('.eg-share summary').click()
  assert.match(await box.locator('.eg-copy textarea').inputValue(),/170.520/)
  await box.locator('.eg-share .button').click()
  await box.locator('.eg-copy [role=status]').getByText(/скопирован|вручную/).waitFor()
  await select(1)
  const summaryGap = await page.locator('[data-payroll-bonus-gap]').textContent()
  const plannerGap = await box.locator('[data-bonus-gap]').textContent()
  assert.match(summaryGap,/Разница 1С с расчётом/)
  assert.ok(plannerGap.endsWith(summaryGap.slice(summaryGap.indexOf('Разница 1С'))))
  await top()
  await shot('seller')
  assert.equal(await amount('goal').inputValue(),'')
  assert.equal(await slider('services').inputValue(),'90')
  const start=await numeric(current)
  const offered=await numeric(pay)
  assert.ok(offered>start)
  await box.locator('[data-mode=pace]').click()
  await slider('services').fill('10')
  await shot('pace')
  assert.ok(await numeric(pay)>start)
  assert.ok(await numeric(pay)<offered)
  await box.locator('[data-all-pace="10"]').click()
  for (const k of ['turnover','accessories','services']) assert.equal(await slider(k).inputValue(),'10')
  await box.locator('[data-all-pace="0"]').click()
  assert.equal(await numeric(pay),start)
  await box.locator('[data-mode=percent]').click()
  await box.locator('[data-metric=services] button').click()
  const field=box.locator('[data-percent=services]')
  await field.fill('12')
  await field.press('Enter')
  assert.match(await box.locator('.eg-exact [role=alert]').innerText(),/минимум/)
  await field.fill('92,5')
  await field.press('Enter')
  assert.match(await box.locator('[data-metric=services] output').innerText(),/^92,5%/)
  await box.locator('[data-level="90"]').click()
  assert.equal(await numeric(pay),offered)
  await shot('metric',true)
  await box.locator('[data-metric=services] button').click()
  const widths=[1440,1366,1200,1141,1100,1024,961,950,900,881,880,820,768,740,701,700,660,601,600,520,430,412,390,375,360,340,320]
  for (const width of widths) {
    await top()
    if ([1440,1024,768,390,320].includes(width)) {
      await page.setViewportSize({width,height:width>=1000?1040:844})
      await shot('seller-'+width,true)
    }
    await checkLayout(width)
  }
  for(const name of ['calendar','manual','ladder','info','share'])await box.locator('.eg-'+name+' > summary').click()
  await box.locator('.eg-base summary').click()
  await box.locator('[data-metric=services] button').click()
  await checkLayout(1440)
  await box.locator('.eg-info').scrollIntoViewIfNeeded()
  await box.locator('.eg-dock[data-pinned] > div').waitFor()
  assert.ok((await box.locator('.eg-dock > div').boundingBox()).y<=1)
  await shot('details')
  for (const width of widths) await checkLayout(width)
  await box.locator('.eg-info summary').evaluate(el=>el.scrollIntoView({block:'start'}))
  await shot('details-320')
  await a11y('expanded mobile')
  await select(0)
  assert.equal((await amount('goal').inputValue()).replace(/\s/g,''),'170000')
  await select(2)
  await checkLayout(390)
  await top()
  await shot('high-390',true)
  assert.equal(await slider('turnover').inputValue(),'180')
  await box.locator('[data-preset=step]').click()
  assert.equal(await slider('turnover').inputValue(),'176')
  assert.ok(await numeric(pay)>await numeric(current))
  await select(3)
  await top()
  await setCompactNight(true)
  await checkLayout(1440)
  await shot('night')
  await checkLayout(390)
  await shot('night-390',true)
  await a11y('compact night')
  await select(4)
  assert.match(await box.innerText(),/Заполните график/)
  assert.equal(await box.locator('.eg-average').count(),0)
  await checkLayout(320)
  await select(5)
  assert.match(await box.innerText(),/только премия/)
  assert.equal(await box.locator('[data-mode=pace]').count(),0)
  await amount('base').fill('25 000,55')
  await amount('goal').fill('70000')
  assert.ok(await numeric(pay)>=70000)
  await checkLayout(320)
  await select(6)
  assert.equal(await pay.count(),0)
  await select(7)
  await top()
  await setCompactNight(false)
  await checkLayout(1440)
  await shot('manager',true)
  await a11y('manager')
  await box.locator('[data-preset=overview]').click()
  assert.match(await box.locator('[data-metric=services] output').innerText(),/^64,2/)
  for (const width of widths) await checkLayout(width)
  assert.deepEqual(reads,['/api/payroll'])
  await select(0)
  await page.setViewportSize({width:1024,height:1030})
  await checkDrag(slider('services'))
  await select(1)
  await page.setViewportSize({width:1440,height:1030})
  await checkDisclosure(box.locator('.eg-info > summary'))
  await checkDrag(slider('accessories'))
  const turnoverOptions=box.locator('[data-metric=turnover] button')
  await turnoverOptions.click()
  const percent=box.locator('[data-percent=turnover]')
  await percent.fill('230')
  await percent.press('Enter')
  assert.equal(await slider('turnover').inputValue(),'230')
  await checkDrag(slider('turnover'))
  await turnoverOptions.click()
  await page.setViewportSize({width:390,height:844})
  await box.locator('[data-mode=pace]').click()
  await checkDrag(slider('services'))
  await page.locator('.pay-tools > .extra summary').click()
  for (const range of await page.locator('.slide input').all()) await checkDrag(range)
  await select(0)
  const refresh=async()=>{
    const response=page.waitForResponse(r=>r.url().endsWith('/api/payroll'))
    await page.locator('[data-payroll-refresh]').click()
    await response
    await page.locator('[data-payroll-refresh]:enabled').waitFor()
    await current.waitFor()
  }
  await refresh()
  assert.equal((await amount('goal').inputValue()).replace(/\s/g,''),'170000')
  fixture.updatedAt='2026-12-19T17:01:14Z'
  await refresh()
  assert.equal(await amount('goal').inputValue(),'')
  assert.equal(await numeric(pay),157468)
  await amount('goal').fill('120000')
  fixture.scheduleRevision++
  Object.assign(fixture.rows[0].scenario,{count:0,calendar:[]})
  await refresh()
  assert.equal(await amount('goal').inputValue(),'')
  assert.equal(await numeric(pay),40000)
  assert.equal(await box.locator('.eg-average,.eg-calendar,.eg-share,[data-mode=pace]').count(),0)
  assert.match(await box.innerText(),/смен больше нет/)
  const notices=page.locator('[data-payroll-notices]')
  assert.equal(await notices.innerText(),'')
  fixture.managerCount=2
  fixture.reportLoadedBeforeClose=true
  Object.assign(fixture.rows[0].scenario,{closed:true})
  await refresh()
  assert.match(await notices.innerText(),/несколько управляющих/)
  assert.match(await notices.innerText(),/до 21:00 МСК/)
  assert.match(await box.innerText(),/Факт из отчёта 1С/)
  assert.equal(await numeric(current),40000)
  await checkLayout(320)
  fixture.managerCount=0
  fixture.reportLoadedBeforeClose=false
  await refresh()
  assert.match(await notices.innerText(),/нет строки управляющего/)
  assert.match(await notices.innerText(),/Проверьте, что загружена финальная выгрузка/)
  assert.doesNotMatch(await notices.innerText(),/до 21:00 МСК/)
  assert.deepEqual(reads,Array(6).fill('/api/payroll'))
  assert.deepEqual(writes,[])
  assert.deepEqual(errors,[])
  console.log('Расчёт зарплаты, 8 профилей, 27 размеров, ползунки, смены, тёмная тема. Запросов на запись нет.')
} finally {
  await browser.close()
  server.close()
}
