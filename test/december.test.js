import {test, expect} from 'vitest'
import {dailyPlan,parseReport,progressSummary,reconcileReport} from '../src/model.js'
import {receiptOpening} from '../src/pulse.js'
import {receiptStatus,qualityView} from '../src/analysis-view.js'
import {series} from '../src/forecast-model.js'

const date='2026-12-02'
const config={month:'2026-12',plan:100000,rates:{accessories:.1,serviceWork:.04,insurance:.01},days:[]}
const first=.01939291415813341, second=.011162032763837624/(1-first)
function source() {
  const row=fields=>Object.assign(Array(31).fill(''),fields).join('\t')
  const yesterday={6:'1 000',10:'800',14:'100',18:'100',22:'90',26:'10'}
  const text=[
    row({0:'Архангельск',1:'Тест',2:'Продавец',6:'1200,50',10:'1000,50',14:'100',18:'100',22:'90',26:'10'}),
    row({0:'Чек ККМ A от 01.12.2026',...yesterday}),
    row({0:'Чек ККМ B от 02.12.2026',6:'200,50',10:'200,50'}),
    row({0:'Чек ККМ C от 02.12.2026'}),
    row({0:'Итого',5:'100 000',9:'85000',13:'10000',17:'5000',21:'4000',25:'1000',...yesterday}),
  ].join('\n')
  return {...parseReport(text),date,updatedAt:date+'T12:00:00Z'}
}

test('Сверка отстающего итога не меняет исходные данные и не удваивает продажи',()=>{
  const raw=source()
  const r=reconcileReport(raw)
  expect(r.quality).toMatchObject({state:'ready',lines:3,empty:1,sales:2,reported:1000,daySales:200.5})
  expect(receiptStatus(r.quality)).toBe('с чеками · сверено')
  expect(qualityView(r.quality)).toContain('До начала смены')
  expect(raw.totals.turnover.fact).toBe(1000)
  expect(r.totals.turnover).toEqual({plan:100000,fact:1200.5})
  expect(receiptOpening(r).totals.turnover.fact).toBe(1000)
  expect(reconcileReport(r).totals).toEqual(r.totals)
  expect(reconcileReport(r).quality.daySales).toBeUndefined()
})

test('При неполной сверке остаётся Итого, наличие чеков видно и без итогов',()=>{
  for(const change of [
    r=>r.totals.services.fact++,
    r=>r.employees[0].metrics.accessories.fact++,
    r=>r.employees[0].receipts[1].label='Чек ККМ без даты',
    r=>r.employees[0].receipts[1].label='Чек ККМ 03.12.2026',
    r=>r.employees[0].receipts[2].facts.base=12,
  ]) {
    const raw=source()
    change(raw)
    const result=reconcileReport(raw)
    expect(receiptStatus(result.quality)).toBe('с чеками · проверить')
    expect(result.totals.turnover.fact).toBe(1000)
    expect(result.salesDays).toBeUndefined()
  }
  expect(receiptStatus(reconcileReport({...source(),totals:null}).quality)).toBe('с чеками · нет итога')
})

test('Возврат с датой прошлого месяца не переносится в календарь текущего месяца', () => {
  const raw = source()
  const employee = raw.employees[0]
  const first = employee.receipts[0]
  employee.receipts[1].label = 'Чек ККМ Возврат от 30.11.2026'
  employee.receipts[1].facts.turnover = employee.receipts[1].facts.base = -5
  employee.metrics.turnover.fact = raw.totals.turnover.fact = first.facts.turnover-5
  employee.metrics.base.fact = raw.totals.base.fact = first.facts.base-5
  const stored = structuredClone(raw)
  const reconciled = reconcileReport(raw)
  expect(reconciled.totals.turnover.fact).toBe(995)
  expect(reconciled.salesDays).toBeUndefined()
  expect(raw).toEqual(stored)
})

function roundedExport(withDay = true) {
  const row = cells => Object.assign(Array(31).fill(''), cells).join('\t')
  const before = {6:'1000,45', 10:'799,74', 14:'100,60', 18:'100,11', 22:'90,11', 26:'10'}
  const seller = withDay ? {...before, 6:'1200,95', 10:'1000,24'} : before
  const text = [
    row({0:'Магазин А', 1:'Тест', 2:'Продавец', ...seller}),
    row({0:'Чек ККМ A от 01.12.2026', ...before}),
    ...(withDay ? [row({0:'Чек ККМ B от 02.12.2026', 6:'200,50', 10:'200,50'})] : []),
    row({0:'Итого', 5:'5000', 6:'1000', 10:'800', 14:'101', 18:'100', 22:'90', 26:'10'}),
  ].join('\n')
  return {...parseReport(text), date, updatedAt:date+'T12:00:00Z'}
}

