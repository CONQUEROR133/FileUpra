import { fields, receiptQuality } from './sales-analysis.js'
import { validDate } from './calendar.js'

export { daysInMonth, validDate, validMonth } from './calendar.js'

export const targets = [
  { key: 'turnover', label: 'Оборот', level: '100%' },
  { key: 'accessories', label: 'Аксессуары', level: '100%' },
  { key: 'services', label: 'Сервисы', level: '100%' },
  { key: 'turnover120', label: 'Оборот', level: '120%' },
]

const legacyColumns = { turnover: 5, accessories: 13, services: 17 }
const summaryColumns = { turnover: 5, base: 9, accessories: 13, services: 17 }
const detailedColumns = { ...summaryColumns, serviceWork: 21, insurance: 25 }
const receiptLabel = /^(?:чек\s+ккм|реализация товаров и услуг)\s+/iu
const decimal = /^[+−-]?\d+(?:[,.]\d+)?$/
const storeCalendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow', dateStyle: 'short' })

export function today() {
  return storeCalendar.format(new Date())
}

export function monthProgress(date) {
  const current = new Date(`${date}T00:00:00Z`)
  const year = current.getUTCFullYear()
  const month = current.getUTCMonth()
  const start = Date.UTC(year, month, 1)
  const next = Date.UTC(year, month + 1, 1)
  const dayMs = 86_400_000
  return { elapsed: (current - start) / dayMs, remaining: (next - current) / dayMs, length: (next - start) / dayMs }
}

export function cleanText(text) {
  return text.trim().replace(/\s+/gu, ' ')
}

export function employeeKey(name) {
  return cleanText(name).toLocaleLowerCase('ru').replaceAll('ё', 'е')
}

function reportNumber(cell) {
  if (cell === undefined) return null
  const value = cell.trim().replace(/\s/gu, '').replace(/(?:₽|руб\.?)$/iu, '')
  if (value === '') return null

  const number = Number(value.replace(',', '.').replace('−', '-'))
  return decimal.test(value) && Number.isFinite(number) ? number : null
}

function amount(cell, row, column) {
  if (cell?.trim() === '') return null
  const number = reportNumber(cell)
  if (number === null) {
    throw new Error(`Строка ${row}, столбец ${column}. Ожидалось число в плане или факте.`)
  }
  return number
}

function metrics(cells, row, offset, columns) {
  if (cells.length < Math.max(...Object.values(columns)) + 2 + offset) {
    throw new Error(`Строка ${row}. Скопируйте строку из программы целиком, включая колонки сервисов.`)
  }
  return Object.fromEntries(Object.entries(columns).map(([key, plan]) => [key, {
    plan: amount(cells[plan + offset], row, plan + offset + 1),
    fact: amount(cells[plan + offset + 1], row, plan + offset + 2),
  }]))
}

function reportRates(cells, offset, columns) {
  return Object.fromEntries(Object.entries(columns).map(([key, plan]) => [key, reportNumber(cells[plan + offset + 2])]))
}

function clipboardCells(line) {
  const trimmed = line.trim()
  if (!line.includes('\t') && trimmed.startsWith('|')) {
    return trimmed.replace(/^\||\|$/g, '').split('|').map(cleanText)
  }
  return line.split('\t').map(cleanText)
}

function headingRow(cells) {
  const labels = cells.filter(Boolean).map(label => label.toLocaleLowerCase('ru'))
  return labels.length === 0 || labels.every(label => /^:?-{3,}:?$/.test(label)) ||
    (labels[0] === 'магазин' && labels[1] === 'продавец') ||
    (labels[0] === 'персональный план' && labels[1] === 'факт продаж')
}

