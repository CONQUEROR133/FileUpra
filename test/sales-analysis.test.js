import { test, expect } from 'vitest'
import { receiptQuality, monthlyPace, salesChanges } from '../src/sales-analysis.js'
import { briefing } from '../src/briefing.js'
import { qualityView, changeView, storeAnalysis } from '../src/analysis-view.js'

const receipt=(label,turnover,base,accessories,serviceWork,insurance)=>({label,
  facts:{turnover,base,accessories,serviceWork,insurance,services:(serviceWork??0)+(insurance??0)}})
const report={
  employees:[
    {receipts:[receipt('Чек ККМ 1',100,100),receipt('Чек ККМ 2',200,200),receipt('Чек ККМ 3',30,null,30)]},
    {receipts:[receipt('Чек ККМ  1',50,null,20,20,10),receipt('Чек ККМ 4',-20,null,-20)]},
  ],
  totals:{turnover:{fact:360},base:{fact:300},accessories:{fact:30},serviceWork:{fact:20},
    insurance:{fact:10},services:{fact:30}},
}

test('reconciles all allocations, groups split baskets and separates returns',()=>{
  const q=receiptQuality(report)
  expect(q).toEqual({state:'ready',sales:3,average:380/3,core:2,accessories:1,services:1,
    insurance:1,both:1,bare:1,excluded:1,merged:1,lines:5,empty:0})
  expect(qualityView(q)).toContain('50%')
  expect(JSON.stringify(q)).not.toContain('ККМ')
})

test('incomplete detail or no core merchandise never creates a zero penetration rate',()=>{
  expect(receiptQuality({employees:[{}]}).state).toBe('missing')
  expect(receiptQuality({...report,totals:null}).state).toBe('incomplete')
  expect(receiptQuality({...report,employees:report.employees.slice(0,1)}).state).toBe('incomplete')
  expect(receiptQuality({...report,totals:{...report.totals,insurance:{fact:11}}}).state).toBe('incomplete')
  const q=receiptQuality({employees:[{receipts:[receipt('Чек ККМ 3',30,null,30)]}],
    totals:{turnover:{fact:30},accessories:{fact:30}}})
  expect(q.core).toBe(0)
  expect(qualityView(q)).not.toContain('%')
})

const current={store:'Архангельск',date:'2026-12-12',updatedAt:'2026-12-12T12:30Z',projectedRate:95,
  totals:{turnover:{plan:2000,fact:800},accessories:{plan:220,fact:64},services:{plan:100,fact:0}}}
const older={...current,projectedRate:100,totals:{turnover:{fact:1000},accessories:{fact:100}}}
test('a mismatched report shows two sources and separates the verified earlier snapshot',()=>{
  const quality=receiptQuality({...report,totals:{...report.totals,turnover:{fact:330}}})
  expect(quality).toMatchObject({state:'incomplete',lines:5,mismatches:['turnover'],turnover:360,reported:330})
  const notice=qualityView(quality)
  expect(notice).toContain('Расхождение')
  expect(notice).toMatch(/30.₽/)
  expect(notice).not.toContain('sa-basket')
  const view=storeAnalysis({reportDate:current.date,updatedAt:current.updatedAt,storeName:current.store,
    totals:current.totals,summary:{share:.5},previous:older,quality,previousQuality:receiptQuality(report)})
  expect(view).toContain('из предыдущей загрузки')
  expect(view).toContain('sa-basket')
})

test('compares rubles and percentage points including zeroes and declining totals',()=>{
  const changes=salesChanges(current,older)
  expect(changes[0]).toMatchObject({amount:-200,points:-5})
  expect(changes[1]).toMatchObject({amount:-36,points:-2})
  expect(changes[2]).toMatchObject({amount:null,points:null})
  expect(changeView(current,older)).toContain('возвраты')
  expect(salesChanges(current,{...older,store:'Другой'})).toBeNull()
  expect(salesChanges(current,{...older,date:'2026-11-30'})).toBeNull()
  expect(salesChanges(current,current)[2]).toMatchObject({amount:0,points:0})
  expect(salesChanges(current,{...older,totals:{turnover:{fact:0},services:{fact:0}}})[2].points).toBeNull()
})

test('required acceleration is relative to weighted pace, without dividing by zero',()=>{
  const result=monthlyPace(current.totals,.5)
  expect(result[0]).toMatchObject({gap:-200,left:1200,uplift:50,state:'behind'})
  expect(result[2]).toMatchObject({gap:-50,uplift:null,state:'behind'})
  expect(monthlyPace(current.totals,.4)[0].state).toBe('on-track')
  expect(monthlyPace(current.totals,1)[0]).toMatchObject({closed:true,uplift:null})
  expect(monthlyPace(current.totals,0)[0].state).toBe('missing')
  expect(monthlyPace({},.5)[0].state).toBe('missing')
  expect(monthlyPace({turnover:{plan:500,fact:800}},.5)[0].state).toBe('met')
})

test('briefing uses only shift participants, chosen plan and available snapshot',()=>{
  const employee={name:'Продавец А',shiftToday:true,values:{turnover:300}}
  const r={...current,storeName:current.store,store:{values:{turnover:600}},employees:[employee,
    {name:'Выходной Б',shiftToday:false}],pulse:{state:'opening'}}
  const daily={usedDays:11,values:{turnover:700},team:[{name:employee.name,target:350}]}
  const text=briefing(r,daily,true)
  expect(text).toContain('А — 350')
  expect(text).toContain('Фокус месяца · сервисы')
  expect(text).not.toMatch(/Выходной|Смена на|21:00/)
  const row={actual:{turnover:150},hours:daily.values,personal:r.store.values}
  r.pulse={state:'ready',fraction:.5,asOf:'15:30',store:row,team:[]}
  expect(briefing(r,daily,true)).toContain('15:30 МСК')
  expect(briefing(r,daily,true)).toMatch(/150.₽ из 700.₽/)
  expect(briefing(r,daily,true)).toMatch(/100.₽ в час/)
  expect(briefing(r,null,true)).toMatch(/150.₽ из 600.₽/)
  expect(briefing(r,daily,false)).toBe(text)
})
