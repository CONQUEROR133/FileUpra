import { shiftHours, isWorkShift, monthProgress, salesWindow, today, tradingFraction } from './model.js'
import { projectedSales } from './earnings.js'
import { bonusAdditions, bonusParts, sellerAllocations, hourlyPay, sumMoney, wages } from './payroll-math.js'

const metrics = ['turnover', 'accessories', 'services']
const asFraction = value => Number.isFinite(value) ? value / 100 : null

function lookupGrade(value, grades) {
  if (!Number.isFinite(value)) return null
  return grades.findLast(row => value >= row.minimum)?.amount ?? null
}

function rateFractions(source) {
  return Object.fromEntries(metrics.map(key => [key, asFraction(source?.[key])]))
}

function payment(payroll, actual, forecast, manager, month) {
  const [regular, overtime, holiday] = wages(payroll, manager, month)
  const imported = payroll?.total
  const detailed = [regular, overtime, holiday].every(Number.isFinite)
  // Short 1C exports include the gross payout and final bonus, but no split of hours.
  // A blank bonus can be treated as zero only when the KPI calculation confirms zero.
  const derive = !detailed && Number.isFinite(imported) && Number.isFinite(actual)
    && (Number.isFinite(payroll.bonus) || actual === 0) && imported >= actual
  const total = detailed ? sumMoney(regular, overtime, holiday)
    : derive ? sumMoney(imported, -actual) : null
  return {
    regular, overtime, holiday, total,
    ...(derive && { derived: true }),
    actual: Number.isFinite(imported) ? imported : total !== null && Number.isFinite(actual) ? sumMoney(total, actual) : null,
    forecast: total !== null && Number.isFinite(forecast) ? sumMoney(total, forecast) : null,
  }
}

// Imported payouts are displayed as booked. The independent computation below
// is also sent to the planner, which must not use AG or AF as a correction.
function calculateRow(context, payroll, source, percentages, forecastRates, grade, manager) {
  const { settings, regional, closed, month } = context
  const bands = manager ? settings.manager.bands : settings.seller.bands
  const additions = bonusAdditions(payroll)
  const plan = {}, sales = {}
  const rates = rateFractions(percentages)
  for (const key of metrics) {
    const metric = source?.[key]
    if (regional && metric?.plan > 0 && Number.isFinite(metric.fact)) {
      plan[key] = metric.plan
      sales[key] = metric.fact
      rates[key] = metric.fact / metric.plan
    }
  }
  const model = { grade, bands, regional, additions, plan }
  const computed = bonusParts(model, rates, sales)
  const actual = { ...rates, bonus: payroll?.bonus ?? computed.bonus }
  // In the expanded export AK forecasts KPI only. AU and AV are separate.
  // At close, use actual sales, never rounded forecast percentages or AK.
  const importedForecast = !closed && !additions ? payroll?.forecastBonus : null
  const projection = regional && !closed ? projectedSales({ plan, fact:sales }, forecastRates) : null
  const forecast = closed ? { ...rates, bonus: computed.bonus } : {
    ...forecastRates, bonus: importedForecast ?? bonusParts(model, forecastRates, projection?.sales).bonus,
  }
  const pay = payment(payroll, actual.bonus, forecast.bonus, manager, month)
  const scenario = { grade, importedGrade: Number.isFinite(payroll?.grade), regional, closed, additions }
  const sources = [payroll?.bonus, importedForecast, payroll?.total].map(n => Number.isFinite(n) ? '1С' : 'Расчёт')
  return { actual, forecast, payment: pay, scenario, sources, computed,
    ...(projection?.adjusted && { adjustedSales: projection.sales }),
    ...(additions && { forecastKpi: payroll.forecastBonus }) }
}

function projectedRates(source, elapsed, total) {
  return Object.fromEntries(metrics.map(key => {
    const { plan, fact } = source[key] ?? {}
    return [key, elapsed > 0 && plan && Number.isFinite(fact) ? (fact / elapsed * total) / plan : null]
  }))
}

