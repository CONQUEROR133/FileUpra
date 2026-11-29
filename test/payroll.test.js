import assert from 'node:assert/strict'
import test from 'node:test'
import { employeeKey, parseReport } from '../src/model.js'
import { calculatePayroll } from '../src/payroll.js'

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
