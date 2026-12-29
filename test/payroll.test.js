import assert from 'node:assert/strict'
import { test } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { readPayrollSettings } from '../server/database.js'
import { employeeKey, parseReport } from '../src/model.js'
import { calculatePayroll as compute } from '../src/payroll.js'

function reportRow(fields) {
  const cells = Array(31).fill('')
  for (const [index, value] of Object.entries(fields)) cells[index] = value
  return cells
}

const supervisor = reportRow({ 0: 'Тестовый магазин', 1: 'Тестов Руководитель', 2: 'Управляющий', 28: 200, 29: 100, 30: 50 })
const sellers = Array.from({ length: 5 }, (_, index) => reportRow({
  0: 'Тестовый магазин', 1: `Тестов Продавец${index + 1}`, 2: 'Продавец', 3: 160, 4: 1,
  5: 1000000, 6: 800000, 7: 80, 8: 95,
  13: 2000, 14: 1800, 15: 90, 16: 75,
  17: 1000, 18: 800, 19: 80, 20: 90,
  28: '100,25', 29: 50, 30: 25,
}))
const total = reportRow({ 0: 'Итого', 3: 800, 5: 5000000, 6: 4000000, 7: 90, 13: 10000, 14: 9000, 15: 100, 17: 5000, 18: 4000, 19: 100 })
const compactTotal = [total[0], ...total.slice(3)]
const date = '2026-11-29'
const db = new DatabaseSync(':memory:')
db.exec(readFileSync(new URL('../server/payroll-schema.sql', import.meta.url), 'utf8'))
const settings = readPayrollSettings(db)
const north = readPayrollSettings(db, 'Магазин Архангельск')
assert.deepEqual(readPayrollSettings(db, 'Samsung Мурманск Молл'), settings)
db.close()
settings.shiftForecastKey = employeeKey(sellers[4][1])
const calculatePayroll = (report, schedule, date) => compute(report, schedule, date, settings)

test('Архангельск — границы грейдов управляющего и независимость региональных настроек', () => {
  assert.equal(north.region, 'Архангельск')
  assert.deepEqual(north.seller.bands, settings.seller.bands)
  assert.equal(north.seller.grades[0].amount, 25500)
  assert.equal(settings.seller.grades[0].amount, 30000)
  const report = parseReport([supervisor, ...sellers, total].map(row => row.join('\t')).join('\n'))
  report.storeRates.turnover = 100
  const plans = [5, 7.5, 10, 12.5, 15, 17.5, 20, 25, 30, 35]
  const amounts = [42500, 46750, 51000, 59500, 68000, 76500, 85000, 93500, 102000, 110500]
  for (const [i, plan] of plans.entries()) {
    for (const delta of [-1, 0, 1]) {
      report.totals.turnover.plan = plan * 1e6 + delta
      for (const k of ['turnover','accessories','services']) report.totals[k].fact = report.totals[k].plan
      const manager = compute(report, null, date, north).rows.at(-1)
      assert.equal(manager.actual.bonus, amounts[delta < 0 ? i - 1 : i] ?? 0)
    }
  }
})

test('Архангельск — прогноз от итоговой строки и полные пункты оборота', () => {
  const report = parseReport([supervisor, ...sellers, total].map(row => row.join('\t')).join('\n'))
  report.date = '2026-12-03'
  report.totals = {
    turnover: { plan: 20000000, fact: 1400000 },
    accessories: { plan: 2000000, fact: 80000 },
    services: { plan: 1000000, fact: 60000 },
  }
  report.storeRates = { turnover: 7, accessories: 4, services: 6 }
  const manager = () => compute(report, null, '2026-12-12', north).rows.at(-1)
  assert.equal(manager().actual.bonus, 0)
  assert.ok(Math.abs(manager().forecast.services - 60000 * 31 / 3 / 1000000) < 1e-10)
  assert.equal(manager().forecast.bonus.toFixed(2), '0.00')
  for (const [turnover, expected] of [[80.99, 0], [90, 20655], [95.99, 44752.5], [110, 75735]]) {
    report.storeRates = { turnover, accessories: 90, services: 90 }
    report.totals.turnover.fact = Math.round(turnover * 200000)
    report.totals.accessories.fact = 1800000
    report.totals.services.fact = 900000
    assert.ok(Math.abs(manager().actual.bonus - expected) < 1e-8)
  }
})

