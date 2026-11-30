import { daysInMonth } from './model.js'

// Настройки!C22:C23 и таблицы LOOKUP из Основной!D2 и K2 для выбранного региона.
export const payrollSettings = {
  region: 'СПБ, Мурманск, Сургут, Нижневартовск',
  staffCount: 5,
}

const managerThresholds = [0, 5000000, 7500000, 10000000, 12500000, 15000000, 17500000, 20000000, 25000000, 30000000, 35000000]
const managerGrades = [0, 50000, 55000, 60000, 70000, 80000, 90000, 100000, 110000, 120000, 130000]
const sellerThresholds = [1000000, 1500000, 2000000, 2500000, 3000000, 3500000, 4000000, 4500000, 5000000, 5500000]
const sellerGrades = [30000, 40000, 50000, 60000, 70000, 80000, 90000, 100000, 110000, 120000]

const metrics = ['turnover', 'accessories', 'services']
const asFraction = value => Number.isFinite(value) ? value / 100 : null

function lookupGrade(value, thresholds, grades) {
  const index = thresholds.findLastIndex(threshold => value >= threshold)
  return grades[index] ?? null
}

function wholePoints(value) {
  // Сохраняем целые процентные пункты на границах зон после операций с долями.
  return Math.floor(Number(value.toPrecision(15)))
}

// Основной!F45 и L45, ставки Грейды!G2:G6.
function sellerMultiplier(turnover) {
  const percent = turnover * 100
  if (turnover <= 0.8) return wholePoints(percent) * 0.00625
  const first = 80 * 0.00625
  if (turnover <= 0.9) return first + wholePoints(percent - 80) * 0.02
  const second = first + 10 * 0.02
  if (turnover <= 1) return second + wholePoints(percent - 90) * 0.03
  return second + 10 * 0.03 + wholePoints(Math.min(turnover, 5) * 100 - 100) * 0.01
}

// Основной!F60 и L60. Грейды!B2 и B6 в исходнике пусты: нижний порог 0, верхний отсутствует.
function managerMultiplier(turnover) {
  const percent = turnover * 100
  if (turnover <= 0.8) return 0
  if (turnover <= 0.9) return wholePoints(percent - 80) * 0.03
  const second = 10 * 0.03
  if (turnover <= 1) return second + wholePoints(percent - 90) * 0.07
  return second + 10 * 0.07 + wholePoints(percent - 100) * 0.01
}

function rateFractions(source) {
  return Object.fromEntries(metrics.map(key => [key, asFraction(source?.[key])]))
}

function results(rates, grade, multiplier) {
  const { turnover, accessories, services } = rates
  let bonus = null
  if (turnover !== null && turnover <= 0) bonus = 0
  else if ([turnover, accessories, services, grade].every(Number.isFinite)) {
    bonus = multiplier(turnover) * grade * Math.min(1, accessories) * Math.min(1, services)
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

  // Настройки!BP27:BP42 и BQ27:BQ42 распределяют план по часам и коэффициентам.
  const denominator = sellers.slice(0, 6).reduce((sum, row) => sum + row.payroll.plannedHours, 0)
  if (denominator === 0) return null
  const weights = sellers.map(({ payroll }) => payroll.plannedHours / denominator * payroll.coefficient)
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0)
  if (totalWeight === 0) return null
  const plans = weights.map(weight => storePlan / totalWeight * weight)
  const total = plans.reduce((sum, plan) => sum + plan, 0)
  return total === 0 ? null : { plans, total }
}

function projectedRates(source, elapsed, total) {
  return Object.fromEntries(metrics.map(key => {
    const { plan, fact } = source[key] ?? {}
    return [key, elapsed && plan ? (fact / elapsed * total) / plan : null]
  }))
}

export function calculatePayroll(report, schedule, date) {
  if (!report?.employees.some(employee => employee.payroll)) return { rows: [], needsReport: true }

  const sellers = report.employees.filter(employee => !employee.manager)
  const day = Number(date.slice(-2))
  const shifts = schedule?.rows.find(row => row.key === sellers[4]?.key)?.days ?? []
  const totalShifts = shifts.filter(value => typeof value === 'number').length
  const completedShifts = shifts.slice(0, day - 1).filter(value => typeof value === 'number').length
  const storePlan = report.totals?.turnover.plan
  const distributed = sellerDistributedPlans(sellers, storePlan)
  const gradePerSeller = lookupGrade(storePlan / payrollSettings.staffCount, sellerThresholds, sellerGrades)
  const rows = sellers.map(({ name, payroll, metrics: personalMetrics }, index) => {
    const grade = distributed && gradePerSeller !== null
      ? gradePerSeller * payrollSettings.staffCount * (distributed.plans[index] / distributed.total)
      : null
    const actual = results(rateFractions(payroll?.actual), grade, sellerMultiplier)
    // Основной!I49:K49 прогнозирует пятую строку продавцов по прошедшим сменам, остальные строки берут прогноз из отчёта.
    const forecastRates = index === 4
      ? projectedRates(personalMetrics, completedShifts, totalShifts)
      : rateFractions(payroll?.forecast)
    const forecast = results(forecastRates, grade, sellerMultiplier)
    return { name: name.split(' ')[1] || name, metrics: personalMetrics, actual, forecast, payment: payment(payroll?.hours, actual.bonus, forecast.bonus) }
  })

  const month = date.slice(0, 7)
  const yesterday = new Date(`${date}T00:00:00Z`)
  yesterday.setUTCDate(yesterday.getUTCDate() - 1)
  const daysElapsed = yesterday.getUTCDate()
  const monthLength = daysInMonth(month)
  const storeMetrics = Object.fromEntries(metrics.map(key => [key, {
    plan: report.totals?.[key].plan,
    fact: report.employees.reduce((sum, employee) => sum + employee.metrics[key].fact, 0),
  }]))
  const storeForecast = projectedRates(storeMetrics, daysElapsed, monthLength)
  const managerGrade = lookupGrade(storePlan, managerThresholds, managerGrades)
  const actual = results(rateFractions(report.storeRates), managerGrade, managerMultiplier)
  const forecast = results(storeForecast, managerGrade, managerMultiplier)
  const managerHours = report.employees.find(employee => employee.manager)?.payroll?.hours
  rows.push({ name: 'УПР', metrics: report.totals, actual, forecast, payment: payment(managerHours, actual.bonus, forecast.bonus) })

  const needsReport = !report.totals || !managerHours || rows.some((row, index) =>
    row.payment.actual === null || (index !== 4 || completedShifts) && row.payment.forecast === null)
  return { rows, needsReport, needsSchedule: sellers.length > 4 && completedShifts === 0 }
}
