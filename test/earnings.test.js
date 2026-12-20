import {test, expect} from 'vitest'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {readPayrollSettings} from '../server/database.js'
import {salesWindow} from '../src/model.js'
import {calculatePayroll} from '../src/payroll.js'
import {earningsModel, estimate, milestone, opportunities, targetSales} from '../src/earnings.js'

const db=new DatabaseSync(':memory:')
db.exec(readFileSync(new URL('../server/payroll-schema.sql',import.meta.url),'utf8'))
const config=readPayrollSettings(db,'Архангельск')
db.close()
const plan={turnover:1000000,accessories:110000,services:50000}
const fact={turnover:400000,accessories:30000,services:10000}
const model={grade:50000, bands:config.seller.bands, plan, fact}
const base=35000

test('Большая игра — полные пункты в каждом диапазоне V2 и ограничение категорий',()=>{
  for(const [step,expected] of [[80,25000],[90,35000],[95,42500],[100,50000],[110,55000],[165,82500],[500,250000],[520,250000]]) {
    const s=milestone(model,base,step)
    expect(s.bonus).toBe(expected)
    expect(s.pay).toBe(base+expected)
  }
  expect(estimate(model,base,{...plan,turnover:999999.99,accessories:120000,services:25000}).bonus).toBe(24250)
  expect(estimate(model,base,{...plan,services:90000}).bonus).toBe(50000)
})

test('Подбор зарплаты проверяется прямым расчётом, новые категории входят в новый оборот',()=>{
  for (const bands of [config.manager.bands,config.seller.bands]) {
    const m={...model,bands}
    for (const goal of [31000,35000,35001,42350.21,60000,73199,85000,90001,120000,154000,285000]){
      const r=targetSales(m,base,goal)
      expect(r.pay).toBeGreaterThanOrEqual(goal)
      expect(estimate(m,base,r.sales).pay).toBe(r.pay)
      expect(r.left.turnover).toBeGreaterThanOrEqual(r.left.accessories+r.left.services)
      expect(Math.min(...Object.values(r.left))).toBeGreaterThanOrEqual(0)
    }
  }
  expect(targetSales(model,base,85000).sales).toEqual(plan)
  expect(targetSales(model,base,85000.01).sales.turnover).toBe(1010000)
  expect(targetSales(model,base,500).sales).toEqual(fact)
  expect(targetSales(model,base,285001)).toEqual({unreachable:true,maximum:285000})
  expect(targetSales({...model,bands:config.manager.bands},base,285001).pay).toBeGreaterThanOrEqual(285001)
})
test('Оборот почти закрыт, обе категории ещё пусты, нулевой факт не теряется',()=>{
  const m={...model,fact:{turnover:999999.99,accessories:0,services:0}}
  const r=targetSales(m,base,85000)
  expect(r.left.turnover).toBe(r.left.accessories+r.left.services)
  expect(r.pay).toBeGreaterThanOrEqual(85000)
  expect(estimate(m,base,plan).error).toBeTruthy()
  expect(estimate(m,base,{...plan,turnover:1}).error).toBeTruthy()
  expect(targetSales(m,null,85000).error).toBeTruthy()
  expect(targetSales(m,base,0).error).toBeTruthy()
  expect(earningsModel({key:'seller',scenario:{grade:0}},{}).error).toBeTruthy()
})
test('Учёт оставшихся смен и веса декабря только для рабочих дней',()=>{
  const days=Array(31).fill('')
  days[11]='10М';days[12]='!';days[30]=8
  const morning=new Date('2026-12-12T06:00:00Z')
  const day=salesWindow('2026-12-12',days,false,morning)
  expect(day.count).toBe(2)
  expect(day.todayShare).toBeCloseTo(.041060813506289595/(.041060813506289595+.0609911961283753),10)
  expect(salesWindow('2026-12-12',days,false,new Date('2026-12-12T18:00:00Z'))).toEqual({
    count:1, todayShare:0, calendar:[{date:'2026-12-31',weight:.0609911961283753}],
  })
  expect(salesWindow('2027-01-12',days,false,morning).todayShare).toBe(.5)
  expect(salesWindow('2026-12-12',null,true,morning).count).toBe(20)
  expect(salesWindow('2026-12-12',null,false,morning).count).toBeNull()
})
test('Месячная оплата с тарифом, без тарифа и отсутствие планов',()=>{
  const metrics=Object.fromEntries(Object.keys(plan).map(k=>[k,{plan:plan[k],fact:fact[k]}]))
  const payroll={grade:42000,worked:10,hourly:200,hours:[2000,500,0]}
  const input={employees:[{key:'a',metrics,payroll}],totals:metrics}
  const schedule={rows:[{key:'a',days:[10,8,8]}]}
  const settings={bands:config.manager.bands,sellerBands:config.seller.bands}
  const calculate=()=>calculatePayroll(input,schedule,'2027-01-02',config).rows[0]
  const get=()=>earningsModel(calculate(),settings)
  expect(get().base).toBe(5700)
  expect(get().grade).toBe(42000)
  expect(calculate().future).toBe(16)
  expect(calculate().monthPay).toBe(get().base+calculate().forecast.bonus)
  expect(calculate().payment.total).toBe(2500)
  payroll.worked=null
  expect(get().base).toBe(4100)
  expect(calculate().future).toBe(8)
  payroll.worked=28
  expect(calculate().future).toBe(0)
  expect(get().base).toBe(2500)
  payroll.hourly=null
  expect(get().base).toBe(2500)
  metrics.turnover.plan=0
  expect(get().error).toBeTruthy()
})


test('Потенциал — каждый вариант увеличивает оборот один раз и не изменяет исходный прогноз',()=>{
  const sales={turnover:950000,accessories:99000,services:40000}
  const scenario=estimate(model,base,sales)
  const options=opportunities(model,scenario)
  expect(options).toHaveLength(2)
  expect(options[0].gain).toBeGreaterThan(options[1].gain)
  for(const {key,add,gain} of options){
    const changed={...sales,turnover:sales.turnover+add,[key]:plan[key]}
    expect(estimate(model,base,changed).pay).toBeCloseTo(scenario.pay+gain,2)
  }
  expect(scenario.sales.turnover).toBe(950000)
  expect(opportunities(model,estimate(model,base,plan))).toEqual([])
})