export function calculatePayroll(report, schedule, date, settings) {
  if (!report?.employees.some(employee => employee.payroll)) return { rows: [], needsReport: true }

  const sellers = report.employees.filter(employee => !employee.manager)
  const managers = report.employees.filter(employee => employee.manager)
  const { elapsed, length } = monthProgress(report.date ?? date)
  const shiftsByName = new Map((schedule?.rows ?? []).map(row => [row.key, row.days]))
  const now = new Date()
  let needsSchedule = false
  let needsReport = !report.totals
  const storePlan = report.totals?.turnover?.plan
  const regional = settings.region === 'Архангельск'
  const month = (report.date ?? date).slice(0, 7)
  const storeWindow = salesWindow(date, null, true, now)
  const closed = Boolean(report.date && elapsed + 1 === length &&
    (today() > report.date || (date === report.date && storeWindow.count === 0)))
  const context = { settings, regional, closed, month }
  const windowAtClose = { count: 0, todayShare: 0, calendar: [] }
  const allocations = sellerAllocations(sellers, report.totals, settings, regional)
  const rows = sellers.map(({ key, name, payroll, metrics: importedMetrics }, index) => {
    const allocation = allocations[index]
    const grade = payroll?.grade ?? allocation?.grade ?? null
    const personalMetrics = { ...importedMetrics }
    for (const [metric, plan] of Object.entries(allocation?.plans ?? {})) {
      if (personalMetrics[metric]?.plan == null) personalMetrics[metric] = { ...personalMetrics[metric], plan }
    }
    let forecastRates = rateFractions(payroll?.forecast)
    let waitingForShifts = false
    const byShifts = !closed && (key === settings.shiftForecastKey || metrics.every(metric => forecastRates[metric] === null))
    if (byShifts) {
      const shifts = shiftsByName.get(key) ?? []
      const completed = shifts.slice(0, elapsed + (settings.manager.useStoreTotals && report.date ? 1 : 0)).filter(isWorkShift).length
      waitingForShifts = completed === 0
      needsSchedule ||= waitingForShifts
      forecastRates = projectedRates(personalMetrics, completed, shifts.filter(isWorkShift).length)
    }
    const row = calculateRow(context, payroll, personalMetrics, payroll?.actual, forecastRates, grade, false)
    const pay = row.payment
    needsReport ||= pay.actual === null || (!waitingForShifts && pay.forecast === null)
    const planned = shiftsByName.get(key)
    // A report may include sales from a shift before 1C has posted its hours.
    // Prefer actual hours over an assumed cut-off at midnight. This affects
    // only the monthly estimate, never the booked payout or imported bonus.
    const scheduled = planned?.reduce((sum,d)=>sum+(shiftHours(d) ?? 0),0)
    const hoursLeft = closed ? 0 : Number.isFinite(scheduled) && payroll?.worked >= 0 && Number.isFinite(payroll?.worked)
      ? Math.max(0,scheduled-payroll.worked) : null
    const future = hoursLeft ?? planned?.slice(elapsed + 1).filter(isWorkShift).reduce((sum,s) => sum + shiftHours(s),0)
    const extra = payroll?.hourly > 0 && Number.isFinite(future) && pay.total !== null ? hourlyPay(future, payroll.hourly) : null
    const monthPay = Number.isFinite(pay.forecast) && extra !== null ? sumMoney(pay.forecast, extra) : null
    const calendar = closed ? windowAtClose : salesWindow(date, planned, false, now)
    const scenario = { ...row.scenario, extra, hoursLeft, byShifts, ...calendar }
    return { ...row, scenario, monthPay, future, key: `seller:${key}`, name, metrics: personalMetrics }
  })

  const storeMetrics = Object.fromEntries(metrics.map(key => [key, {
    plan: report.totals?.[key]?.plan,
    fact: settings.manager.useStoreTotals && Number.isFinite(report.totals?.[key]?.fact)
      ? report.totals[key].fact
      : report.employees.every(employee => Number.isFinite(employee.metrics[key]?.fact))
      ? sumMoney(...report.employees.map(employee => employee.metrics[key].fact))
      : report.totals?.[key]?.fact,
  }]))
  const manager = managers[0]?.payroll
  const inclusive = settings.manager.useStoreTotals && !!report.date
  const storeForecast = projectedRates(storeMetrics, inclusive ? elapsed + 1 : elapsed, length)
  if (settings.manager.useStoreTotals && (inclusive || elapsed > 0)) {
    const imported = rateFractions(report.storeForecast)
    for (const key of metrics) storeForecast[key] = imported[key] ?? storeForecast[key]
  }
  const managerGrade = Number.isFinite(manager?.grade) ? manager.grade : lookupGrade(storePlan, settings.manager.grades)
  const managerRow = calculateRow(context, manager, report.totals, report.storeRates, storeForecast, managerGrade, true)
  const scenario = { ...managerRow.scenario, ...(closed ? windowAtClose : storeWindow) }
  const kpiSources = metrics.map(k => closed ? 'факт' : Number.isFinite(report.storeForecast?.[k]) && settings.manager.useStoreTotals ? '1С' : 'по дням')
  rows.push({ ...managerRow, key: 'manager', name: 'УПР', scenario, kpiSources, grade: managerGrade, metrics: report.totals })

  const managerPay = rows.at(-1).payment
  needsReport ||= managerPay.actual === null || (elapsed > 0 && managerPay.forecast === null)
  return {
    rows, needsReport, dayOne: !inclusive && elapsed === 0, needsSchedule,
    managerCount: managers.length,
    reportLoadedBeforeClose: closed && tradingFraction(report, true) < 1,
  }
}
