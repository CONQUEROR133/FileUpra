import { daysInMonth, receiptDate, shiftHours, tradingFraction } from '../src/model.js'
import { collectReceipts, fields } from '../src/sales-analysis.js'
import { pace } from '../src/pulse.js'

const round = value => Math.round(value * 100) / 100
const sum = (rows, key) => round(rows.reduce((total, row) => total + row[key], 0))
const positive = (rows, key) => rows.filter(row => row[key] > 0)

function median(rows, key) {
  const values = rows.map(row => row[key]).sort((a, b) => a - b)
  const half = Math.floor(values.length / 2)
  if (!values.length) return null
  return values.length % 2 ? values[half] : (values[half - 1] + values[half]) / 2
}

// An undated time must not become a midnight sale. Dates have already been
// validated against this cumulative export by reconcileReport.
function documentSales(report) {
  const { receipts } = collectReceipts(report.employees)
  return Array.from(receipts, ([label, row]) => {
    const clock = /\b\d{2}\.\d{2}\.\d{4}\s+([01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:\s|$)/u.exec(label)
    return { ...row, day: Number(receiptDate(label).slice(-2)), hour: clock ? Number(clock[1]) : null }
  })
}

function plannedHours(report, schedule, length) {
  const byKey = new Map(schedule.rows.map(row => [row.key, row.days]))
  const team = report.employees.filter(person => !person.manager).map(person => byKey.get(person.key))
  if (!team.length || team.some(days => days?.length !== length)) return () => null
  return (first, last) => {
    let hours = 0
    for (const days of team) {
      for (let i = first - 1; i < last; i++) hours += shiftHours(days[i]) ?? 0
    }
    return hours > 0 ? round(hours) : null
  }
}

function composition(core) {
  const accessories = positive(core, 'accessories')
  const services = positive(core, 'services')
  const both = positive(accessories, 'services')
  return {
    count: core.length, accessories: accessories.length, services: services.length, both: both.length,
    bare: core.length - accessories.length - services.length + both.length,
  }
}

function period(sales, hours, start, end) {
  const rows = sales.filter(row => row.day >= start && row.day <= end)
  const core = positive(rows, 'base')
  const other = rows.filter(row => !row.base)
  const large = other.filter(row => row.accessories >= 10000)
  const parts = group => ({ accessories: sum(group, 'accessories'), services: sum(group, 'services') })
  return {
    start, end, hours: hours(start, end), count: rows.length, turnover: sum(rows, 'turnover'),
    median: median(rows, 'turnover'), core: composition(core), withCore: parts(core), withoutCore: parts(other),
    large: { count: large.length, amount: sum(large, 'accessories') },
    bands: [0, 30000, 60000, 100000].map((floor, i, bands) =>
      composition(core.filter(row => row.base >= floor && row.base < (bands[i + 1] ?? Infinity)))),
  }
}

function basket(sales) {
  const core = positive(sales, 'base')
  const both = core.filter(row => row.accessories && row.services)
  return {
    accessories: median(positive(core, 'accessories'), 'accessories'),
    services: median(positive(core, 'services'), 'services'),
    combined: round(sum(both, 'accessories') + sum(both, 'services')),
  }
}

function timeOfDay(sales) {
  const timed = sales.filter(row => row.hour !== null)
  return {
    missing: sales.length - timed.length,
    groups: [0, 10, 13, 16, 19].map((start, i, hours) => {
      const rows = timed.filter(row => row.hour >= start && row.hour < (hours[i + 1] ?? 24))
      return { start, count: rows.length, turnover: sum(rows, 'turnover') }
    }),
  }
}

// Reconstruct the last seven closed shifts using only the preceding 14 days
// for the historical curve. These are simulations, not saved user forecasts.
function forecastErrors(documents, end) {
  if (end < 21) return { reason: 'short' }
  const sample = documents.filter(row => row.day > end - 21)
  if (sample.some(row => row.hour === null || row.mixed)) return { reason: 'incomplete' }
  const sessions = Array.from({ length: 21 }, (_, i) =>
    sample.filter(row => row.day === end - 20 + i && row.hour >= 10 && row.hour < 21))
  if (sessions.some(day => !day.length)) return { reason: 'incomplete' }
  const history = sessions.slice(0, 14).flat()
  const check = sessions.slice(14)
  const priorTotal = sum(history, 'turnover')
  const actual = sum(check.flat(), 'turnover')
  if (priorTotal <= 0 || actual <= 0) return { reason: 'incomplete' }
  const entries = []
  for (let hour = 13; hour <= 20; hour++) {
    const before = rows => sum(rows.filter(row => row.hour < hour), 'turnover')
    const share = before(history) / priorTotal
    if (share <= 0) continue
    let linear = 0, historic = 0, wins = 0
    for (const day of check) {
      const fact = sum(day, 'turnover')
      const amount = before(day)
      const normal = Math.abs(pace(null, amount, (hour - 10) / 11).forecast - fact)
      const alternative = Math.abs(amount / share - fact)
      linear += normal
      historic += alternative
      if (alternative < normal) wins++
    }
    entries.push({ hour, linear: linear / actual, historic: historic / actual, wins })
  }
  return entries.length ? { entries } : { reason: 'incomplete' }
}

function summarize(report, schedule, end, rows) {
  const days = daysInMonth(report.date.slice(0, 7))
  const hours = plannedHours(report, schedule, days)
  const documents = rows.filter(row => row.day <= end)
  const sales = documents.filter(row => !row.mixed && row.turnover > 0)
  const week = last => period(sales, hours, last - 6, last)
  const weeks = []
  if (end >= 14) {
    for (let last = end; last >= 7; last -= 7) weeks.push(week(last))
  }
  // Returns reduce the net fact for plan balances, but never the size or
  // count of a positive basket. Categories in the same document can overlap.
  const targets = fields.map(key => {
    const rows = positive(sales, key)
    return { key, plan: report.totals[key]?.plan ?? null, fact: sum(documents, key),
      count: rows.length, average: rows.length ? sum(rows, key) / rows.length : null }
  })
  return {
    month: period(sales, hours, 1, end), weeks, basket: basket(sales),
    time: timeOfDay(sales), errors: forecastErrors(documents, end),
    plan: { targets, hours: hours(end + 1, days), days: days - end },
    excluded: documents.length - sales.length,
    daysWithoutSales: end - new Set(sales.map(row => row.day)).size,
  }
}

// Only current revisions, newest first. Never concatenate cumulative exports
// or fill holes with another shop's sales or a superseded revision.
export function monthlyAnalytics(rows, readReport, schedule) {
  let latest
  for (const row of rows) {
    const report = readReport(row)
    latest ??= { date: report.date, store: report.store }
    if (report.store !== latest.store || (report.date !== latest.date && !latest.store)) continue
    if (report.quality.state !== 'ready' || !report.salesDays) continue
    const sales = documentSales(report)
    const closed = report.updatedAt && Number.isFinite(Date.parse(report.updatedAt)) &&
      tradingFraction(report, true) === 1
    const last = sales.reduce((max, row) => Math.max(max, row.day), 0)
    const end = Math.min(last, report.salesDays.length - (closed ? 0 : 1))
    const source = { latest: latest.date, store: report.store, date: report.date, revision: report.revision }
    if (end < 1) return { state: 'partial', ...source }
    return { state: 'ready', ...source, ...summarize(report, schedule, end, sales) }
  }
  return latest ? { state: 'incomplete', latest: latest.date, store: latest.store } : { state: 'empty' }
}
