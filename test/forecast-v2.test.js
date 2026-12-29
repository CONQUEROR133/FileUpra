import { expect, test } from 'vitest'
import { buildForecast, forecastCsv } from '../src/forecast-model.js'
import { progressSummary } from '../src/model.js'
import { overview } from '../src/overview.js'

function example() {
  return {
    storeName:'Магазин А', reportDate:'2026-12-02', trend:[],
    totals:{turnover:{fact:400,plan:900}, accessories:{fact:40,plan:110}, services:{fact:20,plan:50}},
    summary:{length:4,weights:[.1,.3,.2,.4],share:.4,fraction:1,projected:1000},
  }
}
const sum = (model,key) => model.future.reduce((n,r)=>n+r[key],0)

test('Only future sales change and targets use remaining calendar weights',()=>{
  const data=example()
  const original=structuredClone(data)
  const base=buildForecast(data,'turnover')
  const up=buildForecast(data,'turnover',20)
  expect(base).toMatchObject({projected:1000,fact:400,plan:900,remaining:500,goalPace:null})
  expect(up).toMatchObject({projected:1120,gap:220,fact:400,dailyAverage:250})
  expect(up.future.map(d=>[d.day,d.sales,d.need,d.gap])).toEqual([[3,240,167,73],[4,480,333,147]])
  expect(up.points.map(d=>d.plan)).toEqual([90,360,540,900])
  expect(up.points.map(d=>d.estimate)).toEqual([null,null,640,1120])
  expect(up.maxTotal).toBe(base.maxTotal)
  expect(up.points.map(p=>p.maxDaily)).toEqual(base.points.map(p=>p.maxDaily))
  expect(data).toEqual(original)
})

test('All 81 slider positions reconcile to the ruble for the demo calendar',()=>{
  const totals={turnover:{fact:6502000,plan:12000000},accessories:{fact:416430,plan:960000}}
  const report={totals,date:'2026-12-19',employees:[]}
  const data={totals,reportDate:report.date,summary:progressSummary(report,report.date,null,1)}
  const base=buildForecast(data,'turnover')
  expect(base.projected).toBe(13993758)
  expect(base.future).toHaveLength(12)
  const acc=buildForecast(data,'accessories')
  expect(acc).toMatchObject({base:896250,gap:-63750,goalPace:14})
  expect(buildForecast(data,'accessories',13).gap).toBeLessThan(0)
  expect(buildForecast(data,'accessories',14)).toMatchObject({projected:963425,gap:3425})
  for(const key of Object.keys(totals)) for(let pace=-40;pace<=40;pace++){
    const m=buildForecast(data,key,pace)
    expect(sum(m,'need')).toBe(m.remaining)
    expect(sum(m,'sales')+m.fact).toBe(m.projected)
    expect(sum(m,'gap')).toBe(m.gap)
    expect(m.points.at(-1).estimate).toBe(m.projected)
    expect(m.points.at(-1).plan).toBe(m.plan)
    expect(m.future.every(d=>Number.isSafeInteger(d.sales) && d.sales>=0)).toBe(true)
  }
})

test('The goals response supplies all three series without history or missing-day zeroes',()=>{
  const data=example()
  data.trend=[
    {date:'2026-11-01',fact:700,accessories:900,services:400},
    {date:'2026-12-01',fact:100,accessories:12,services:7},
    {date:'2026-12-02',fact:250,accessories:25,services:14},
    {date:'2026-12-03',fact:999,accessories:999,services:999},
  ]
  const m=buildForecast(data,'accessories')
  expect(m.points.map(p=>p.actual)).toEqual([12,40,null,null])
  expect(m.points.map(p=>p.dailyActual)).toEqual([12,28,null,null])
  expect(buildForecast(data,'services').points[1].dailyActual).toBe(13)
  data.trend=[{date:'2026-12-01',fact:120}]
  expect(buildForecast(data,'accessories').points[1].dailyActual).toBeNull()
  expect(buildForecast(data,'turnover').points[1].dailyActual).toBe(280)
})

test('A partial shift counts only its remaining weight in the table',()=>{
  const data=example()
  data.trend=[{date:'2026-12-01',fact:120}]
  Object.assign(data.summary,{fraction:.5,share:.25,projected:1600})
  const m=buildForecast(data,'turnover')
  expect(m.future[0]).toMatchObject({day:2,partial:true,need:100,sales:240})
  expect(m.points[1]).toMatchObject({actual:400,dailyActual:280,estimate:640,dailyEstimate:520})
  expect(m.dailyAverage).toBe(200)
  expect(sum(m,'sales')).toBe(1200)
  expect(sum(m,'need')).toBe(500)
  expect(forecastCsv(m)).toContain('2026-12-02 (остаток дня);100;240;140;0')
})

