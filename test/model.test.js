import assert from 'node:assert/strict'
import { test } from 'vitest'
import { dailyPlan, progressSummary, calculateGoals, daysInMonth, employeeKey, parseReport, parseShift, validDate } from '../src/model.js'

function clipboardRow(store, name, role, amounts) {
  const columns = Array(48).fill('')
  columns[0] = store
  columns[1] = name
  columns[2] = role
  columns[3] = '176'
  columns[4] = '0,80'
  columns[5] = amounts[0]
  columns[6] = amounts[1]
  columns[9] = '1 111,11'
  columns[10] = '999,99'
  columns[13] = amounts[2]
  columns[14] = amounts[3]
  columns[17] = amounts[4]
  columns[18] = amounts[5]
  columns[47] = '9999'
  return columns.join('\t')
}

const sellerName = 'Тестов Алёна Ивановна'
const seller = clipboardRow('Магазин А', sellerName, 'Старший продавец', [
  '1 200,00', '1\u00a0360', '200,03', '139,14', '100', '99',
])
const supervisor = clipboardRow('Магазин А', 'Тестов Иван Сергеевич', 'Управляющий', [0, 0, 0, 0, 0, 0])
const totals = clipboardRow('Итого', '', '', [2000, 1500, 400, 300, 220, 200])

function scheduleFor(month, entries) {
  const days = Array(daysInMonth(month)).fill('')
  for (const [day, value] of entries) days[day - 1] = parseShift(value)
  return { rows: [{ key: employeeKey(sellerName), days }] }
}

test('разбирает строки программы без заголовков и сохраняет отдельное Итого', () => {
  const report = parseReport(`${supervisor}\r\n${seller}\r\n${totals}\r\n`)

  assert.equal(report.store, 'Магазин А')
  assert.equal(report.employees.length, 2)
  assert.equal(report.employees[0].manager, true)
  assert.deepEqual(report.employees[1].metrics, {
    turnover: { plan: 1200, fact: 1360 },
    accessories: { plan: 200.03, fact: 139.14 },
    services: { plan: 100, fact: 99 },
  })
  assert.deepEqual(report.totals, {
    turnover: { plan: 2000, fact: 1500 },
    accessories: { plan: 400, fact: 300 },
    services: { plan: 220, fact: 200 },
  })
  assert.equal(parseReport(seller).totals, null)
})

test('разбирает отчёт целиком с заголовками, несколькими продавцами и сдвинутым Итого', () => {
  const header = ['Магазин', 'Продавец', 'Категория должности', 'Часы план', 'Коэфф.плана', 'Общий план']
  const subheader = ['Персональный   план', 'Факт   продаж', 'Выполнение']
  const secondSeller = clipboardRow('Магазин А', 'Тестов Павел Иванович', 'Продавец', [800, 600, 200, 160, 120, 101]).split('\t')
  secondSeller[9] = '########'
  const alignedTotal = totals.split('\t')
  alignedTotal[3] = '744'
  alignedTotal[4] = '\u00a0'
  alignedTotal[9] = '########'
  const compactTotal = [alignedTotal[0], ...alignedTotal.slice(3)]
  const people = [supervisor.split('\t'), seller.split('\t'), secondSeller]
  const blank = Array(48).fill('\u00a0')
  const markdown = [header, header.map(() => '---'), subheader, ...people, blank, compactTotal]
    .map(row => `| ${row.join(' | ')} |`).join('\n')
  const spreadsheet = [header, Array(5).fill('').concat(subheader), ...people, blank, alignedTotal]
    .map(row => row.join('\t')).join('\r\n')
  const compactSpreadsheet = [...people, compactTotal].map(row => row.join('\t')).join('\r\n')

  for (const clipboard of [markdown, spreadsheet, compactSpreadsheet]) {
    const report = parseReport(clipboard)
    assert.equal(report.employees.filter(employee => !employee.manager).length, 2)
    assert.deepEqual(report.totals, {
      turnover: { plan: 2000, fact: 1500 },
      accessories: { plan: 400, fact: 300 },
      services: { plan: 220, fact: 200 },
    })
    assert.deepEqual(report.employees[2].metrics.services, { plan: 120, fact: 101 })
  }
})