test('Округлённое Итого на начало смены сверяется по колонкам, продажи дня учитываются один раз', () => {
  const raw = roundedExport()
  const saved = structuredClone(raw)
  const result = reconcileReport(raw)
  expect(result.quality).toMatchObject({state:'ready', rounded:true, sales:2, reported:1000, turnover:1200.95, daySales:200.5})
  expect(receiptStatus(result.quality)).toBe('с чеками · сверено')
  expect(result.totals.turnover).toEqual({plan:5000, fact:1200.95})
  expect(result.totals.accessories.fact).toBe(100.6)
  expect(receiptOpening(result).totals.turnover.fact).toBe(1000.45)
  expect(result.salesDays.map(row=>row.turnover)).toEqual([1000.45, 200.5])
  const view = qualityView(result.quality)
  expect(view).toContain('целых рублях')
  expect(view).toMatch(/1.000,45/)
  expect(view).toMatch(/1.200,95/)
  expect(reconcileReport(result).totals).toEqual(result.totals)
  expect(raw).toEqual(saved)
})

test('Округлённый итог за весь период не требует прибавлять чеки дня', () => {
  for (const withDay of [false, true]) {
    const raw = roundedExport(withDay)
    if (withDay) {
      raw.totals.turnover.fact = 1201
      raw.totals.base.fact = 1000
    }
    const result = reconcileReport(raw)
    expect(result.quality).toMatchObject({state:'ready', rounded:true, turnover:withDay ? 1200.95 : 1000.45})
    expect(result.quality.daySales).toBeUndefined()
    expect(qualityView(result.quality)).toContain('целых рублях')
    expect(qualityView(result.quality)).not.toContain('До начала смены')
  }
})

test('Не выбираем период наугад, когда оба среза округляются одинаково', () => {
  const raw = roundedExport()
  const person = raw.employees[0]
  person.receipts[1].facts.turnover = person.receipts[1].facts.base = 0.01
  person.metrics.turnover.fact = 1000.46
  person.metrics.base.fact = 799.75
  const result = reconcileReport(raw)
  expect(result.quality.state).toBe('incomplete')
  expect(result.totals).toEqual(raw.totals)
  expect(result.salesDays).toBeUndefined()
})

test('Даже при точном обороте проверяются округлённые категории и граница в 50 копеек', () => {
  const raw = roundedExport(false)
  for (const [k,v] of Object.entries({turnover:1000, base:799.5, accessories:100.5, services:100, serviceWork:90})) {
    raw.employees[0].receipts[0].facts[k] = v
    raw.employees[0].metrics[k].fact = v
  }
  const result = reconcileReport(raw)
  expect(result.quality).toMatchObject({state:'ready', rounded:true, reported:1000, turnover:1000})
  expect(result.totals.base.fact).toBe(799.5)
  raw.totals.base.fact = 799
  expect(reconcileReport(raw).quality.state).toBe('incomplete')
})

test('Округление итогов не маскирует неверные чеки, расхождения по сотрудникам и неполные данные', () => {
  for (const change of [
    r=>r.totals.turnover.fact = 1000.44,
    r=>r.totals.accessories.fact = 100,
    r=>r.totals.serviceWork.fact = null,
    r=>delete r.totals.insurance,
    r=>r.employees[0].metrics.base.fact += 0.01,
    r=>r.employees[0].receipts.pop(),
    r=>r.employees[0].receipts[0].label = 'Чек ККМ от 01.11.2026',
    r=>r.employees[0].receipts[1].label = 'Чек ККМ без даты',
    r=>{
      r.employees[0].receipts[0].facts.insurance += 0.01
      r.employees[0].metrics.insurance.fact += 0.01
    },
  ]) {
    const raw = roundedExport()
    change(raw)
    const result = reconcileReport(raw)
    expect(receiptStatus(result.quality)).toBe('с чеками · проверить')
    expect(result.totals).toEqual(raw.totals)
    expect(result.salesDays).toBeUndefined()
  }
})

test('Прогноз 1220 учитывает полные планы до последнего дня с продажами и отдельный план основы',()=>{
  const report=reconcileReport(source())
  const summary=progressSummary(report,date,null,.5,config)
  const target=100000*first+99000*second
  expect(summary.projected).toBeCloseTo(1200.5*100000/target,8)
  expect(summary.workbook.projections.base.projected).toBeCloseTo(85000*1000.5/(86000*first+84200*second),8)
  expect(series({summary,reportDate:date,trend:[]})[1].plan).toBeCloseTo(target,8)
  expect(series({summary,reportDate:date,trend:[]},'accessories').slice(0,2).map(p=>p.fact)).toEqual([100,100])
  expect(summary.workbook.trend[1].accessoriesPlan).toBeCloseTo(10000*first+9900*second,8)
  expect(summary.workbook.trend[1].services).toBe(100)
  const next=progressSummary(reconcileReport({...source(),totals:report.totals,date:'2026-12-03'}),date,null,1,config)
  expect(next.workbook.day).toBe(2)
  expect(next.projected).toBe(summary.projected)
})

test('Последний день забирает весь остаток, включая превышение, а первый следует E4',()=>{
  const firstDay=dailyPlan(config,'2026-12-01',null,null,[])
  expect(firstDay.values.base).toBeCloseTo(86000*first,8)
  const report={...reconcileReport(source()),date:'2026-12-30'}
  report.totals.turnover.fact=101000
  const last=dailyPlan(config,'2026-12-31',report,null,[])
  expect(last.share).toBe(1)
  expect(last.values).toMatchObject({turnover:-1000,base:83999.5,accessories:9900,serviceWork:3910,insurance:990,services:4900})
})
