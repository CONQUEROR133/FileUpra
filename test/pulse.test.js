import {test,expect} from 'vitest'
import {receiptOpening,pace,shiftSnapshot,pulseMetrics} from '../src/pulse.js'
import {evaluateShares,recovery} from '../src/growth.js'
import {growthContent} from '../src/growth-view.js'

const date='2026-12-12'
const amounts=(turnover,accessories,services)=>({turnover:{fact:turnover},accessories:{fact:accessories},services:{fact:services}})
const employee=(key,...v)=>({key,metrics:amounts(...v)})
const am={date,updatedAt:date+'T07:25:00Z',revision:1,store:'Архангельск',totals:amounts(50000,5000,2000),
  employees:[employee('а',20000,2500,1000),employee('б',30000,2500,1000)]}
const pm={...am,updatedAt:date+'T12:30:00Z',revision:2,totals:amounts(53500,5200,2200),
  employees:[employee('б',32000,2700,1200),employee('а',21500,2500,null)]}
const goals={store:{values:{turnover:7000}},employees:[
  {name:'А',shiftToday:true,values:{turnover:3000}},
  {name:'Б',shiftToday:true,values:{turnover:4000}},
  {name:'В',shiftToday:false}]}
const daily={values:{turnover:6000,accessories:900,services:360},totalHours:18,
  team:[{name:'А',hours:8,target:6000*8/18},{name:'Б',hours:10,target:6000*10/18}]}

test('Повторная загрузка с утренними продажами не обнуляет оборот. Учитываются возвраты',()=>{
  const line=(day,t,a,s)=>({label:'Чек ККМ 1 от '+day+'.12.2026 10:11:12',facts:{turnover:t,accessories:a,services:s}})
  const receipts=[line(11,18000,2300,800),line(12,2500,200,200),line(12,-500,0,0)]
  const report={...am,employees:[{...am.employees[0],receipts},
    {...am.employees[1],receipts:[line(11,30000,2500,1000)]}]}
  const start=receiptOpening(report)
  expect(start.totals.turnover.fact).toBe(48000)
  for(const latest of [report,{...report,revision:2,updatedAt:pm.updatedAt}]){
    const pulse=shiftSnapshot(date,start,latest,goals,daily)
    expect(pulse.store.actual).toEqual({turnover:2000,accessories:200,services:200})
    expect(pulse.team[0].actual.turnover).toBe(2000)
    expect(pulseMetrics(pulse,true).store.turnover.done).toBeCloseTo(100/3)
  }
  expect(receiptOpening({...report,totals:pm.totals})).toBeNull()
  for(const label of ['Чек ККМ 1','от 13.12.2026','от 30.11.2026']){
    receipts[0].label=label
    expect(receiptOpening(report)).toBeNull()
  }
})

test('Середина дня, 15:30 в Москве, отставание, опережение и возврат',()=>{
  const r=pace(627603,358000,.5)
  expect(r.gap).toBe(44198.5)
  expect(r.left).toBe(269603)
  expect(Math.ceil(r.hourly)).toBe(49019)
  expect(r.forecast).toBe(716000)
  expect(r.done).toBeCloseTo(57.04,2)
  expect(pace(100,0,.5)).toMatchObject({gap:-50,done:0,left:100,forecast:0})
  expect(pace(100,101,.5)).toMatchObject({left:0,hourly:0})
  expect(pace(100,-15,.5)).toMatchObject({left:115,forecast:null})
  expect(pace(100,30,1).hourly).toBeNull()
  expect(pace(100,0,0).forecast).toBeNull()
  expect(pace(null,5,.5).done).toBeNull()
  expect(pace(100,null,.5).left).toBeNull()
  expect(pace(-1,5,.5).done).toBeNull()
})

test('Утром, при пропусках и чужих данных нет выдуманного факта',()=>{
  expect(shiftSnapshot(date,am,am,goals).state).toBe('opening')
  expect(shiftSnapshot(date,am,null,goals).state).toBe('stale')
  expect(shiftSnapshot(date,pm,pm,goals).state).toBe('no-opening')
  expect(shiftSnapshot(date,{...am,store:'Другой'},pm,goals).state).toBe('no-opening')
  expect(shiftSnapshot(date,am,{...pm,totals:null},goals).state).toBe('incomplete')
  const same=shiftSnapshot(date,am,{...pm,totals:am.totals},goals)
  expect(same.store.actual.turnover).toBe(0)
  expect(pulseMetrics(same,false).store.turnover).toMatchObject({done:null,forecast:null,gap:null})
})

test('Сотрудники сопоставляются по ключу, ноль отличается от пропуска, цели по часам и личные',()=>{
  const pulse=shiftSnapshot(date,am,pm,goals,daily)
  expect(pulse).toMatchObject({start:'10:25',asOf:'15:30',fraction:.5})
  const byTime=pulseMetrics(pulse,true)
  expect(byTime.team.length).toBe(2)
  expect(byTime.team[0].rows.turnover.fact).toBe(1500)
  expect(byTime.team[1].rows.turnover.fact).toBe(2000)
  expect(byTime.team[0].rows.accessories).toMatchObject({fact:0,goal:400})
  expect(byTime.team[0].rows.services.fact).toBeNull()
  expect(byTime.team[1].rows.services.goal).toBe(200)
  expect(byTime.store.turnover.gap).toBe(500)
  expect(pulseMetrics(pulse,false).store.turnover.gap).toBe(0)
  expect(pulseMetrics(pulse,false).team[0].rows.turnover.goal).toBe(3000)
})

test('Восстановление по реальным суммам при закрытии оборота на 100%, отдельно для продавца',()=>{
  const totals={turnover:{plan:2000000,fact:1000000},accessories:{plan:220000,fact:90000}}
  const metrics={turnover:{plan:500000,fact:100000},accessories:{plan:55000,fact:8000}}
  const g=evaluateShares(totals,'accessories').below[0]
  expect(g.recovery).toMatchObject({needed:130000,remaining:1000000,required:13,per100k:13000})
  const html=growthContent({totals,people:[{name:'Продавец',metrics}]},'accessories')
  expect(html).toContain('13%')
  expect(html).toContain('11,75%')
  expect(html).toContain('11 750 ₽')
  expect(recovery({plan:5,fact:0},{plan:100,fact:50}).required).toBe(10)
  expect(recovery({plan:5,fact:null},{plan:100,fact:50})).toBeNull()
  expect(recovery({plan:5,fact:4},{plan:100,fact:50})).toBeNull()
})

test('Нельзя восстановить долю в остатке или оборот уже закрыт',()=>{
  const c={plan:10,fact:5}
  for (const fact of [99,100,150]){
    const r=recovery(c,{plan:100,fact})
    expect(r.extra).toBe(true)
    expect((5+r.minimum)/(fact+r.minimum)).toBeCloseTo(.1,10)
  }
  expect(recovery({plan:100,fact:20},{plan:100,fact:50}).minimum).toBeNull()
  expect(recovery({plan:10,fact:5},{plan:100,fact:95}).required).toBe(100)
})
