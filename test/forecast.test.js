import { expect, test, vi } from 'vitest'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createApi } from '../server/api.js'
import { progressSummary, tradingFraction } from '../src/model.js'
import { overview } from '../src/overview.js'
import { series } from '../src/forecast-model.js'

const date = '2026-12-12'
const snapshot = (time, revision = 1, day = date) => ({
  date:day, revision, updatedAt:day+'T'+time+':00Z', employees:[],
  totals:{turnover:{plan:100000,fact:25000}}, storeForecast:{turnover:80},
})

test('Утром факт по вчера, в течение смены учитывается только прошедшая часть веса',()=>{
  const before = 0.2119685139106823
  const weight = 0.041060813506289595
  for(const [time,rev,fraction] of [
    ['05:30',1,0],['07:00',2,0],['07:25',1,0],['07:30',2,1/22],
    ['08:00',1,1/11],['12:30',1,0.5],['18:00',2,1],['19:00',1,1],
  ]) {
    const report = snapshot(time,rev)
    const s = progressSummary(report,'2026-12-15')
    const share = before + weight*fraction
    expect(s.share).toBeCloseTo(share,12)
    expect(s.weighted).toBeCloseTo(25/share,10)
    expect(s.forecast).toBe(80)
    expect(s.projected).toBeCloseTo(25000/share,6)
    const page = {summary:s,reportDate:date,updatedAt:report.updatedAt,trend:[]}
    expect(series(page)[11].plan).toBeCloseTo(share*100000,6)
    expect(series(page)[12].plan).toBeCloseTo((before+weight+0.029947540938224475)*100000,6)
    if(!fraction) expect(overview(page)).toContain('По 11 дек. включительно')
    if(fraction===0.5) expect(overview(page)).toContain('15:30 МСК')
  }
})

test('Переход месяца, отчёт задним числом и нулевой факт',()=>{
  const first = snapshot('06:55',1,'2026-12-01')
  expect(progressSummary(first,date).projectedRate).toBeNull()
  expect(tradingFraction({...first,updatedAt:'2026-11-30T22:00:00Z'})).toBe(0)
  expect(tradingFraction({...first,updatedAt:'2026-12-01T22:00:00Z'})).toBe(1)
  const feb = progressSummary(snapshot('12:30',2,'2027-02-14'),'2027-02-14')
  expect(feb.share).toBeCloseTo(13.5/28)
  expect(feb.weighted).toBeNull()
  const report = snapshot('07:25')
  report.totals.turnover.fact=0
  expect(progressSummary(report,date).weighted).toBe(0)
  report.totals.turnover.fact=null
  expect(progressSummary(report,date).weighted).toBeNull()
})

