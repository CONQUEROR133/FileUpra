import {test} from 'vitest'
import assert from 'node:assert/strict'
import { bonusRisk, evaluateShares, growthReport } from '../src/growth.js'
import { growthContent } from '../src/growth-view.js'

function values(accessories,services) {
  return { turnover:{plan:10000,fact:1000}, accessories:{plan:1100,fact:accessories}, services:{plan:500,fact:services} }
}
const store={date:'2026-12-12',store:'Тест',totals:values(90,50),people:[{name:'Тестовый продавец',metrics:values(80,30)}]}
test('Риск премии сравнивает два состава продаж при одном обороте',()=>{
  const row={key:'seller:a',payment:{},scenario:{grade:50000},metrics:{
    turnover:{plan:1000000,fact:500000},accessories:{plan:100000,fact:40000},services:{plan:50000,fact:20000}}}
  const bands=[{start:0,rate:.01}]
  const risks=bonusRisk(row,bands)
  assert.deepEqual(risks.all,{turnover:1000000,low:32000,high:50000,loss:18000})
  assert.equal(risks.accessories.loss,8000)
  assert.equal(risks.services.loss,8000)
  assert.equal(risks.insurance,undefined)
  assert.equal(bonusRisk({...row,scenario:{}},bands),null)
  assert.match(growthContent({totals:row.metrics,people:[{name:'А',metrics:row.metrics,risks}]}),/18.000 ₽/)
})

test('личные знаменатели и отклонения в п.п., а не процент от плана',()=>{
  const g=growthReport(store)
  assert.deepEqual(g.store.below.map(k=>[k.plan,k.fact,k.delta]),[[11,9,-2]])
  assert.deepEqual(g.attention[0].below.map(k=>[k.label,k.delta]),[['Аксессуары',-3],['Сервисы',-2]])
  assert.equal(g.store.met[0].delta,0)
  assert.equal(growthReport(store,'services').store.below.length,0)
  assert.equal(growthReport(store,'services').attention.length,1)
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
test('отличает отсутствие проблем от неполных данных, безопасно выводит имена',()=>{
  const good={...store,totals:values(110,55),people:[{name:'<test>',metrics:values(115,60)}]}
  assert.match(growthContent(good,'accessories'),/Все показатели в норме/)
  assert.doesNotMatch(growthContent(good,'all'),/Все показатели в норме|<test>/)
  assert.match(growthContent(good,'all'),/Нет данных для расчёта/)
  assert.match(growthContent(good,'all'),/&lt;test&gt;/)
  assert.doesNotMatch(growthContent(store,'services'),/Все показатели в норме/)
})
test('Одна карточка на сотрудника, внутри раздельно недобор, выполнение и пропуски',()=>{
  const mixed={...store,people:[{name:'Продавец А',metrics:values(100,50)}]}
  const html=growthContent(mixed)
  assert.equal(html.split('Продавец А').length,2)
  assert.match(html,/Продавец А[\s\S]*Ниже плана[\s\S]*Аксессуары[\s\S]*План выполнен[\s\S]*Сервисы[\s\S]*Нет данных для расчёта/)
  assert.doesNotMatch(html,/12\.12\.2026|2026-12-12|Динамика|<summary>В норме/)
  assert.match(growthContent(mixed,'accessories'),/Продавец А[\s\S]*−1 п.п./)
})
