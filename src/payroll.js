import { shiftHours, isWorkShift, monthProgress, salesWindow } from './model.js'

const metrics = ['turnover', 'accessories', 'services']
const asFraction = value => Number.isFinite(value) ? value / 100 : null

function lookupGrade(value, grades) {
  if (!Number.isFinite(value)) return null
  return grades.findLast(row => value >= row.minimum)?.amount ?? null
}

export function multiplier(turnover, bands) {
  const percent = Math.floor(Number((turnover * 100).toPrecision(15)))
  return bands.reduce((sum, band, index) => {
    const end = Math.min(percent, bands[index + 1]?.start ?? percent)
    return sum + Math.max(0, end - band.start) * band.rate
  }, 0)
}

function rateFractions(source) {
  return Object.fromEntries(metrics.map(key => [key, asFraction(source?.[key])]))
}

export function results(rates, grade, bands) {
  const { turnover, accessories, services } = rates
  let bonus = null
  if (turnover !== null && turnover <= 0) bonus = 0
  else if ([turnover, accessories, services, grade].every(Number.isFinite)) {
    bonus = multiplier(turnover, bands) * grade * Math.min(1, accessories) * Math.min(1, services)
  }
  return { ...rates, bonus }
}

function sources(data) {
  return [data?.bonus, data?.forecastBonus, data?.total].map(n => Number.isFinite(n) ? '1С' : 'Расчёт')
}

function payment(payroll, actual, forecast) {
  const [regular = null, overtime = null, holiday = null] = payroll?.hours ?? []
  const imported = payroll?.total
  const detailed = [regular, overtime, holiday].every(Number.isFinite)
  // Short 1C exports include the gross payout and final bonus, but no split of hours.
  // A blank bonus can be treated as zero only when the KPI calculation confirms zero.
  const derive = !detailed && Number.isFinite(imported) && Number.isFinite(actual)
    && (Number.isFinite(payroll.bonus) || actual === 0) && imported >= actual
  const total = detailed ? regular + overtime + holiday
    : derive ? (Math.round(imported * 100) - Math.round(actual * 100)) / 100 : null
  return {
    regular, overtime, holiday, total,
    ...(derive && { derived: true }),
    actual: Number.isFinite(imported) ? imported : total !== null && Number.isFinite(actual) ? total + actual : null,
    forecast: total !== null && Number.isFinite(forecast) ? total + forecast : null,
  }
}