function reportLayout(rows) {
  const header = rows.find(cells => cells.some((label, i) =>
    /^магазин$/iu.test(label) && /^продавец$/iu.test(cells[i + 1])))
  const receipt = rows.find(cells => receiptLabel.test(cells.find(Boolean) ?? ''))
  const firstEmployee = rows.find(cells => !headingRow(cells) && !receiptLabel.test(cells.find(Boolean) ?? ''))
  // При выделении листа целиком Excel включает пустой столбец слева от магазина.
  const first = firstEmployee?.findIndex(Boolean) ?? -1
  const anchor = header ?? receipt
  let margin = anchor?.findIndex(Boolean) ?? 0
  if (!anchor && first > 0 && firstEmployee[first + 2] && reportNumber(firstEmployee[first + 2]) === null) margin = first
  const width = (firstEmployee?.length ?? 0) - margin
  // Use the KPI and time columns to identify C:AY even if a payout or base
  // cell is blank or malformed. Validate those cells after selecting the layout.
  const fullRow = !header && width === 49 && rows.some(row =>
    row.length - margin === 49 && row[margin + 1] && row[margin + 2] &&
    row[margin + 39] && [31,32,33,40,41].every(i => Number.isFinite(reportNumber(row[margin + i]))) &&
    reportNumber(row[margin + 41]) > 0)
  if (fullRow || receipt || header?.some(label => /^страховки$/iu.test(label))) {
    return { margin, width, columns: detailedColumns, payoutColumn: 29, fullRow }
  }
  if (width === 23 || /^премия итог$/iu.test(header?.[margin + 22])) {
    return { margin, width, columns: summaryColumns, payoutColumn: 21 }
  }
  return { margin, width, columns: legacyColumns, payoutColumn: null }
}

export function parseReport(text) {
  const rows = text.split(/\r\n|\n|\r/).map(clipboardCells)
  const { margin, width, columns, payoutColumn, fullRow } = reportLayout(rows)
  const sub = columns === detailedColumns && rows.find(row =>
    /^премия прогноз$/iu.test(row[margin + 34]) && /^сумма премии база$/iu.test(row[margin + 35]))?.slice(margin)
  const extended = fullRow || Boolean(sub)
  const header = rows.find(row => /^магазин$/iu.test(row[margin]))?.slice(margin)
  const time = fullRow || (/^норма часов$/iu.test(sub?.[41]) && /^факт часов празд/iu.test(sub?.[43]))
  const awards = fullRow || (/^отгрузки$/iu.test(sub?.[44]) && /^сумма премий$/iu.test(sub?.[45]))
  const parts = fullRow || (/^in\s*shop$/iu.test(header?.[46]) && /^trade\s*in$/iu.test(header?.[47]))
  const employees = []
  const seen = new Set()
  let store = ''
  let totals = null
  let storeRates = null
  let storeForecast = null
  let currentEmployee = null

  for (const [index, raw] of rows.entries()) {
    const cells = raw.slice(margin)
    const [storeCell = '', name = '', role = ''] = cells
    if (headingRow(cells)) continue

    if (receiptLabel.test(storeCell)) {
      if (!currentEmployee) throw new Error(`Строка ${index + 1}. Скопируйте чек вместе со строкой сотрудника.`)
      const offset = cells.length === width - 2 ? -2 : 0 // Объединённые первые три ячейки чека.
      const facts = Object.fromEntries(Object.entries(columns).map(([key, plan]) => {
        const fact = plan + offset + 1
        return [key, amount(cells[fact], index + 1, fact + margin + 1)]
      }))
      currentEmployee.receipts.push({ label: storeCell, facts })
      continue
    }

    const totalRow = /^итого(?:$|\s|:)/iu.test(storeCell || name)
    if (totalRow) {
      if (totals) throw new Error('Вставьте один отчёт магазина с одной строкой «Итого».')
      // При копировании из таблицы объединённая ячейка «Итого» может занимать одно поле вместо трёх.
      const offset = decimal.test(name.replace(/\s/gu, '')) && !role ? -2 : 0
      totals = metrics(cells, index + 1, offset, columns)
      storeRates = reportRates(cells, offset, columns)
      storeForecast = reportRates(cells, offset + 1, columns)
      currentEmployee = null
      continue
    }

    if (!name || !role) throw new Error(`Строка ${index + 1}. Нужны ФИО и должность.`)
    if (storeCell && store && employeeKey(storeCell) !== employeeKey(store)) {
      throw new Error('Во вставке несколько магазинов. Скопируйте показатели одного магазина.')
    }
    store ||= storeCell

    const key = employeeKey(name)
    if (seen.has(key)) throw new Error(`Строка ${index + 1}. Сотрудник «${name}» встречается дважды.`)
    seen.add(key)

    const manager = /^(?:управляющ|упр(?:[.\s]|$))/iu.test(role)
    const payrollNumber = (column, nonnegative = false) => {
      if (!cells[column]) return null
      const number = reportNumber(cells[column])
      if (number === null || (nonnegative && number < 0)) throw new Error(
        `Строка ${index + 1}, столбец ${margin + column + 1}. Проверьте сумму или часы в расчёте зарплаты.`)
      return number
    }
    if (time || awards) {
      // Do not turn malformed adjustments or hours into a silent zero.
      const inputs = [...(time ? [39,40,41,42,43] : []), ...(awards ? [44,45] : []),
        ...(awards && parts ? [46,47,48] : [])]
      for (const i of inputs) payrollNumber(i, i < 44)
      if (time && reportNumber(cells[40]) !== null && reportNumber(cells[43]) > reportNumber(cells[40])) {
        throw new Error(`Строка ${index + 1}. Праздничные часы превышают отработанные.`)
      }
    }
    currentEmployee = {
      name, key, role, manager, metrics: metrics(cells, index + 1, 0, columns),
      ...(columns === detailedColumns && { receipts: [] }),
      payroll: {
        plannedHours: reportNumber(cells[3]),
        coefficient: reportNumber(cells[4]),
        actual: reportRates(cells, 0, columns),
        forecast: reportRates(cells, 1, columns),
        ...(columns !== legacyColumns && {
          total: payrollNumber(payoutColumn), bonus: payrollNumber(payoutColumn + 1),
        }),
        ...(extended && { hourly: payrollNumber(39), worked: reportNumber(cells[40]), forecastBonus: payrollNumber(34), grade: payrollNumber(35) }),
        ...(time && { time: { norm: reportNumber(cells[41]), overtime: reportNumber(cells[42]), holiday: reportNumber(cells[43]) } }),
        ...(awards && { awards: {
          shipping: reportNumber(cells[44]), subtotal: reportNumber(cells[45]),
          inShop: parts ? reportNumber(cells[46]) : null, tradeIn: parts ? reportNumber(cells[47]) : null,
          special: parts ? reportNumber(cells[48]) : null, label: parts ? header?.[48]?.replaceAll('_', ' ') : null,
          complete: Boolean(parts && (fullRow || header[48]) && cells.length >= 49),
        } }),
        hours: extended ? [payrollNumber(36), ...[37, 38].map(i => cells[i] || time ? payrollNumber(i) : 0)]
          : columns === legacyColumns ? [28, 29, 30].map(column => payrollNumber(column)) : [],
      },
    }
    employees.push(currentEmployee)
  }

  if (!employees.some(employee => !employee.manager)) throw new Error('Во вставке нет строк продавцов.')
  return { store, employees, totals, storeRates, storeForecast }
}