test('двум продавцам с одним именем соответствуют разные ключи и выплаты после перестановки строк', () => {
  const first = [...sellers[0]]
  const second = [...sellers[1]]
  first[1] = 'Первый Алексей'
  second[1] = 'Второй Алексей'
  second[28] = 900
  const payments = people => {
    const report = parseReport([supervisor, ...people, total].map(row => row.join('\t')).join('\n'))
    const { rows } = calculatePayroll(report, null, date)
    return new Map(rows.map(row => [row.key, { name: row.name, actual: row.payment.actual }]))
  }
  const original = payments([first, second])
  const reordered = payments([second, first])
  assert.deepEqual(original, reordered)
  const sellerA = original.get(`seller:${employeeKey(first[1])}`)
  const sellerB = original.get(`seller:${employeeKey(second[1])}`)
  assert.equal(sellerA.name, first[1])
  assert.equal(sellerB.name, second[1])
  assert.notEqual(sellerA.actual, sellerB.actual)
})

test('прогноз по сменам привязан к сотруднику и дате отчёта после перестановки строк', () => {
  const report = parseReport([supervisor, ...sellers.toReversed(), total].map(row => row.join('\t')).join('\n'))
  report.date = '2028-02-02'
  const schedule = { rows: [{ key: settings.shiftForecastKey, days: [8, 8, 8] }] }
  const result = calculatePayroll(report, schedule, '2028-02-20')
  assert.equal(result.rows[0].forecast.turnover, 2.4)
  assert.equal(result.rows[4].forecast.turnover, 0.95)
  const custom = { ...settings, manager: { ...settings.manager, grades: [{ minimum: 0, amount: 80000 }] } }
  for (const [percent, expected] of [[80, 0], [85, 12000], [90, 24000], [95, 52000], [100, 80000], [110, 88000]]) {
    report.storeRates.turnover = percent
    assert.ok(Math.abs(compute(report, schedule, date, custom).rows.at(-1).actual.bonus - expected) < 1e-8)
  }
})

test('прогноз управляющего ждёт первого прошедшего дня и учитывает високосный февраль', () => {
  const report = parseReport([supervisor, ...sellers, total].map(row => row.join('\t')).join('\n'))
  const first = calculatePayroll(report, null, '2028-02-01')
  const manager = first.rows.at(-1)
  assert.equal(first.needsReport, false)
  assert.equal(first.dayOne, true)
  assert.equal(manager.forecast.turnover, null)
  assert.equal(manager.payment.forecast, null)
  assert.equal(manager.payment.actual, 15350)
  assert.equal(first.rows[0].forecast.turnover, 0.95)
  const last = calculatePayroll(report, null, '2028-02-29')
  assert.equal(last.rows.at(-1).forecast.turnover, 4000000 / 28 * 29 / 5000000)
})

test('пустой факт не превращается в нулевой прогноз, а явный ноль даёт нулевую премию', () => {
  const fifth = [...sellers[4]]
  const days = [8, 8]
  const schedule = { rows: [{ key: employeeKey(fifth[1]), days }] }
  for (const [cell, expected] of [['', null], ['0', 0]]) {
    fifth[6] = cell
    const report = parseReport([supervisor, ...sellers.slice(0, 4), fifth, total].map(row => row.join('\t')).join('\n'))
    const payroll = calculatePayroll(report, schedule, '2028-02-02')
    assert.equal(payroll.rows[4].forecast.turnover, expected)
    assert.equal(payroll.rows[4].forecast.bonus, expected)
    assert.equal(payroll.needsSchedule, false)
    assert.equal(payroll.needsReport, expected === null)
  }
})

