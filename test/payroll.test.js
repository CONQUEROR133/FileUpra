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
db.close()
settings.shiftForecastKey = employeeKey(sellers[4][1])
const calculatePayroll = (report, schedule, date) => compute(report, schedule, date, settings)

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

  const legacy = { ...report, employees: report.employees.map(({ payroll, ...rest }) => rest) }
  assert.deepEqual(calculatePayroll(legacy, null, date), { rows: [], needsReport: true })
})