export function receiptDate(label) {
  const match=/\b(\d{2})\.(\d{2})\.(\d{4})\b/u.exec(label)
  return match && match[3]+'-'+match[2]+'-'+match[1]
}

const amountsByKey = get => Object.fromEntries(fields.map(k=>[k,get(k)]))
const sameFacts = (metrics, sums) => fields.every(k=>Math.abs((metrics[k]?.fact??0)-sums[k])<.005)
const toKopecks = value => Math.round(value * 100)

// 1C can display each store total in whole rubles while keeping kopecks in
// receipts and employee rows. Round each column independently, once, at the
// end of the period. A missing or fractional store value cannot match here.
function matchesWholeRubles(totals, sums) {
  return fields.every(key => {
    const cents = toKopecks(sums[key])
    return Number.isSafeInteger(cents) && totals[key]?.fact === Math.sign(cents) * Math.round(Math.abs(cents) / 100)
  })
}

// Keep the uploaded payload intact. Some 1C exports close the store total at
// midnight but already include today's receipts in every seller's figures.
export function reconcileReport(report) {
  const {date,employees,totals}=report
  const quality=receiptQuality(report)
  const original={...report,quality}
  if (!validDate(date) || !Number.isFinite(totals?.turnover?.fact) ||
      !(quality.state==='ready' || quality.mismatches?.length)) return original

  const days=Array.from({length:Number(date.slice(-2))},()=>amountsByKey(()=>0))
  const all=amountsByKey(()=>0)
  for(const person of employees) {
    const individual=amountsByKey(()=>0)
    for(const {label,facts} of person.receipts??[]) {
      if(fields.every(k=>facts[k]==null)) continue
      const day=receiptDate(label)
      if(!validDate(day) || day.slice(0,7)!==date.slice(0,7) || day>date) return original
      const target=days[Number(day.slice(-2))-1]
      for(const k of fields) {
        const value=facts[k]??0
        individual[k]+=value
        target[k]+=value
        all[k]+=value
      }
    }
    if(!sameFacts(person.metrics,individual)) return original
  }
  if(quality.state==='ready') return {...original,salesDays:days}
  if(!fields.every(k=>totals[k])) return original
  const current=days.at(-1)
  const daySales=toKopecks(current.turnover)/100
  const opening=amountsByKey(k=>all[k]-current[k])
  const exactOpening=daySales!==0 && sameFacts(totals,opening)
  const roundedOpening=daySales!==0 && matchesWholeRubles(totals,opening)
  const roundedFull=matchesWholeRubles(totals,all)
  // Require a single matching cutoff for the entire row, never a mix of days.
  if(!exactOpening && roundedOpening===roundedFull) return original
  const adjusted={...report,totals:amountsByKey(k=>({...totals[k],fact:toKopecks(all[k])/100}))}
  const verified=receiptQuality(adjusted)
  if(verified.state!=='ready') return original
  return {...adjusted,salesDays:days,quality:{...verified,reported:totals.turnover.fact,
    turnover:adjusted.totals.turnover.fact,...(!exactOpening && {rounded:true}),
    ...((exactOpening || roundedOpening) && {daySales})}}
}

