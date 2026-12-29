/* global document */
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createServer } from 'vite'
import { seedForecast } from './forecast-fixture.mjs'
import { checkBox, checkDisclosure, checkDrag } from './interaction-checks.mjs'

const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe'
const executablePath=process.env.FILEUPRA_TEST_CHROMIUM || (existsSync(chrome)?chrome:undefined)
const browser=await chromium.launch({executablePath})
const pictures=process.env.FILEUPRA_FORECAST_SCREENSHOTS==='1'
if(pictures)await mkdir('.data/qa',{recursive:true})
const shot=async(page,name,fullPage=false)=>{
  if(pictures)await page.screenshot({path:'.data/qa/'+name+'.png',fullPage})
}
const amount=text=>Number(text.replace(/\D/g,''))
const data=await mkdtemp(join(tmpdir(),'fileupra-forecast-'))
const password=randomUUID()
let server
try{
  Object.assign(process.env,{FILEUPRA_DATA_DIR:data, FILEUPRA_BACKUP_DIR:join(data,'backup'),
    FILEUPRA_PASSWORD:password, VITE_API_URL:''})
  seedForecast(process.env)
  server=await createServer({
    server:{host:'127.0.0.1',port:0,open:false},
    plugins:[{name:'forecast-test-date',enforce:'pre',configureServer(vite){
      vite.middlewares.use((request,response,next)=>{
        if(request.url==='/api/goals')request.url+='?date=2026-12-20'
        next()
      })
    }}],
  })
  await server.listen()
  const base='http://127.0.0.1:'+server.httpServer.address().port
  async function login(p,hash){
    await p.goto(base+'/#'+hash)
    await p.locator('#login input').fill(password)
    await p.locator('#login button.button-primary').click()
    await p.locator('#login').waitFor({state:'hidden'})
  }
  const page=await browser.newPage({viewport:{width:1440,height:1030},acceptDownloads:true})
  const errors=[]
  const reads=[]
  const writes=[]
  const modules=[]
  page.setDefaultTimeout(7500)
  page.on('pageerror',err=>errors.push(err.message))
  page.on('request',req=>{
    const url=new URL(req.url())
    if(url.pathname.includes('forecast-view') || url.pathname.includes('react-dom_client')) modules.push(url.pathname)
    if(url.pathname.startsWith('/api/') && req.method()==='GET') reads.push(url.pathname)
    if(url.pathname.startsWith('/api/') && !['GET','HEAD'].includes(req.method())) writes.push(url.pathname)
  })
  await page.route(/^https?:\/\//,route=>new URL(route.request().url()).origin===base?
    route.continue():route.abort('blockedbyclient'))
  const home=page.locator('#goals')
  const dialog=page.locator('[data-forecast-dialog]')
  const view=dialog.locator('#forecast')
  const row=key=>home.locator('[data-forecast="'+key+'"]')
  const close=async()=>{
    await page.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden'})
  }
  async function open(key){
    await row(key).click()
    await dialog.waitFor()
    await view.locator('[data-projected]').waitFor()
  }
  const plot=view.locator('.fc-plot')
  const pace=view.locator('#forecast-pace')
  const totals=view.locator('[data-projected]')
  const checkAmount=async expected=>{
    await totals.waitFor()
    assert.equal(amount(await totals.innerText()),expected)
  }
  async function navigate(id){
    const link=page.locator('[data-page='+id+']')
    if(!await link.isVisible())await page.getByRole('button',{name:'Меню',exact:true}).click()
    await link.click()
    await page.locator('#'+id).waitFor()
  }
  async function checkTable(plan,sales){
    if(!await view.locator('.fc-days table').isVisible()) await view.locator('.fc-days summary').click()
    await view.locator('.fc-days tbody').waitFor()
    const rows=await view.locator('tbody tr').evaluateAll(rows=>rows.map(r=>
      Array.from(r.querySelectorAll('td'),td=>td.textContent)))
    assert.equal(rows.length,12)
    assert.equal(rows.reduce((acc,row)=>acc+amount(row[0]),0),plan)
    assert.equal(rows.reduce((acc,row)=>acc+amount(row[2]),0),sales)
    const footer=await view.locator('tfoot td').allTextContents()
    assert.equal(amount(footer[0]),plan)
    assert.equal(amount(footer[2]),sales)
  }
  async function fits(width,container){
    const layout=await container.evaluate(section=>{
      const clip=[...section.querySelectorAll('button,tr,td,th,div,section,span,h1,h2,select,dd,table,summary')]
        .filter(el=>el.clientWidth>0 && el.checkVisibility() && el.scrollWidth-el.clientWidth>2
          && !el.closest('[hidden],.fc-canvas,.fc-plot,.visually-hidden,dialog:not([open])')
          && !(el.closest('.roster thead')?.clientWidth<=1)
          && !el.matches('details:not([open]) > :not(summary),details:not([open]) > :not(summary) *, .sales-trigger'))
        .map(el=>[el.tagName,el.className,el.scrollWidth-el.clientWidth,el.innerText.slice(0,30)])
      const tableRight=Math.max(0,...Array.from(section.querySelectorAll('table'),t=>t.getBoundingClientRect().right))
      return {pageWidth:document.documentElement.scrollWidth,clip,tableRight}
    })
    assert.deepEqual(layout.clip,[],width+'px has clipped controls or cells: '+JSON.stringify(layout.clip))
    assert.ok(layout.pageWidth<=width && layout.tableRight<=width,JSON.stringify(layout))
  }
  const goalsUrl=base+'/api/goals'
  const firstReport=page.waitForResponse(goalsUrl)
  await login(page,'goals')
  const response=await firstReport
  const report=await response.json()
  assert.equal(report.trend.length,19)
  assert.deepEqual(report.trend.at(-1),{date:'2026-12-19',fact:6502000,accessories:416430,services:377116})
  await row('turnover').waitFor()
  await page.evaluate(()=>document.fonts.ready)
  assert.deepEqual(modules,[],'React should stay outside the initial page')
  assert.deepEqual(reads,['/api/goals'])
  assert.equal(await page.locator('[data-page=forecast]').count(),0)
  assert.equal(await home.locator('.sales-plan tbody tr').count(),3)
  assert.equal(await home.locator('.overview-head button:visible').count(),1)
  assert.equal(await home.locator('[data-fold=changes], [data-pulse]').count(),0)
  const summary=home.locator('[data-day]')
  const before=await summary.innerText()
  assert.match(before,/93,4%/)
  assert.match(before,/−63\s750/)
  await open('turnover')
  assert.equal(await view.locator('.fc-days table').count(),0)
  await checkAmount(13993758)
  assert.ok(modules.length>0)
  assert.deepEqual(reads,['/api/goals'],'Opening the simulator made an extra request')
  const imports=modules.length
  const ticks=await view.locator('.fc-tick').allTextContents()
  await pace.fill('40')
  await checkAmount(16990461)
  await pace.fill('-40')
  await checkAmount(10997055)
  assert.deepEqual(await view.locator('.fc-tick').allTextContents(),ticks)
  await view.locator('.fc-ends button').click()
  await checkTable(5498000,7491758)
  await view.locator('.fc-days summary').click()
  await close()
  assert.equal(await row('turnover').evaluate(el=>document.activeElement===el),true)
  await open('accessories')
  await checkAmount(896250)
  await pace.fill('13')
  assert.ok(amount(await totals.innerText())<960000)
  const target=view.locator('.fc-offer button')
  assert.equal(amount(await target.innerText()),14)
  const sliderBefore=await pace.boundingBox()
  await target.click()
  await checkAmount(963425)
  const sliderShift = Math.abs((await pace.boundingBox()).y - sliderBefore.y)
  console.log(`Forecast slider vertical shift on ${process.platform} from +13% to +14% = ${sliderShift} CSS px`)
  assert.ok(sliderShift < 1, 'The pace control must stay under the pointer')
  assert.equal(await pace.evaluate(el=>document.activeElement===el),true)
  assert.match(await view.locator('.fc-offer').innerText(),/\+67\s175/)
  assert.equal(await pace.inputValue(),'14')
  assert.equal(await summary.innerText(),before,'A scenario must not change actual sales or the official forecast')
  await checkDisclosure(view.locator('.fc-how summary'))
  await checkDrag(pace)
  await pace.fill('14')
  await checkAmount(963425)
  await checkTable(543570,546995)
  const [download]=await Promise.all([page.waitForEvent('download'),view.locator('.fc-export').click()])
  const contents=await readFile(await download.path(),'utf8')
  const csv=contents.split('\r\n')
  assert.equal(csv.length,14)
  assert.match(csv[0],/^\uFEFFДата;Аксессуары/)
  assert.equal(csv.at(-1),'Итого;543570;546995;3425;14')
  assert.ok(csv.slice(1).every(row=>row.endsWith(';14')))
  await view.locator('.fc-days summary').click()
  await view.locator('.fc-how summary').click()
  assert.match(await view.locator('.fc-how').innerText(),/546\s995/)
  await view.locator('.fc-how summary').click()
  await close()
  await open('services')
  assert.equal(await pace.inputValue(),'0')
  await checkAmount(811638)
  await close()
  await open('accessories')
  await checkAmount(963425)
  assert.equal(modules.length,imports,'The React root is shared across categories')
  await plot.focus()
  await plot.press('End')
  assert.match(await plot.getAttribute('aria-valuetext'),/31 декабря.*963\s425/)
  await view.locator('select').selectOption('days')
  assert.equal(await view.locator('rect.fc-actual-bar').count(),19)
  assert.equal(await view.locator('rect.fc-estimate-bar').count(),12)
  await page.setViewportSize({width:320,height:800})
  await plot.focus()
  for(const key of ['Home','ArrowRight','PageUp','End']){
    await plot.press(key)
    const tip=await view.locator('.fc-tooltip').boundingBox()
    const frame=await view.locator('.fc-graph').boundingBox()
    assert.ok(tip.x>=frame.x && tip.x+tip.width<=frame.x+1+frame.width,JSON.stringify({tip,frame}))
  }
  await plot.press('Escape')
  assert.equal(await view.locator('.fc-tooltip').count(),0)
  assert.equal(await dialog.isVisible(),true)
  await view.locator('select').selectOption('total')
  await close()
  const widths=[1440,1280,1120,1024,951,900,851,850,802,780,768,761,760,740,650,560,520,480,425,390,380,375,360,320]
  for(const width of widths){
    await page.setViewportSize({width,height:width>950?1040:902})
    await fits(width,home)
    if([1440,780,390,320].includes(width))await shot(page,'integrated-'+width)
  }
  await open('accessories')
  await checkAmount(963425)
  for(const width of widths){
    await page.setViewportSize({width,height:width>950?1040:902})
    await fits(width,dialog)
    if([1440,780,390,320].includes(width))await shot(page,'dialog-'+width)
  }
  await checkTable(543570,546995)
  await fits(320,dialog)
  await view.locator('.fc-days tfoot').evaluate(el=>el.scrollIntoView({block:'end'}))
  assert.ok(await view.evaluate(el=>el.scrollTop>0))
  await close()
  await open('accessories')
  assert.equal(await view.evaluate(el=>el.scrollTop),0)
  await view.locator('.fc-days summary').click()
  await page.setViewportSize({width:780,height:880})
  await page.evaluate(()=>document.documentElement.classList.add('night'))
  await shot(page,'integrated-night')
  await page.evaluate(()=>document.documentElement.classList.remove('night'))
  // A transient failure must be visible inside the modal, even while the user is editing.
  const alert=dialog.locator('[data-forecast-status]')
  await pace.scrollIntoViewIfNeeded()
  const beforeNotice=await pace.boundingBox()
  await page.route(goalsUrl,r=>r.fulfill({status:503,json:{error:'Временный сбой'}}),{times:1})
  await alert.waitFor({timeout:10000})
  await checkBox(pace,beforeNotice)
  assert.match(await alert.innerText(),/последним загруженным данным/)
  assert.equal(await pace.inputValue(),'14')
  await checkAmount(963425)
  await shot(page,'outage')
  // Simulate the next automatic refresh of the same day's report. No database writes.
  const next=structuredClone(report)
  next.totals.accessories.fact+=1000
  next.updatedAt='2026-12-19T21:16:00+03:00'
  await page.route(goalsUrl,r=>r.fulfill({json:next}),{times:1})
  await page.waitForResponse(goalsUrl,{timeout:10000})
  await alert.waitFor({state:'hidden'})
  await checkBox(pace,beforeNotice)
  const baseAfter=Math.round(next.totals.accessories.fact/next.summary.share)
  const expected=417430+Math.round((baseAfter-417430)*1.14)
  await view.getByText(/417\s430/).first().waitFor()
  assert.equal(await pace.inputValue(),'14')
  await checkAmount(expected)
  await close()
  await page.locator('[data-forecast=accessories]:focus').waitFor({timeout:1500})
  await navigate('payroll')
  await page.locator('#payroll h1').waitFor()
  await navigate('goals')
  await row('accessories').waitFor()
  await open('accessories')
  await view.getByText(/416\s430/).first().waitFor()
  await checkAmount(963425)
  await view.locator('.fc-ends button').click()
  await checkAmount(896250)
  await dialog.getByRole('button',{name:'Закрыть прогноз'}).click()
  await home.locator('[data-on-shift]').check()
  assert.equal(await home.locator('[data-team] tbody tr').count(),3)
  await home.locator('[data-on-shift]').uncheck()
  assert.equal(await home.locator('[data-team] tbody tr').count(),4)
  await home.locator('[data-calculation] summary').click()
  assert.match(await home.locator('[data-formula]').innerText(),/12,2895/)
  assert.match(await home.locator('[data-formula]').innerText(),/−598/)
  await home.locator('[data-calculation] summary').click()
  await checkDisclosure(home.locator('[data-fold="pace"] summary'))
  await home.locator('[data-fold="pace"] summary').click()
  assert.match(await home.locator('[data-fold="pace"]').innerText(),/Качество продаж/)
  await home.locator('[data-fold="pace"] summary').click()
  await open('accessories')
  await pace.fill('20')
  await close()
  await navigate('payroll')
  await page.route(goalsUrl,r=>r.fulfill({json:{...report,storeName:'Другой магазин'}}),{times:1})
  await navigate('goals')
  await home.getByText('Другой магазин').waitFor()
  await open('accessories')
  assert.equal(await pace.inputValue(),'0','Do not transfer alternate scenarios between stores')
  await pace.fill('20')
  await close()
  await navigate('payroll')
  const earlier={...report,storeName:'Другой магазин',reportDate:'2026-12-18'}
  await page.route(goalsUrl,r=>r.fulfill({json:earlier}),{times:1})
  const reloaded=page.waitForResponse(goalsUrl)
  await navigate('goals')
  await reloaded
  await open('accessories')
  assert.equal(await pace.inputValue(),'0','Do not transfer alternate scenarios to a different date')
  await close()
  assert.deepEqual(writes,['/api/login'])
  assert.ok(reads.every(path=>path!=='/api/history'))
  assert.equal(modules.length,imports)

  const phone=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true})
  phone.setDefaultTimeout(7500)
  phone.on('pageerror',err=>errors.push(err.message))
  await phone.route(/^https?:\/\//,route=>new URL(route.request().url()).origin===base?
    route.continue():route.abort('blockedbyclient'))
  // Hold each response until its loading state can be measured, even on a fast machine.
  const workspace = Promise.withResolvers()
  const firstGoals = Promise.withResolvers()
  await phone.route('**/src/workspace.js*', async route => {
    await workspace.promise
    await route.continue()
  }, { times: 1 })
  await phone.route(goalsUrl, async route => {
    await firstGoals.promise
    await route.continue()
  }, { times: 1 })
  let titleY
  try {
    await login(phone,'forecast')
    await phone.locator('[data-opening]').waitFor()
    assert.equal(await phone.evaluate(() => document.body.getBoundingClientRect().top), 0)
    workspace.resolve()
    await phone.locator('#goals[aria-busy] h1').waitFor()
    titleY = (await phone.locator('#goals-title').boundingBox()).y
  } finally {
    workspace.resolve()
    firstGoals.resolve()
  }
  const mobile=phone.locator('#forecast')
  await mobile.locator('[data-projected]').waitFor()
  assert.equal(phone.url(),base+'/#goals')
  assert.equal(amount(await mobile.locator('[data-projected]').innerText()),13993758)
  await phone.locator('.sales-close').tap()
  assert.ok(Math.abs((await phone.locator('#goals-title').boundingBox()).y - titleY) < 1,
    'Loading the briefing button must not shift the overview title')
  await phone.locator('.sales-plan tbody tr').nth(1).tap({position:{x:165,y:27}})
  await mobile.locator('.fc-offer button').tap()
  assert.equal(amount(await mobile.locator('[data-projected]').innerText()),963425)
  const chart=mobile.locator('.fc-plot')
  await chart.tap({position:{x:1,y:65}})
  assert.equal(await chart.getAttribute('aria-valuenow'),'1')
  const w=(await chart.boundingBox()).width
  await chart.tap({position:{x:w-1,y:60}})
  assert.equal(await chart.getAttribute('aria-valuenow'),'31')
  await mobile.locator('.fc-ends button').tap()
  assert.equal(amount(await mobile.locator('[data-projected]').innerText()),896250)
  await phone.locator('.sales-close').tap()
  assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth),390)
  await phone.close()
  assert.deepEqual(errors,[])
  console.log('Overview and React OK. '+widths.length+' widths, one read per snapshot, no archive fetch, no report writes.')
  console.log('Checked deferred loading, keyboard, touch, previous link, CSV, focus, transient outage, live refresh and store/day reset.')
}finally{
  await browser.close()
  await server?.close()
  await rm(data,{recursive:true,force:true})
}