test('рассчитывает факт, прогноз и выплаты по полному отчёту со сдвинутой итоговой строкой', () => {
  const report = parseReport([supervisor, ...sellers, compactTotal].map(row => `| ${row.join(' | ')} |`).join('\n'))
  const days = Array(30).fill('')
  days[14] = 8
  days[20] = 8
  days[29] = 8
  const schedule = { rows: [{ key: employeeKey('Тестов Продавец5'), days }] }
  const payroll = calculatePayroll(report, schedule, date)
  const [first,,,, fifth, manager] = payroll.rows

  assert.equal(payroll.rows.length, 6)
  assert.equal(payroll.needsReport, false)
  assert.equal(payroll.needsSchedule, false)
  assert.deepEqual(first.actual, { turnover: 0.8, accessories: 0.9, services: 0.8, bonus: 10800 })
  assert.deepEqual(first.payment, { regular: 100.25, overtime: 50, holiday: 25, total: 175.25, actual: 10975.25, forecast: 17387.75 })
  assert.equal(first.forecast.turnover, 0.95)
  assert.equal(fifth.forecast.turnover, 1.2)
  assert.equal(fifth.forecast.accessories, 1.35)
  assert.equal(manager.actual.bonus, 15000)
  assert.equal(manager.payment.actual, 15350)
  assert.equal(manager.forecast.turnover, (4000000 / 28 * 30) / 5000000)
})

test('различает старый отчёт и отсутствие графика для прогноза пятой строки', () => {
  const report = parseReport([supervisor, ...sellers, total].map(row => row.join('\t')).join('\n'))
  const withoutSchedule = calculatePayroll(report, null, date)
  assert.equal(withoutSchedule.needsReport, false)
  assert.equal(withoutSchedule.needsSchedule, true)
  assert.equal(withoutSchedule.rows[4].actual.bonus, 10800)
  assert.equal(withoutSchedule.rows[4].forecast.bonus, null)

  const legacy = structuredClone(report)
  for (const employee of legacy.employees) delete employee.payroll
  assert.deepEqual(calculatePayroll(legacy, null, date), { rows: [], needsReport: true })
})

test('1С — выплаты с доплатой, прогноз и нулевой прогноз управляющего по итогу', () => {
  const header = reportRow({0:'Магазин',1:'Продавец',25:'Страховки'})
  const sub = reportRow({5:'Персональный план',6:'Факт продаж',34:'Премия прогноз',35:'Сумма премии база'})
  const boss = reportRow({0:'Магазин Архангельск',1:'Упр',2:'Управляющий',29:50000,35:85000,36:50000})
  const person = reportRow({0:boss[0],1:'Тест',2:'Продавец',29:9900.5,30:500.5,34:60000.25,35:90000,36:9400})
  const receipt = reportRow({0:'Реализация товаров и услуг 1'})
  const sum = reportRow({0:'Итого',5:20000000,6:5000000,7:25,8:77.2,13:2000000,14:500000,15:25,16:65,17:1000000,18:100000,19:10})
  const r = parseReport([header,sub,boss,person,receipt,sum].map(row=>row.join('\t')).join('\n'))
  const [seller, manager] = compute(r,null,'2026-12-11',north).rows
  assert.equal(seller.actual.bonus,500.5)
  assert.equal(seller.forecast.bonus,60000.25)
  assert.equal(seller.payment.actual,9900.5)
  assert.equal(seller.payment.forecast.toFixed(2),'69400.25')
  assert.equal(manager.forecast.bonus,0)
  assert.equal(manager.payment.actual,50000)
})