test('различает отрицательный факт, пустую ячейку и нулевые продажи', () => {
  const report = parseReport(clipboardRow('Магазин А', sellerName, 'Продавец', [
    '3\u202f500,50 ₽', '−50,01', '200', '', '100', '0 руб.',
  ]))

  assert.deepEqual(report.employees[0].metrics, {
    turnover: { plan: 3500.5, fact: -50.01 },
    accessories: { plan: 200, fact: null },
    services: { plan: 100, fact: 0 },
  })
  const balances = calculateGoals(report, null, '2026-02-01').balances.employees[0].values
  assert.equal(balances.accessories, null)
  assert.equal(balances.services, 100)
})

test('вставка из 1С сохраняет разбивку и чеки за каждым продавцом отдельно от итогов', () => {
  const row = fields => Object.assign(Array(31).fill(''), fields)
  const header = row({ 0: 'Магазин', 1: 'Продавец', 21: 'Услуги', 25: 'Страховки', 29: 'Итого', 30: 'Премия итог' })
  const sellerRow = row({ 0: 'Магазин А', 1: sellerName, 2: 'Продавец', 6: '950', 10: '750',
    21: '500', 22: '150', 23: '30', 24: '75', 25: '250', 26: '50', 29: '600', 30: '45' })
  const check = row({ 0: 'Чек ККМ А001 от 02.12.2026 10:11:12', 6: '300', 10: '250', 18: '50', 22: '0', 26: '50' })
  const total = row({ 0: 'Итого', 6: '1100', 22: '150', 26: '50' })
  const second = [...sellerRow]
  second[1] = 'Другой продавец'
  const tsv = rows => rows.map(cells => ['', ...cells].join('\t')).join('\r\n')
  const rows = [header, sellerRow, check, second, check, total]
  for (const text of [tsv(rows), tsv(rows.slice(1))]) {
    const report = parseReport(text)
    assert.equal(report.employees.length, 2)
    for (const person of report.employees) {
      assert.deepEqual(person.receipts, [{ label: check[0], facts: {
        turnover: 300, base: 250, accessories: null, services: 50, serviceWork: 0, insurance: 50,
      } }])
      assert.deepEqual(person.metrics.serviceWork, { plan: 500, fact: 150 })
      assert.equal(person.payroll.actual.serviceWork, 30)
      assert.equal(person.payroll.forecast.serviceWork, 75)
      assert.equal(person.payroll.total, 600)
      assert.equal(person.payroll.bonus, 45)
      assert.deepEqual(person.payroll.hours, [])
    }
    assert.equal(report.totals.turnover.fact, 1100)
    assert.equal(report.totals.insurance.fact, 50)
  }
  assert.throws(() => parseReport(tsv([header, check, sellerRow])), /чек вместе со строкой сотрудника/)
  assert.throws(() => parseReport(tsv([header, sellerRow, total, check])), /чек вместе со строкой сотрудника/)
})

test('останавливает сохранение обрезанной, дублированной или ошибочной строки', () => {
  assert.throws(() => parseReport(seller.split('\t').slice(0, 18).join('\t')), /Строка 1.*целиком/)
  assert.throws(() => parseReport(`${seller}\n${seller.replace('Алёна', 'АЛЕНА')}`), /встречается дважды/)
  assert.throws(() => parseReport(clipboardRow('Магазин А', sellerName, 'Продавец', [
    'не число', 40, 200, 180, 100, 98,
  ])), /Строка 1, столбец 6/)
})

test('цели сотрудника не включают нулевые часы и учитывают дробную смену', () => {
  const report = parseReport(`${supervisor}\n${seller}`)
  const schedule = scheduleFor('2026-11', [[2, 8], [28, 10], [29, '0,0'], [30, '8,5']])
  const result = calculateGoals(report, schedule, '2026-11-29')

  assert.equal(result.employees.length, 1)
  const goal = result.employees[0]
  assert.equal(goal.status, 'ready')
  assert.equal(goal.shiftToday, false)
  assert.equal(goal.remaining, 1)
  assert.equal(goal.values.turnover, -160)
  assert.equal(goal.values.turnover120, 80)
  assert.ok(Math.abs(goal.values.accessories - 60.89) < 1e-10)
  assert.equal(goal.values.services, 1)
  assert.equal(result.store, null)
})