test('Повторная вставка меняет факт, прогноз и остатки, сохраняя цели магазина и продавца после перезапуска', async t=>{
  const dir=await mkdtemp(join(tmpdir(),'forecast-'))
  const password=randomUUID()
  let api, server, base, headers
  const request=async (path, body)=>{
    const res=await fetch(base+path,{headers,method:body?(path==='login'?'POST':'PUT'):'GET',body:JSON.stringify(body)})
    expect(res.status).toBe(200)
    return res.json()
  }
  async function start(){
    api=createApi({FILEUPRA_DATA_DIR:dir,FILEUPRA_PASSWORD:password})
    server=createServer((req,res)=>api.handle(req,res,()=>res.writeHead(404).end()))
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    base=`http://127.0.0.1:${server.address().port}/api/`
    headers={'Content-Type':'application/json'}
    headers.Authorization='Bearer '+(await request('login',{password})).token
  }
  async function stop(){
    if(server?.listening) await new Promise(resolve=>server.close(resolve))
    api?.close()
  }
  t.onTestFinished(async()=>{
    vi.useRealTimers()
    await stop()
    await rm(dir,{recursive:true,force:true})
  })
  await writeFile(join(dir,'december-plan.json'), JSON.stringify({month:'2026-12',plan:100000,
    rates:{accessories:.1,serviceWork:.04,insurance:.01},days:[]}))
  vi.useFakeTimers({toFake:['Date']})
  vi.setSystemTime(new Date(date+'T07:25:00Z'))
  await start()
  await request('schedule',{month:'2026-12',revision:0,rows:[{name:'Продавец А',days:Array(31).fill(8)}]})
  const save = async(revision,fact)=>{
    const row=Array(48).fill('')
    row[0]='Архангельск'
    row[1]='Продавец А'
    row[2]='Продавец'
    row[5]='100000'
    row[6]=String(fact)
    row[13]='8000'
    row[14]=String(fact/10)
    row[17]='5000'
    row[18]=String(fact/20)
    const text=[row,['Итого','','',...row.slice(3)]].map(r=>r.join('\t')).join('\n')
    await request('report',{date,revision,text})
    return request('goals')
  }
  const morning=await save(0,20000)
  expect(morning.pulse.state).toBe('opening')
  expect(morning.daily.usedDays).toBe(11)
  expect(morning.daily.values.turnover).toBeCloseTo(80000*0.041060813506289595/(1-0.2119685139106823))
  expect(morning.daily.team[0].target).toBeCloseTo(morning.daily.values.turnover)
  vi.setSystemTime(new Date(date+'T07:30:00Z'))
  const sale=await save(1,20500)
  expect(sale.pulse.store.actual.turnover).toBe(500)
  expect(sale.summary.fraction).toBeCloseTo(1/22)
  vi.setSystemTime(new Date(date+'T12:30:00Z'))
  const noon=await save(2,23000)
  expect(noon.pulse.store.actual.turnover).toBe(3000)
  expect(noon.pulse.team[0].actual.turnover).toBe(3000)
  expect(noon.pulse.team[0].hours.turnover).toBeCloseTo(morning.daily.values.turnover)
  expect(noon.pulse.fraction).toBe(.5)
  expect((await request('growth')).pulse).toEqual(noon.pulse)
  expect(noon.summary.fraction).toBe(0.5)
  const game=await request('game')
  expect(game.members).toHaveLength(1)
  expect(game.members[0].tasks[0].value).toBe(3000)
  expect(game.members[0].tasks[0].goal).toBeCloseTo(morning.daily.values.turnover)
  expect(game.members[0].tasks[1].value).toBeNull()
  expect(game.members[0].tasks[1].done).toBe(false)
  expect(game.members[0]).not.toHaveProperty('receipts')
  expect(morning.previous).toBeNull()
  expect(sale.previous.totals.turnover.fact).toBe(20000)
  expect(noon.previous.totals.turnover.fact).toBe(20500)
  expect(noon.previous.projectedRate).toBeCloseTo(sale.summary.projectedRate)
  expect(noon.previous).not.toHaveProperty('employees')
  expect(noon.quality.state).toBe('missing')
  expect(noon.balances.store.turnover).toBe(77000)
  expect(noon.balances.employees[0].values.turnover).toBe(77000)
  expect(noon.summary.fact).toBe(23000)
  // Revisions of the same day's report must not create additional chart points.
  expect(noon.trend).toEqual([{date,fact:23000,accessories:2300,services:1150}])
  expect(noon.summary.weighted).toBeCloseTo(23/noon.summary.share)
  await stop()
  vi.setSystemTime(new Date(date+'T16:00:00Z'))
  await start()
  const refreshed=await request('goals')
  expect(refreshed.pulse).toEqual(noon.pulse)
  expect(refreshed.summary).toEqual(noon.summary)
  for(const later of [sale,noon,refreshed]){
    expect(later.daily).toEqual(morning.daily)
    expect(later.store).toEqual(morning.store)
    expect(later.employees).toEqual(morning.employees)
  }
  vi.setSystemTime(new Date('2026-12-13T06:00:00Z'))
  expect((await request('goals')).pulse.state).toBe('stale')
  expect((await request('goals')).daily.fact).toBe(23000)
  expect((await request('game')).members[0].tasks[0].value).toBeNull()
})
