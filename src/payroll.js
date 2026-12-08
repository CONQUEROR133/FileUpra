import { isWorkShift, monthProgress } from './model.js'

const metrics = ['turnover', 'accessories', 'services']
const asFraction = value => Number.isFinite(value) ? value / 100 : null

function lookupGrade(value, grades) {
  if (!Number.isFinite(value)) return null
  return grades.findLast(row => value >= row.minimum)?.amount ?? null
}

function multiplier(turnover, bands) {
  const percent = Math.floor(Number((turnover * 100).toPrecision(15)))
  return bands.reduce((sum, band, index) => {
    const end = Math.min(percent, bands[index + 1]?.start ?? percent)
    return sum + Math.max(0, end - band.start) * band.rate
  }, 0)
}

function rateFractions(source) {
  return Object.fromEntries(metrics.map(key => [key, asFraction(source?.[key])]))
}

function results(rates, grade, bands) {
  const { turnover, accessories, services } = rates
  let bonus = null
  if (turnover !== null && turnover <= 0) bonus = 0
  else if ([turnover, accessories, services, grade].every(Number.isFinite)) {
    bonus = multiplier(turnover, bands) * grade * Math.min(1, accessories) * Math.min(1, services)
  }
  return { ...rates, bonus }
}

function payment(hours, actual, forecast) {
  const [regular = null, overtime = null, holiday = null] = hours ?? []
  const total = [regular, overtime, holiday].every(Number.isFinite) ? regular + overtime + holiday : null
  return {
    regular, overtime, holiday, total,
    actual: total !== null && actual !== null ? total + actual : null,
    forecast: total !== null && forecast !== null ? total + forecast : null,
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
  let needsSchedule = false
  let needsReport = !report.totals
  const storePlan = report.totals?.turnover.plan
  const distributed = sellerDistributedPlans(sellers, storePlan)
  const gradePerSeller = lookupGrade(storePlan / settings.staffCount, settings.seller.grades)
  const rows = sellers.map(({ key, name, payroll, metrics: personalMetrics }, index) => {
    const grade = distributed && gradePerSeller !== null
      ? gradePerSeller * settings.staffCount * (distributed.plans[index] / distributed.total)
      : null
    const actual = results(rateFractions(payroll?.actual), grade, settings.seller.bands)
    let forecastRates = rateFractions(payroll?.forecast)
    let waitingForShifts = false
    if (key === settings.shiftForecastKey || metrics.every(metric => forecastRates[metric] === null)) {
      const shifts = shiftsByName.get(key) ?? []
      const completed = shifts.slice(0, elapsed).filter(isWorkShift).length
      waitingForShifts = completed === 0
      needsSchedule ||= waitingForShifts
      forecastRates = projectedRates(personalMetrics, completed, shifts.filter(isWorkShift).length)
    }
    const forecast = results(forecastRates, grade, settings.seller.bands)
    const pay = payment(payroll?.hours, actual.bonus, forecast.bonus)
    needsReport ||= pay.actual === null || (!waitingForShifts && pay.forecast === null)
    return { key: `seller:${key}`, name, metrics: personalMetrics, actual, forecast, payment: pay }
  })

  const storeMetrics = Object.fromEntries(metrics.map(key => [key, {
    plan: report.totals?.[key].plan,
    fact: report.employees.every(employee => Number.isFinite(employee.metrics[key].fact))
      ? report.employees.reduce((sum, employee) => sum + employee.metrics[key].fact, 0)
      : report.totals?.[key].fact,
  }]))
  const storeForecast = projectedRates(storeMetrics, elapsed, length)
  const managerGrade = lookupGrade(storePlan, settings.manager.grades)
  const actual = results(rateFractions(report.storeRates), managerGrade, settings.manager.bands)
  const forecast = results(storeForecast, managerGrade, settings.manager.bands)
  const managerHours = report.employees.find(employee => employee.manager)?.payroll?.hours
  rows.push({ key: 'manager', name: 'УПР', metrics: report.totals, actual, forecast, payment: payment(managerHours, actual.bonus, forecast.bonus) })

  const managerPay = rows.at(-1).payment
  needsReport ||= managerPay.actual === null || (elapsed > 0 && managerPay.forecast === null)
  return { rows, needsReport, dayOne: elapsed === 0, needsSchedule }
}
