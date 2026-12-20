import { test, expect } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { readPayrollSettings } from '../server/database.js'
import { estimate, keys, money, targetSales } from '../src/earnings.js'
import { salesWindow } from '../src/model.js'
import { rate } from '../src/salary-format.js'
import { analysePotential, atPace, atPercent, bonusPath, changeTarget, fitSales, paceChange, plannerModel, scenarioPresets, shiftTargets, withPace } from '../src/salary-scenarios.js'

const db = new DatabaseSync(':memory:')
db.exec(readFileSync(new URL('../server/payroll-schema.sql',import.meta.url),'utf8'))
const { manager, seller } = readPayrollSettings(db,'Архангельск')
db.close()
const settings = { bands:manager.bands, sellerBands:seller.bands }
const metrics = {
  turnover:{ plan:2000000,fact:1200000 },
  accessories:{ plan:220000,fact:105000 },
  services:{ plan:100000,fact:0 },
}
const row = {
  key:'seller:test', metrics, scenario:{ grade:130000, count:9, extra:18000, hoursLeft:90 },
  payment:{ total:24000, forecast:24000, actual:24000 },
  forecast:{ turnover:1, accessories:1, services:0, bonus:0 }, future:80, monthPay:40000,
}
const model = plannerModel(row,settings)

test('Один слабый показатель. Сервисы до 90% — ещё 90 тысяч, 10 тысяч за смену', () => {
  const snapshot = structuredClone(row)
  const { current, full, best, suggestion } = analysePotential(model,model.base)
  expect(model.base).toBe(40000)
  expect(model.futureHours).toBe(80)
  expect(current.pay).toBe(40000)
  expect(full.pay).toBe(170000)
  expect(best.key).toBe('services')
  expect(best.gain).toBe(130000)
  expect(suggestion.percent).toBe(90)
  expect(suggestion.result.left.services).toBe(90000)
  expect(suggestion.result.left.services/model.count).toBe(10000)
  expect(suggestion.result.sales.turnover).toBe(current.sales.turnover)
  expect(suggestion.result.pay).toBe(157000)
  expect(row).toEqual(snapshot)
  expect(estimate(model,model.base,model.forecast)).toEqual(current)
})

test('Высокий прогноз не снижается до 100 или 120%. Следующая ступень растёт до реального предела', () => {
  for (const [percent,next] of [[120,130],[175.79,180],[490,500],[500,null],[600,null]]) {
    const m = plannerModel({...row,forecast:{turnover:percent/100,accessories:1.55,services:1.21}},settings)
    const a = analysePotential(m,40000)
    expect(a.full.pay).toBe(a.current.pay)
    expect(a.suggestion?.percent ?? null).toBe(next)
    if (next) expect(a.suggestion.result.pay).toBeGreaterThan(a.current.pay)
    const presets = scenarioPresets(m,a)
    expect(new Set(presets.map(p=>JSON.stringify(p.sales))).size).toBe(presets.length)
    for (const {sales} of presets) for (const k of keys) expect(sales[k]).toBeGreaterThanOrEqual(m.forecast[k])
  }
})

test('Роль управляющего, оборот ниже порога, два нулевых множителя и отдельный сценарий из обзора', () => {
  const input = {
    ...row, key:'manager', scenario:{ grade:85000,overview:{turnover:2780000,accessories:255000,services:64000} },
    forecast:{turnover:.805,accessories:.9,services:.95}, monthPay:null,
  }
  const m = plannerModel(input,settings)
  const a = analysePotential(m,m.base)
  expect(a.current.bonus).toBe(0)
  expect(a.suggestion.key).toBe('turnover')
  expect(a.suggestion.percent).toBe(90)
  expect(a.suggestion.result.bonus).toBe(money(85000*.3*.9*.95))
  expect(scenarioPresets(m,a).find(p=>p.id==='overview').sales).toEqual(input.scenario.overview)
  const empty = { ...m, forecast:{turnover:1800000,accessories:0,services:0}, fact:{...m.fact,accessories:0} }
  const combined = analysePotential(empty,m.base)
  expect(combined.best).toBeUndefined()
  expect(combined.suggestion.key).toBe('all')
  expect(combined.suggestion.result.bonus).toBe(85000)
})