test('A workbook uses its own last actual day and projections',()=>{
  const data=example()
  data.reportDate='2026-12-03'
  data.summary.workbook={day:2,trend:[{fact:108},{fact:400}],projections:{accessories:{projected:95.9}}}
  data.summary.fraction=.5
  const m=buildForecast(data,'accessories')
  expect(m).toMatchObject({base:96,workbook:true,day:2,fraction:1})
  expect(m.future[0]).toMatchObject({day:3,partial:false})
  expect(buildForecast(data,'turnover').points[0].actual).toBe(108)
  expect(m.planToDate).toBeNull()
  expect(m.points.slice(0,2).map(p=>p.actual)).toEqual([null,40])
})

test('Reconciled category totals supersede partial readings and keep genuine zero days',()=>{
  const data=example()
  data.trend=[{date:'2026-12-01',accessories:19}]
  data.summary.workbook={day:2,trend:[{accessories:0},{accessories:40,accessoriesPlan:45}],
    projections:{accessories:{projected:98}}}
  const m=buildForecast(data,'accessories')
  expect(m.points.map(p=>p.dailyActual)).toEqual([0,40,null,null])
  expect(m).toMatchObject({planToDate:45,deviation:-5,base:98})
})

test('Прогноз сервисов ниже факта заменяется оценкой по весам к дате чеков', () => {
  const reportDate = '2026-12-29'
  const totals = {
    turnover:{ fact:50000, plan:52000 },
    accessories:{ fact:3400, plan:4200 },
    services:{ fact:6600, plan:11000 },
  }
  const summary = progressSummary({ date:reportDate, totals, employees:[] }, reportDate, null, 1)
  summary.workbook = {
    day:29, trend:[], projections:{
      accessories:{ projected:4250 }, services:{ projected:5550 },
    },
  }
  summary.projected = 56000
  const data = { date:'2026-12-30', reportDate, totals, summary }
  const model = buildForecast(data, 'services')
  expect(model).toMatchObject({ fact:6600, base:7470, projected:7470, gap:-3530, workbook:false })
  expect(model.future.map(({ day, sales }) => [day, sales])).toEqual([[30,414],[31,456]])
  expect(buildForecast(data, 'services', 20).projected).toBe(7644)
  expect(overview(data)).toMatch(/67,9%[\s\S]*3\s530/)
  expect(buildForecast(data, 'turnover').base).toBe(56000)
  expect(buildForecast(data, 'accessories').base).toBe(4250)

  const laterReport = { ...data, reportDate:'2026-12-30', summary:{ ...summary, fraction:.5, share:.91 } }
  expect(buildForecast(laterReport, 'services')).toMatchObject({ day:29, base:7470 })

  const closed = { ...data, reportDate:'2026-12-31', summary:{ ...summary, workbook:{ ...summary.workbook, day:31 } } }
  expect(buildForecast(closed, 'services')).toMatchObject({ closed:true, projected:6600, future:[] })
})

test('No forecast before the first reading, no false zeroes, no invalid weights',()=>{
  const data=example()
  data.reportDate='2026-12-01'
  data.totals.turnover.fact=0
  Object.assign(data.summary,{share:0,fraction:0,projected:null})
  const m=buildForecast(data,'turnover',20)
  expect(m).toMatchObject({base:null,projected:null,gap:null,rate:null,pace:0})
  expect(m.future[0]).toMatchObject({need:90,sales:null,gap:null})
  expect(buildForecast({},'turnover')).toBeNull()
  expect(buildForecast(data,'unknown')).toBeNull()
  data.totals.turnover.plan=0
  expect(buildForecast(data,'turnover')).toBeNull()
  data.summary.weights=[0,0,0,0]
  expect(buildForecast(data,'accessories')).toBeNull()
})

test('Closed month shows actual sales and has no simulated rows',()=>{
  const data=example()
  data.reportDate='2026-12-04'
  const m=buildForecast(data,'turnover',40)
  expect(m).toMatchObject({closed:true,pace:0,projected:400,gap:-500,future:[],dailyAverage:null})
  data.reportDate='2026-12-02'
  data.summary.weights=[.5,.5,0,0]
  expect(buildForecast(data,'turnover',40).future).toEqual([])
})

test('Fallback uses even weights and a fulfilled plan never has negative daily targets',()=>{
  const data=example()
  data.summary.weights=null
  data.summary.share=.5
  data.totals.accessories.plan=25
  const m=buildForecast(data,'accessories',90)
  expect(m).toMatchObject({base:80,remaining:0,pace:40,projected:96,goalPace:null,weighted:false})
  expect(m.future.map(d=>d.need)).toEqual([0,0])
  expect(m.future.map(d=>d.sales)).toEqual([28,28])
  expect(buildForecast(data,'accessories',-60).pace).toBe(-40)
})

test('UTF-8 CSV follows the selected scenario and totals match the table',()=>{
  const m=buildForecast(example(),'turnover',20)
  const lines=forecastCsv(m).split('\r\n')
  expect(lines).toHaveLength(4)
  expect(lines[0]).toMatch(/^\uFEFFДата;Оборот/)
  expect(lines.slice(1)).toEqual(['2026-12-03;167;240;73;20','2026-12-04;333;480;147;20','Итого;500;720;220;20'])
})