test('различает отсутствие графика и отсутствие оставшихся смен', () => {
  const report = parseReport(seller)
  const absent = calculateGoals(report, null, '2026-11-29').employees[0]
  const off = scheduleFor('2026-11', [[28, 10], [29, 'О'], [30, 'Б']])
  const noShifts = calculateGoals(report, off, '2026-11-29').employees[0]

  assert.deepEqual(absent, { name: sellerName, shiftToday: null, remaining: null, status: 'missing-schedule', values: null })
  assert.deepEqual(noShifts, { name: sellerName, shiftToday: false, remaining: 0, status: 'no-shifts', values: null })
  assert.equal(parseShift('!'), '!')
})

test('смена 10М сохраняет отметку и учитывается при расчёте целей', () => {
  const schedule = scheduleFor('2026-12', [[30, '10м'], [31, 8]])
  assert.equal(schedule.rows[0].days[29], '10М')
  const goal = calculateGoals(parseReport(seller), schedule, '2026-12-30').employees[0]
  assert.equal(goal.shiftToday, true)
  assert.equal(goal.remaining, 2)
})

test('сохранённый график определяет состав целей и после полного сброса', () => {
  const secondSeller = clipboardRow('Магазин А', 'Тестов Павел Иванович', 'Продавец', [800, 600, 200, 160, 120, 101])
  const report = parseReport(`${seller}\n${secondSeller}\n${totals}`)
  const schedule = scheduleFor('2026-11', [[29, 8]])

  const beforeSave = calculateGoals(report, { rows: [], revision: 0 }, '2026-11-29')
  assert.deepEqual(beforeSave.employees.map(row => row.status), ['missing-schedule', 'missing-schedule'])

  const afterRemoval = calculateGoals(report, { ...schedule, revision: 2 }, '2026-11-29')
  assert.deepEqual(afterRemoval.employees.map(row => row.name), [sellerName])

  const afterReset = calculateGoals(report, { rows: [], revision: 3 }, '2026-11-29')
  assert.deepEqual(afterReset.employees, [])
  assert.deepEqual(afterReset.store, afterRemoval.store)
})

test('цели магазина делят отдельную строку Итого на календарные дни', () => {
  const report = parseReport(`${seller}\n${totals}`)
  const result = calculateGoals(report, null, '2026-11-29')
  assert.deepEqual(result.store, {
    remainingDays: 2,
    values: { turnover: 250, accessories: 50, services: 10, turnover120: 450 },
  })
})

test('месячный остаток использует весь отчёт и отдельное Итого независимо от смен', () => {
  const report = parseReport([supervisor, seller, totals].join('\n'))
  const emptySchedule = { revision: 2, rows: [] }
  const balances = calculateGoals(report, emptySchedule, '2026-11-01').balances
  assert.deepEqual(balances.employees.map(row => row.name), [sellerName])
  const values = balances.employees[0].values
  assert.equal(values.turnover, -160)
  assert.equal(values.turnover120, 80)
  assert.ok(Math.abs(values.accessories - 60.89) < 1e-9)
  assert.equal(values.services, 1)
  assert.deepEqual(balances.store, { turnover: 500, accessories: 100, services: 20, turnover120: 900 })
  assert.deepEqual(calculateGoals(report, null, '2026-11-30').balances, balances)
  assert.equal(calculateGoals(parseReport(seller), null, '2026-11-30').balances.store, null)
})

test('считает оставшиеся дни в пределах выбранного месяца, включая сегодняшний', () => {
  const report = parseReport(`${seller}\n${totals}`)
  const schedule = scheduleFor('2026-02', [[1, 9], [7, 9]])
  const first = calculateGoals(report, schedule, '2026-02-01')

  assert.equal(first.dayOne, true)
  assert.deepEqual(first.employees[0], { name: sellerName, shiftToday: true, remaining: null, status: 'day-one', values: null })
  assert.equal(first.store.remainingDays, 28)
  assert.equal(first.store.values.turnover, 500 / 28)

  const sameLength = calculateGoals(report, null, '2026-08-01')
  assert.equal(sameLength.store.remainingDays, 31)
  assert.equal(calculateGoals(report, null, '2027-01-01').store.remainingDays, 31)
  assert.equal(calculateGoals(report, null, '2028-02-01').store.remainingDays, 29)
  const leapYear = calculateGoals(report, null, '2028-02-29')
  assert.equal(leapYear.store.remainingDays, 1)
  assert.equal(validDate('2026-02-29'), false)
})