test('Короткая 1С — без премии и с её прогнозом, без вымышленной разбивки',()=>{
  const short = fields=>reportRow(fields).slice(0,23).join('\t')
  const shop = 'Тест Архангельск'
  const report = parseReport([
    short({0:shop,1:'Руководитель',2:'Управляющий',21:30000}),
    short({0:shop,1:'Сотрудник',2:'Продавец',3:160,4:1,5:1000000,6:800000,7:80,8:95,
      13:2000,14:1800,15:90,16:75,17:1000,18:800,19:80,20:90,21:'12345,67',22:'1234,56'}),
    short({0:shop,1:'Второй',2:'Продавец',3:160,4:1,5:9000000,6:1200000}),
    short({0:'Итого',5:10000000,6:2000000,7:20,8:90,15:50,16:90,19:50,20:80}),
  ].join('\n'))
  const calculate = ()=>compute(report,null,'2026-12-12',north).rows
  const [seller,,manager] = calculate()
  assert.equal(seller.payment.actual,12345.67)
  assert.equal(seller.payment.total,11111.11)
  assert.equal(seller.payment.regular,null)
  assert.equal(seller.payment.overtime,null)
  assert.equal(seller.payment.holiday,null)
  assert.ok(Number.isFinite(seller.forecast.bonus))
  // The forecast says 75% for accessories, but 90% is already booked.
  assert.equal(seller.forecast.bonus,66061.2)
  assert.equal(seller.payment.forecast,77172.31)
  assert.equal(manager.actual.bonus,0)
  assert.equal(manager.payment.total,30000)
  assert.equal(manager.payment.forecast,30000+manager.forecast.bonus)
  const pay=report.employees[1].payroll
  pay.bonus=0
  assert.equal(calculate()[0].payment.total,12345.67)
  pay.bonus=13000
  assert.equal(calculate()[0].payment.total,null)
  pay.bonus=null
  assert.equal(calculate()[0].payment.total,null)
  pay.total=null
  assert.equal(calculate()[0].payment.forecast,null)
})

test('Короткая 1С отличает некорректную сумму выплаты от пустой ячейки и нуля', () => {
  const short = fields => reportRow({ 0:'Магазин', 1:'Тест', 2:'Продавец', ...fields }).slice(0, 23).join('\t')
  for (const column of [21, 22]) {
    assert.throws(() => parseReport(short({ [column]:'ошибка' })), new RegExp(`Строка 1, столбец ${column + 1}\\.`))
  }
  const { payroll } = parseReport(short({ 21:'', 22:'0 руб.' })).employees[0]
  assert.equal(payroll.total, null)
  assert.equal(payroll.bonus, 0)
})

test('Старые 31-колоночные выгрузки проверяют денежные поля по своему формату', () => {
  const detailedHeader = reportRow({ 0:'Магазин', 1:'Продавец', 25:'Страховки' })
  for (const column of [28, 29, 30]) {
    const invalid = Object.assign([...sellers[0]], { [column]:'ошибка' })
    assert.throws(() => parseReport(invalid.join('\t')), new RegExp(`Строка 1, столбец ${column + 1}\\.`))
    if (column === 28) continue
    const input = [detailedHeader, invalid].map(row => ['', ...row].join('\t')).join('\n')
    assert.throws(() => parseReport(input), new RegExp(`Строка 2, столбец ${column + 2}\\.`))
  }
  const legacy = Object.assign([...sellers[0]], { 28:'', 29:0, 30:'−1,5' })
  assert.deepEqual(parseReport(legacy.join('\t')).employees[0].payroll.hours, [null, 0, -1.5])
  const detailed = [detailedHeader, legacy].map(row => row.join('\t')).join('\n')
  const { payroll } = parseReport(detailed).employees[0]
  assert.equal(payroll.total, 0)
  assert.equal(payroll.bonus, -1.5)
  assert.deepEqual(payroll.hours, [])
})

test('Полная 1С — приоритет фактических начислений и исходного итога',()=>{
  const report=parseReport([supervisor,sellers[0],total].map(row=>row.join('\t')).join('\n'))
  Object.assign(report.employees[1].payroll,{total:9000,bonus:1000,forecastBonus:0})
  const pay=calculatePayroll(report,null,date).rows[0].payment
  assert.equal(pay.total,175.25)
  assert.equal(pay.actual,9000)
  assert.equal(pay.forecast,175.25)
})