function sellerDistributedPlans(sellers, storePlan) {
  if (!Number.isFinite(storePlan) || !sellers.every(({ payroll }) =>
    Number.isFinite(payroll?.plannedHours) && Number.isFinite(payroll?.coefficient))) return null

  const weights = sellers.map(({ payroll }) => payroll.plannedHours * payroll.coefficient)
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0)
  if (totalWeight === 0) return null
  const plans = weights.map(weight => storePlan / totalWeight * weight)
  const total = plans.reduce((sum, plan) => sum + plan, 0)
  return total === 0 ? null : { plans, total }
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
  const { elapsed, length } = monthProgress(report.date ?? date)
  const shiftsByName = new Map((schedule?.rows ?? []).map(row => [row.key, row.days]))
  const now = new Date()
  let needsSchedule = false
  let needsReport = !report.totals
  const storePlan = report.totals?.turnover.plan
  const distributed = sellerDistributedPlans(sellers, storePlan)
  const gradePerSeller = lookupGrade(storePlan / settings.staffCount, settings.seller.grades)
  const rows = sellers.map(({ key, name, payroll, metrics: personalMetrics }, index) => {
    const grade = Number.isFinite(payroll?.grade) ? payroll.grade : distributed && gradePerSeller !== null
      ? gradePerSeller * settings.staffCount * (distributed.plans[index] / distributed.total)
      : null
    const actual = results(rateFractions(payroll?.actual), grade, settings.seller.bands)
    if (Number.isFinite(payroll?.bonus)) actual.bonus = payroll.bonus
    let forecastRates = rateFractions(payroll?.forecast)
    let waitingForShifts = false
    const byShifts = key === settings.shiftForecastKey || metrics.every(metric => forecastRates[metric] === null)
    if (byShifts) {
      const shifts = shiftsByName.get(key) ?? []
      const completed = shifts.slice(0, elapsed + (settings.manager.useStoreTotals && report.date ? 1 : 0)).filter(isWorkShift).length
      waitingForShifts = completed === 0
      needsSchedule ||= waitingForShifts
      forecastRates = projectedRates(personalMetrics, completed, shifts.filter(isWorkShift).length)
    }
    const forecast = results(forecastRates, grade, settings.seller.bands)
    if (Number.isFinite(payroll?.forecastBonus)) forecast.bonus = payroll.forecastBonus
    const pay = payment(payroll, actual.bonus, forecast.bonus)
    needsReport ||= pay.actual === null || (!waitingForShifts && pay.forecast === null)
    const planned = shiftsByName.get(key)
    // A report may include sales from a shift before 1C has posted its hours.
    // Prefer actual hours over an assumed cut-off at midnight. This affects
    // only the monthly estimate, never the booked payout or imported bonus.
    const scheduled = planned?.reduce((sum,d)=>sum+(shiftHours(d) ?? 0),0)
    const hoursLeft = Number.isFinite(scheduled) && payroll?.worked >= 0 && Number.isFinite(payroll?.worked)
      ? Math.max(0,scheduled-payroll.worked) : null
    const future = hoursLeft ?? planned?.slice(elapsed + 1).filter(isWorkShift).reduce((sum,s) => sum + shiftHours(s),0)
    const extra = payroll?.hourly > 0 && Number.isFinite(future) && pay.total !== null ? future*payroll.hourly : null
    const monthPay = Number.isFinite(pay.forecast) && extra !== null ? pay.forecast + extra : null
    const scenario = { grade, importedGrade:Number.isFinite(payroll?.grade), extra, hoursLeft, byShifts, ...salesWindow(date,planned,false,now) }
    return { scenario, monthPay, future, sources: sources(payroll), key: `seller:${key}`, name, metrics: personalMetrics, actual, forecast, payment: pay }
  })

  const storeMetrics = Object.fromEntries(metrics.map(key => [key, {
    plan: report.totals?.[key].plan,
    fact: settings.manager.useStoreTotals && Number.isFinite(report.totals?.[key]?.fact)
      ? report.totals[key].fact
      : report.employees.every(employee => Number.isFinite(employee.metrics[key].fact))
      ? report.employees.reduce((sum, employee) => sum + employee.metrics[key].fact, 0)
      : report.totals?.[key].fact,
  }]))
  const manager = report.employees.find(employee => employee.manager)?.payroll
  const inclusive = settings.manager.useStoreTotals && !!report.date
  const storeForecast = projectedRates(storeMetrics, inclusive ? elapsed + 1 : elapsed, length)
  if (settings.manager.useStoreTotals && (inclusive || elapsed > 0)) {
    const imported = rateFractions(report.storeForecast)
    for (const key of metrics) storeForecast[key] = imported[key] ?? storeForecast[key]
  }
  const managerGrade = Number.isFinite(manager?.grade) ? manager.grade : lookupGrade(storePlan, settings.manager.grades)
  const actual = results(rateFractions(report.storeRates), managerGrade, settings.manager.bands)
  const forecast = results(storeForecast, managerGrade, settings.manager.bands)
  if (Number.isFinite(manager?.bonus)) actual.bonus = manager.bonus
  if (Number.isFinite(manager?.forecastBonus)) forecast.bonus = manager.forecastBonus
  const managerPayment = payment(manager, actual.bonus, forecast.bonus)
  const scenario = { grade: managerGrade, importedGrade:Number.isFinite(manager?.grade), ...salesWindow(date,null,true,now) }
  rows.push({ key: 'manager', name: 'УПР', scenario, sources: sources(manager), kpiSources: metrics.map(k => Number.isFinite(report.storeForecast?.[k]) && settings.manager.useStoreTotals ? '1С' : 'по дням'), grade: managerGrade, metrics: report.totals, actual, forecast, payment: managerPayment })

  const managerPay = rows.at(-1).payment
  needsReport ||= managerPay.actual === null || (elapsed > 0 && managerPay.forecast === null)
  return { rows, needsReport, dayOne: !inclusive && elapsed === 0, needsSchedule }
}
