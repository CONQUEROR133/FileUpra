import { describe, expect, it } from 'vitest'
import { monthlyAnalytics } from '../server/analytics.js'
import { fields } from '../src/sales-analysis.js'
import { reconcileReport } from '../src/model.js'

const padded = n => String(n).padStart(2, '0')
const facts = (base, accessories = 0, serviceWork = 0, insurance = 0) => ({
  base, accessories, serviceWork, insurance,
  services: serviceWork + insurance, turnover: base + accessories + serviceWork + insurance,
})
const receipt = (day, amounts, hour = 15, id = 'a') => ({
  label: `Чек ККМ private-doc-${id} от ${padded(day)}.02.2026${hour == null ? '' : ' ' + hour + ':15:00'}`,
  facts: amounts,
})
const metrics = receipts => Object.fromEntries(fields.map(key => [key, {
  plan: 150000, fact: receipts.reduce((sum, item) => sum + item.facts[key], 0),
}]))
function report(day, entries, { store = 'Магазин', hour = 22, revision = 1 } = {}) {
  const date = '2026-02-' + padded(day)
  const employees = entries.map((receipts, i) => ({
    key: 'seller' + i, name: 'Private Person ' + i, receipts, metrics: metrics(receipts),
    payroll: { bonus: 9999 },
  }))
  return { date, store, employees, revision, totals: metrics(entries.flat()), updatedAt: date + 'T' + hour + ':00:00+03:00' }
}
const schedule = { rows: [{ key: 'seller0', days: Array(28).fill('10М') }] }
const read = (...rows) => monthlyAnalytics(rows, reconcileReport, schedule)
const daily = count => Array.from({ length: count }, (_, i) => receipt(i + 1, facts(100), 11))