test('Два отставания. Выбор большего прироста и совместный эффект вычисляются независимо', () => {
  const m = plannerModel({...row,forecast:{turnover:1.25,accessories:.8,services:.5}},settings)
  const a = analysePotential(m,40000)
  expect(a.best.key).toBe('services')
  expect(a.best.gain).toBe(65000)
  expect(a.full.bonus-a.current.bonus).toBe(97500)
  expect(a.options.reduce((sum,o)=>sum+o.gain,0)).toBe(81250)
  expect(a.suggestion.result.sales.accessories).toBe(m.forecast.accessories)
  expect(bonusPath(m,a.current)).toEqual([
    {factor:1.25, amount:162500},
    {factor:.8, amount:130000, loss:32500},
    {factor:.5, amount:65000, loss:65000},
  ])
  expect(bonusPath(m,a.full).at(-1).loss).toBe(0)
})

test('Подбор зарплаты от прогноза сохраняет сильные показатели и использует свободный остаток оборота', () => {
  const first = targetSales(model,40000,157000,model.forecast)
  expect(first.sales).toEqual({turnover:2000000,accessories:220000,services:90000})
  const m = plannerModel({...row,forecast:{turnover:1.7579,accessories:1.75,services:.4}},settings)
  const current = estimate(m,40000,m.forecast)
  expect(targetSales(m,40000,current.pay-1,m.forecast)).toEqual(current)
  for (const goal of [current.pay+1, 200000, 267500, 300000, 449999, 690000]) {
    const result = targetSales(m,40000,goal,m.forecast)
    for (const k of keys) expect(result.sales[k]).toBeGreaterThanOrEqual(m.forecast[k])
    expect(result.pay).toBeGreaterThanOrEqual(goal)
    expect(estimate(m,40000,result.sales)).toEqual(result)
    if (goal<=267500) expect(result.sales.turnover).toBe(m.forecast.turnover)
  }
  expect(targetSales(m,40000,690001,m.forecast)).toEqual({unreachable:true,maximum:690000})
})

test('Темп масштабирует только непроданное. Снижение до факта и нулевой остаток не дают деления на ноль', () => {
  expect(atPace(model,'accessories',10)).toBe(231500)
  expect(atPace(model,'turnover',-100)).toBe(model.fact.turnover)
  expect(atPace(model,'services',100)).toBeNull()
  expect(withPace(model,0)).toEqual(model.forecast)
  expect(withPace(model,-100)).toEqual(model.fact)
  expect(withPace(model,10)).toEqual({turnover:2080000,accessories:231500,services:0})
  expect(paceChange(model,'services',model.forecast)).toBeNull()
  for (let change=-100;change<=150;change++) {
    const sales = changeTarget(model,model.forecast,'accessories',change,'pace')
    expect(paceChange(model,'accessories',sales)).toBe(change)
    expect(estimate(model,model.base,sales).error).toBeUndefined()
    expect(sales.turnover).toBe(model.forecast.turnover)
  }
  const missing = plannerModel({...row,forecast:{...row.forecast,accessories:null}},settings)
  expect(missing.forecast).toBeNull()
  expect(missing.canChangePace).toBe(false)
  expect(analysePotential(missing,40000).current.sales).toEqual(missing.fact)
  const closed = plannerModel({...row,scenario:{...row.scenario,count:0,calendar:[]}},settings)
  expect(closed.canChangePace).toBe(false)
  expect(shiftTargets(closed,analysePotential(closed,40000).full)).toEqual([])
})