export function parseShift(value) {
  const text = cleanText(String(value ?? '')).toUpperCase()
  if (text === '' || text === 'О' || text === 'Б' || text === '!') return text
  if (/^10\s*[МM]$/u.test(text)) return '10М'
  const hours = Number(text.replace(',', '.'))
  if (!/^\d+(?:[.,]\d+)?$/.test(text) || !Number.isFinite(hours) || hours > 24) {
    throw new Error('Укажите часы от 0 до 24 или отметку 10М, О, Б, !.')
  }
  return hours
}

export function shiftHours(value) {
  if (value === '10М') return 10
  return Number.isFinite(value) ? value : null
}

export function isWorkShift(value) {
  return shiftHours(value) > 0
}

// «Новые правила весов.xlsx», 1220!C4:C34. Индекс 0 соответствует 1 декабря.
const decemberWeights = [
  0.01939291415813341, 0.011162032763837624, 0.015338223047814032,
  0.019130679415122965, 0.029936627527963375, 0.024877425724853297,
  0.020123372584930924, 0.016199092640798336, 0.01408202710883259,
  0.01940581700718448, 0.022320301931211296, 0.041060813506289595,
  0.029947540938224475, 0.0144456050124239, 0.024212811970413285,
  0.026834143314429487, 0.02553016970773663, 0.026596616199898237,
  0.0640395308544101, 0.04863340165188646, 0.02665843730727758,
  0.021378077485543507, 0.026963059236874393, 0.03641605389084635,
  0.04476159116996912, 0.06282074153856353, 0.05637561870078736,
  0.0446054518833433, 0.0503254495806747, 0.0554351760113504,
  0.0609911961283753,
]

function calculateTargets(metrics, remaining = 1, weight = 1) {
  return Object.fromEntries(targets.map(({ key }) => {
    const turnover120 = key === 'turnover120'
    const { plan, fact } = metrics[turnover120 ? 'turnover' : key]
    const value = Number.isFinite(plan) && Number.isFinite(fact)
      ? (plan * (turnover120 ? 1.2 : 1) - fact) * weight / remaining : null
    return [key, value]
  }))
}

export function calculateGoals(report, schedule, date, latest = report) {
  if (!report) return { dayOne: false, employees: [], store: null, balances: null }

  const { elapsed, remaining: remainingDays, length: monthLength } = monthProgress(date)
  const day = elapsed + 1
  const weights = date.startsWith('2026-12-') ? decemberWeights.slice(elapsed) : null
  const sumWeights = list => list.reduce((sum, weight) => sum + weight, 0)
  const firstDayWithoutTargets = day === 1 && !weights
  const scheduleByName = new Map((schedule?.rows ?? []).map(row => [row.key, row.days]))
  const hasSavedSchedule = schedule?.revision > 0

  const employees = report.employees.filter(employee => {
    return !employee.manager && (!hasSavedSchedule || scheduleByName.has(employee.key))
  }).map(({ key, name, metrics }) => {
    const days = scheduleByName.get(key)
    if (weights && days) {
      const works = index => (shiftHours(days[elapsed + index]) ?? 0) > 0
      const shifts = weights.filter((_, index) => works(index))
      const shiftToday = works(0)
      const status = !shifts.length ? 'no-shifts' : shiftToday ? 'ready' : 'off-shift'
      const share = shiftToday ? weights[0] / sumWeights(shifts) : 0
      return { name, shiftToday, remaining: shifts.length, status, share,
        values: shiftToday ? calculateTargets(metrics, 1, share) : null }
    }
    const shiftToday = days ? isWorkShift(days[day - 1]) : null
    const remaining = days && day > 1
      ? days.slice(day - 1, monthLength).filter(isWorkShift).length
      : null
    const status = !days ? 'missing-schedule' : day === 1 ? 'day-one' : remaining === 0 ? 'no-shifts' : 'ready'
    return { name, shiftToday, remaining, status, values: status === 'ready' ? calculateTargets(metrics, remaining) : null }
  })

  const store = report.totals
    ? { remainingDays, values: calculateTargets(report.totals, weights ? sumWeights(weights) : remainingDays, weights?.[0] ?? 1) }
    : null

  const balances = {
    employees: latest.employees.filter(person => !person.manager).map(({ name, metrics }) => ({
      name, values: calculateTargets(metrics),
    })),
    store: latest.totals ? calculateTargets(latest.totals) : null,
  }
  return { dayOne: firstDayWithoutTargets, employees, store, balances,
    ...(weights && { dayWeight: weights[0], remainingWeight: sumWeights(weights) }) }
}

const storeClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Moscow', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
})

export function salesWindow(date, days, store = false, now = new Date()) {
  if (!store && !Array.isArray(days)) return { count:null, todayShare:null, calendar:null }
  const { elapsed, length } = monthProgress(date)
  const afterClose = storeCalendar.format(now) === date && +storeClock.format(now).slice(0,2) >= 21
  const weights = date.startsWith('2026-12-') ? decemberWeights : null
  const calendar=[]
  for (let i=elapsed+Number(afterClose);i<length;i++) {
    if (!store && !isWorkShift(days[i])) continue
    calendar.push({ date: date.slice(0,8)+String(i+1).padStart(2,'0'), weight: weights?.[i] ?? 1 })
  }
  const sum = calendar.reduce((total,d)=>total+d.weight,0)
  return { calendar, count:calendar.length, todayShare:calendar[0]?.date===date ? calendar[0].weight/sum : 0 }
}

// The first import before 11:00 is the opening balance through yesterday.
// Later readings use trading time at upload, even if viewed days later.
export function tradingFraction(report,hasSales=false) {
  const uploaded = new Date(report.updatedAt)
  if (!report.updatedAt || !Number.isFinite(+uploaded)) return 1
  const localDate = storeCalendar.format(uploaded)
  if (localDate !== report.date) return localDate > report.date ? 1 : 0
  const [h,m,s] = storeClock.format(uploaded).split(':').map(Number)
  if (!hasSales && h < 11 && (report.revision ?? 1) === 1) return 0
  const seconds = ((h - 10) * 60 + m) * 60 + s
  return Math.min(1, Math.max(0, seconds / (11 * 3600)))
}

// 1220!B3 and N35:R36 use full daily targets through the last positive
// turnover day. Intraday pace remains a separate, time-dependent measure.
function workbookForecast(report, calendar) {
  const {salesDays,totals}=report
  const plan=totals.turnover.plan
  if(!salesDays || !(plan>0)) return null
  const end=salesDays.findLastIndex(d=>d.turnover>0)
  if(end<0) return null
  const rates=calendar?.month==='2026-12' && calendar.plan===plan && /архангельск/iu.test(report.store)
    ? calendar.rates : null
  const targets=rates ? monthlyTargets(plan,rates) : amountsByKey(k=>totals[k]?.plan)
  const sums=amountsByKey(()=>0)
  const actual=amountsByKey(()=>0)
  const trend=[]
  for(let i=0;i<salesDays.length;i++) {
    const daily=decemberTargets(targets,actual,i)
    for(const k of fields) {
      if(i<=end) sums[k]+=daily[k]
      actual[k]+=salesDays[i][k]
    }
    if(i<=end) trend.push({
      plan:sums.turnover, fact:actual.turnover,
      accessories:actual.accessories, services:actual.services,
      accessoriesPlan:sums.accessories, servicesPlan:sums.services,
    })
  }
  const projections=amountsByKey(k=>{
    const goal=targets[k], toDate=sums[k]
    if(!(goal>0) || !(toDate>0)) return null
    const rate=actual[k]/toDate
    return {projected:goal*rate,rate:100*rate}
  })
  return {day:end+1,trend,projections}
}