describe('Сводная аналитика магазина', () => {
  it('объединяет части документа до оценки покупки, сохраняет границы цен и не раскрывает детали', () => {
    const first = [
      receipt(1, facts(30000)), receipt(2, facts(60000, 0, 900)), receipt(3, facts(100000)),
      receipt(4, facts(29999, 500)), receipt(5, facts(0, 10000, 300)),
    ]
    const part = receipt(1, facts(0, 300, 200, 80))
    part.label = part.label.toUpperCase().replaceAll(' ', '   ')
    const result = read(report(5, [first, [part]]))
    expect(result.month).toMatchObject({
      count: 5, turnover: 232279, median: 30580, hours: null,
      core: { count: 4, accessories: 2, services: 2, both: 1, bare: 1 },
      withCore: { accessories: 800, services: 1180 }, withoutCore: { accessories: 10000, services: 300 },
      large: { count: 1, amount: 10000 },
    })
    expect(result.month.bands.map(b => b.count)).toEqual([1, 1, 1, 1])
    expect(result.month.bands.map(b => b.bare)).toEqual([0, 0, 0, 1])
    expect(result.basket).toEqual({ accessories: 400, services: 590, combined: 580 })
    expect(JSON.stringify(result)).not.toMatch(/Private Person|private-doc|seller0|payroll|receipts|employees|updatedAt/iu)
  })

  it('берёт только последнее сверенное состояние того же магазина, сохраняя предупреждение об отставании', () => {
    const misleading = report(25, [daily(25)])
    misleading.totals.turnover.fact += 0.48
    const other = report(24, [daily(24)], { store: 'Другой магазин' })
    const last = report(22, [daily(22)], { hour: 19, revision: 3 })
    const older = report(20, [daily(20)])
    const result = read(misleading, other, last, older)
    expect(result).toMatchObject({ state: 'ready', latest: misleading.date, date: last.date, revision: 3,
      month: { end: 21, count: 21, turnover: 2100, hours: 210 }, plan: { hours: 70, days: 7 } })
    expect(result.weeks.map(w => [w.start, w.end, w.count])).toEqual([[15, 21, 7], [8, 14, 7], [1, 7, 7]])
    expect(read(misleading, other)).toMatchObject({ state: 'incomplete', latest: misleading.date })
  })

  it('сверяет срез Итого на начало смены и не прибавляет незавершённый день', () => {
    const data = report(16, [daily(16)], { hour: 18 })
    data.totals = metrics(daily(15))
    expect(read(data)).toMatchObject({ state: 'ready', month: { end: 15, count: 15, turnover: 1500 } })
    expect(read(data).weeks.map(w => [w.start, w.end])).toEqual([[9, 15], [2, 8]])
  })

  it('использует новый сверенный отчёт с целыми итогами и сохраняет копейки закрытых дней', () => {
    const previous = report(10, [daily(10)])
    const closed = [...daily(14), receipt(15, facts(99.87, 0, 0.65))]
    const latest = report(16, [[...closed, receipt(16, facts(77))]], {hour:18})
    latest.totals = metrics(closed)
    for (const value of Object.values(latest.totals)) value.fact = Math.round(value.fact)
    expect(read(latest, previous)).toMatchObject({
      state:'ready', date:latest.date, month:{end:15, count:15, turnover:1500.52},
    })
    latest.totals.serviceWork.fact = 0
    expect(read(latest, previous).date).toBe(previous.date)
  })

  it('не заменяет отсутствующие чеки и неверные даты нулевой аналитикой', () => {
    const bad = report(3, [[receipt(4, facts(400))]])
    expect(read(bad).state).toBe('incomplete')
    const noDetail = report(2, [daily(2)])
    delete noDetail.employees[0].receipts
    expect(read(noDetail).state).toBe('incomplete')
    expect(read(report(1, [daily(1)], { hour: 14 })).state).toBe('partial')
    expect(read().state).toBe('empty')
    const mismatch = report(1, [daily(1)])
    mismatch.employees[0].metrics.turnover.fact++
    expect(read(mismatch).state).toBe('incomplete')
  })

  it('учитывает возвраты в остатке плана, исключая их из положительных чеков', () => {
    const rows = [receipt(1, facts(100, 25)), receipt(2, facts(-50)), receipt(3, facts(0))]
    const result = read(report(3, [rows]))
    expect(result.excluded).toBe(2)
    expect(result.month).toMatchObject({ turnover: 125, count: 1, median: 125 })
    expect(result.plan.targets.find(t => t.key === 'turnover')).toMatchObject({ average: 125, fact: 75, count: 1 })
    expect(result.plan.targets.find(t => t.key === 'services').average).toBeNull()
    expect(result.basket.services).toBeNull()
    expect(result.weeks).toEqual([])
    expect(result.errors.reason).toBe('short')
  })

  it('считает интервалы по времени оформления и не относит чек без времени к полуночи', () => {
    const rows = [9, 10, 13, 16, 19, 21, null].map((h, i) => receipt(i + 1, facts(0, 10), h))
    const result = read(report(7, [rows]))
    expect(result.time.groups.map(g => g.count)).toEqual([1, 1, 1, 1, 2])
    expect(result.time.missing).toBe(1)
    expect(result.month.core.count).toBe(0)
    expect(result.basket).toEqual({ accessories: null, services: null, combined: 0 })
  })

  it('проверяет прогноз на следующих семи днях без использования будущих продаж и поздних чеков', () => {
    const rows = daily(21)
    for (let d = 1; d <= 21; d++) rows.push(receipt(d, facts(d > 14 ? 200 : 100), 18, 'late'))
    rows.push(receipt(20, facts(10000), 21, 'after'))
    const result = read(report(21, [rows]))
    const forecast = result.errors.entries.find(row => row.hour === 16)
    expect(forecast.historic).toBeCloseTo(1 / 3)
    expect(forecast.linear).toBeCloseTo((300 - 100 * 11 / 6) / 300)
    expect(forecast.wins).toBe(7)
    rows.push(receipt(20, facts(15), null, 'unknown'))
    expect(read(report(21, [rows])).errors.reason).toBe('incomplete')
  })
})