test('Продажи не отматываются, новые категории входят в новый оборот ровно один раз', () => {
  const m = plannerModel({...row,forecast:{turnover:.59,accessories:.4,services:.2}},settings)
  expect(m.adjusted).toBe(true)
  expect(m.forecast).toEqual({turnover:1220000,accessories:105000,services:20000})
  const sales = changeTarget(m,m.forecast,'services',90)
  expect(sales).toEqual({turnover:1290000,accessories:105000,services:90000})
  const acc = changeTarget(m,sales,'accessories',100)
  expect(acc.turnover).toBe(1405000)
  expect(changeTarget(m,acc,'turnover',10)).toEqual(acc)
  expect(changeTarget(m,acc,'accessories',0).accessories).toBe(m.fact.accessories)
  expect(fitSales(m,acc)).toEqual(acc)
  expect(estimate(m,m.base,{...acc,turnover:1404999.99}).error).toBeTruthy()
})

test('Дробный план не теряет целый шаг. Явный ноль 1С сохраняется отдельно от модели', () => {
  expect(rate(.9999999)).toBe('<100%')
  expect(rate(1.09)).toBe('109%')
  expect(rate(.29)).toBe('29%')
  expect(rate(.89994)).toBe('89,99%')
  const r = {...row,metrics:{...metrics,turnover:{...metrics.turnover,plan:2000000.01}},
    forecast:{turnover:.9,accessories:1,services:1,bonus:0}}
  const m = plannerModel(r,settings)
  for (const step of [80,81,90,95,99,100,125,179,500]) {
    const sales = changeTarget(m,m.forecast,'turnover',step)
    expect(sales.turnover).toBe(atPercent(m,'turnover',step))
    expect(sales.turnover/m.plan.turnover*100).toBeGreaterThanOrEqual(step-1e-10)
    const exact = estimate(m,m.base,sales)
    const below = estimate(m,m.base,{...sales,turnover:money(sales.turnover-.01)})
    expect(exact.bonus).toBeGreaterThan(below.bonus)
  }
  expect(r.forecast.bonus).toBe(0)
  expect(analysePotential(m,m.base).current.bonus).toBe(91000)
})

test('Распределение по реальным датам и весам сохраняет копейки, в том числе в феврале и в последнюю смену', () => {
  const days = Array(31).fill('О')
  days[19]='10М'
  days[21]=12
  days[28]=8
  days[30]=10
  const morning = new Date('2026-12-20T05:30:00Z')
  for (const date of ['2026-12-20','2026-12-31','2028-02-20']) {
    const window = salesWindow(date,days,false,morning)
    const m = {...model,...window}
    for (const left of [
      {turnover:101001.11,accessories:1000.01,services:59000.99},
      {turnover:1.01,accessories:.5,services:.51},
      {turnover:0,accessories:0,services:0},
    ]) {
      const shifts = shiftTargets(m,{left})
      expect(shifts.length).toBe(date==='2026-12-20' ? 4 : date==='2026-12-31' ? 1 : 3)
      expect(shifts.at(-1).date).toBe(date.startsWith('2026')?'2026-12-31':'2028-02-29')
      for (const d of shifts) expect(d.turnover).toBeGreaterThanOrEqual(money(d.accessories+d.services))
      for (const k of keys) expect(money(shifts.reduce((sum,d)=>sum+d[k],0))).toBe(left[k])
    }
  }
  expect(salesWindow('2026-12-20',null,false,morning).calendar).toBeNull()
  expect(salesWindow('2026-12-20',null,true,morning).calendar).toHaveLength(12)
})

test('После 21 часа МСК текущая смена не попадает в план, в конце месяца нет деления на ноль', () => {
  const days = Array(31).fill('О')
  days[30]='10М'
  const before = new Date('2026-12-31T17:59:59Z')
  const after = new Date('2026-12-31T18:00:00Z')
  for (const store of [false,true]) {
    const open = salesWindow('2026-12-31',days,store,before)
    const closed = salesWindow('2026-12-31',days,store,after)
    expect(open.todayShare).toBe(1)
    expect(closed).toEqual({calendar:[],count:0,todayShare:0})
    const {full}=analysePotential(model,model.base)
    expect(shiftTargets(open,full)).toEqual([{date:'2026-12-31',...full.left}])
    expect(shiftTargets(closed,full)).toEqual([])
  }
})