export function progressSummary(report, date, schedule, fraction = report && tradingFraction(report), calendar) {
  if (!report?.totals) return null
  const { elapsed, length } = monthProgress(report.date)
  const weights = report.date.startsWith('2026-12-') ? decemberWeights : null
  const share = weights ? weights.slice(0, elapsed).reduce((a,b) => a+b, 0) + weights[elapsed] * fraction
    : (elapsed + fraction) / length
  const { plan, fact } = report.totals.turnover
  const scheduleMap = new Map((schedule?.rows ?? []).map(row => [row.key,row.days]))
  const people = report.employees.filter(e => !e.manager).map(e => {
    const days = scheduleMap.get(e.key)
    const shifts = days?.slice(0, elapsed+1).filter(isWorkShift)
    const hours = e.payroll?.worked ?? shifts?.reduce((sum,d) => sum + shiftHours(d),0)
    return { name:e.name, metrics:e.metrics, hours, shifts:shifts?.length, plannedHours:!Number.isFinite(e.payroll?.worked) }
  })
  const workbook=weights ? workbookForecast(report,calendar) : null
  const projected = workbook?.projections.turnover?.projected ??
    (share > 0 && Number.isFinite(fact) ? fact / share : null)
  const projectedRate = projected !== null && plan > 0 ? projected / plan * 100 : null
  return { plan, fact, people, share, length, weights, fraction, projected, projectedRate, workbook,
    forecast: report.storeForecast?.turnover,
    weighted: weights ? projectedRate : null,
    stale: Date.parse(date) - Date.parse(report.date) > 86400000 }
}

// 1220!D4:H34. The last day absorbs the entire remaining balance.
function decemberShare(index) {
  return decemberWeights[index] / decemberWeights.slice(index).reduce((a,b)=>a+b,0)
}

function decemberTargets(targets,actual,index) {
  const share=decemberShare(index)
  const values=amountsByKey(k=>Number.isFinite(targets[k]) && Number.isFinite(actual[k])
    ? (targets[k]-actual[k])*share : null)
  // 1220!E4 deliberately differs from E5:E34.
  if(index===0 && [values.turnover,values.serviceWork,values.accessories].every(Number.isFinite))
    values.base=values.turnover-values.serviceWork-values.accessories
  if([values.serviceWork,values.insurance].every(Number.isFinite))
    values.services=values.serviceWork+values.insurance
  return values
}

function monthlyTargets(plan,rates) {
  const accessories=plan*rates.accessories
  const serviceWork=plan*rates.serviceWork
  const insurance=plan*rates.insurance
  return {turnover:plan,base:plan-serviceWork-accessories-insurance,
    accessories,serviceWork,insurance,services:serviceWork+insurance}
}

export function dailyPlan(config, date, previous, schedule, employees) {
  if (!config || config.month !== '2026-12' || !date.startsWith('2026-12-')) return null
  const day = Number(date.slice(-2))
  const weight = decemberWeights[day - 1]
  const { plan, rates, days } = config
  const closed = Math.min(days.length, day - 1)
  const useReport = previous?.date?.startsWith('2026-12-') && previous.date < date &&
    previous.totals?.turnover?.plan === plan &&
    (Number(previous.date.slice(-2)) > closed || (previous.salesDays && Number(previous.date.slice(-2)) === closed))
  const actual = amountsByKey(key => useReport ? previous.totals[key]?.fact
    : days.slice(0,closed).reduce((sum,item)=>sum+item[key],0))
  const values=decemberTargets(monthlyTargets(plan,rates),actual,day-1)
  const {turnover}=values
  const byKey = new Map((schedule?.rows ?? []).map(row=>[row.key,row.days]))
  const team = employees.filter(e=>!e.manager).map(e=>{
    const shifts = byKey.get(e.key)
    const hours = shifts ? shiftHours(shifts[day-1]) ?? 0 : null
    return { name:e.name, hours }
  })
  const totalHours = team.reduce((sum,e)=>sum+(e.hours??0),0)
  const hourly = totalHours > 0 && Number.isFinite(turnover) ? turnover / totalHours : null
  for (const e of team) e.target = e.hours > 0 && hourly !== null ? hourly * e.hours : null
  return { weight, share:decemberShare(day-1), totalHours, hourly, team, values,
    usedDays: useReport ? Number(previous.date.slice(-2)) : closed,
    source: useReport ? '1С' : 'Магаз вес', fact:actual.turnover }
}
