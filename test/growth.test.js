import {test} from 'vitest'
import assert from 'node:assert/strict'
import { currentReports, evaluateShares, growthReport } from '../src/growth.js'
import { growthContent } from '../src/growth-view.js'

function values(accessories,services) {
  return { turnover:{plan:10000,fact:1000}, accessories:{plan:1100,fact:accessories}, services:{plan:500,fact:services} }
}
const store={date:'2026-12-12',store:'Тест',totals:values(90,50),people:[{name:'Тестовый продавец',metrics:values(80,30)}]}
test('личные знаменатели и отклонения в п.п., а не процент от плана',()=>{
  const g=growthReport(store)
  assert.deepEqual(g.store.below.map(k=>[k.plan,k.fact,k.delta]),[[11,9,-2]])
  assert.deepEqual(g.attention[0].below.map(k=>[k.label,k.delta]),[['Аксессуары',-3],['Сервисы',-2]])
  assert.equal(g.store.met[0].delta,0)
  assert.equal(growthReport(store,null,'services').store.below.length,0)
  assert.equal(growthReport(store,null,'services').attention.length,1)
  const other=growthReport({...store,totals:values(500,500)})
  assert.deepEqual(g.attention,other.attention)
})
test('ноль сохраняется, пустые поля и нулевой оборот не дают вымышленных долей',()=>{
  const x=evaluateShares(values(100,0))
  assert.deepEqual(x.below.map(m=>m.delta),[-5,-1])
  assert.equal(x.below[0].fact,0)
  assert.equal(evaluateShares(values(null,null)).missing.length,5)
  for(const key of ['plan','fact']){
    const v=values(25,35)
    v.turnover[key]=0
    assert.equal(evaluateShares(v).missing.length,5)
    const w=values(25,35)
    w.accessories[key]=null
    assert.equal(evaluateShares(w,'accessories').missing.length,1)
  }
  assert.equal(evaluateShares(values(109.99,90)).below.length,1)
})
test('динамика сравнивает только доступные показатели магазина из последней версии каждого дня',()=>{
  const prev={...store,date:'2026-12-10',totals:values(120,null)}
  const list=currentReports([{...prev,revision:2},{...store,revision:1},{...prev,revision:1,totals:values(1,1)}])
  assert.equal(list.length,2)
  const {trend}=growthReport(...list)
  assert.deepEqual([trend.count,trend.before,trend.now],[1,0,1])
  assert.equal(growthReport(store,{...prev,store:'Другой'}).trend,null)
  assert.equal(growthReport(store,{...prev,date:'2026-11-30'}).trend,null)
})
test('отличает отсутствие проблем от неполных данных, безопасно выводит имена',()=>{
  const good={...store,totals:values(110,55),people:[{name:'<test>',metrics:values(115,60)}]}
  assert.match(growthContent(good,null,'accessories'),/Все показатели в норме/)
  assert.doesNotMatch(growthContent(good,null,'all'),/Все показатели в норме|<test>/)
  assert.match(growthContent(good,null,'all'),/Нет данных для расчёта/)
  assert.match(growthContent(good,null,'all'),/&lt;test&gt;/)
  assert.doesNotMatch(growthContent(store,null,'services'),/Все показатели в норме/)
})