test('веса 12 декабря 2026 применяются к остатку всех целей и не меняют баланс', () => {
  const store = clipboardRow('Итого', '', '', [20000000,5000000,2000000,500000,1000000,100000])
  const report = parseReport([seller,store].join('\n'))
  const r = calculateGoals(report, null, '2026-12-12')
  assert.deepEqual(Object.values(r.store.values).map(v=>v.toFixed(2)), ['781583.24','78158.32','46894.99','990005.44'])
  assert.equal(r.balances.store.turnover,15000000)
  assert.equal(r.employees[0].status,'missing-schedule')
  for (const month of ['2025-12','2027-01','2027-12']) {
    const other = calculateGoals(report,null,month+'-12')
    assert.equal(other.store.values.turnover,15000000/20)
    assert.equal(other.dayWeight,undefined)
  }
})

test('декабрь — только свои смены, включая 10М, в последнюю смену весь остаток', () => {
  const report = parseReport([seller,totals].join('\n'))
  const schedule = scheduleFor('2026-12',[[1,8],[12,'10М'],[13,'!'],[14,0],[31,8]])
  const goal = d => calculateGoals(report,schedule,'2026-12-'+String(d).padStart(2,'0'))
  assert.equal(goal(1).employees[0].remaining,3)
  const person=goal(12).employees[0]
  assert.equal(person.remaining,2)
  assert.ok(Math.abs(person.values.turnover - (-160 * 0.041060813506289595 / (0.041060813506289595 + 0.0609911961283753))) < 1e-10)
  assert.equal(goal(13).employees[0].values,null)
  assert.equal(goal(14).employees[0].values,null)
  assert.deepEqual(goal(31).employees[0].values,goal(31).balances.employees[0].values)
  assert.deepEqual(goal(31).store.values,goal(31).balances.store)
  let sum = 0
  for (let i=1;i<=31;i++) {
    const result = goal(i)
    sum += result.dayWeight
    assert.ok(Math.abs(result.store.values.turnover - 500 * result.dayWeight)<1e-9)
    report.totals.turnover.fact += result.store.values.turnover
  }
  assert.ok(Math.abs(sum-1)<1e-12)
  assert.ok(Math.abs(report.totals.turnover.fact-2000)<1e-9)
})

test('прогноз по весам использует дату отчёта, а не день просмотра', () => {
  const report = {...parseReport([seller,totals].join('\n')),date:'2026-12-11'}
  const summary = progressSummary(report,'2026-12-12')
  assert.ok(Math.abs(summary.share-0.2119685139106823)<1e-12)
  assert.ok(Math.abs(summary.weighted-75/summary.share)<1e-9)
  assert.equal(summary.stale,false)
  assert.equal(progressSummary(report,'2026-12-13').stale,true)
  assert.equal(progressSummary({...report,date:'2027-01-11'},'2027-01-12').weighted,null)
})

test('план дня по книге — вес от остатка и часы продавцов без управляющего',()=>{
  const cfg={month:'2026-12',plan:100000,rates:{accessories:.1,serviceWork:.04,insurance:.01},
    days:[{turnover:10000,accessories:900,base:8500,serviceWork:500,insurance:100}]}
  const team=[{key:'a'},{key:'b'},{key:'c'},{key:'d',manager:true}]
  const schedule={rows:team.map(({key},i)=>({key,days:['',[8,'10М','!',8][i]]}))}
  const r=dailyPlan(cfg,'2026-12-02',null,schedule,team)
  assert.equal(r.totalHours,18)
  assert.ok(Math.abs(r.share-0.011162032763837624/(1-0.01939291415813341))<1e-14)
  assert.equal(r.values.turnover,90000*r.share)
  assert.equal(r.values.accessories,9100*r.share)
  assert.equal(r.values.serviceWork,3500*r.share)
  assert.equal(r.values.insurance,900*r.share)
  assert.equal(r.team[0].target,8*r.hourly)
  assert.equal(r.team[1].target,10*r.hourly)
  assert.equal(r.team[2].target,null)
  assert.equal(dailyPlan(cfg,'2027-01-02',null,schedule,team),null)
  const report={date:'2026-12-02',totals:{turnover:{plan:100000,fact:25000}}}
  const next=dailyPlan(cfg,'2026-12-03',report,null,team)
  assert.equal(next.values.turnover,75000*next.share)
  assert.equal(next.hourly,null)
  assert.equal(dailyPlan(cfg,'2026-12-02',report,schedule,team).values.turnover,r.values.turnover)
})
