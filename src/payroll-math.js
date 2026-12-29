import Decimal from 'decimal.js'

// JSON is the boundary. All monetary products, thresholds, sums and intentional
// rounding in the payroll calculation are evaluated as base-10 decimals.
const D = Decimal.clone({ precision: 48, rounding: Decimal.ROUND_HALF_UP })
const finite = Number.isFinite
const zero = new D(0)
const round = (value, places = 2) => value.toDecimalPlaces(places, D.ROUND_HALF_UP)
export const money = n => finite(n) ? round(new D(n)).toNumber() : n
export const sumMoney = (...values) => round(D.sum(...values)).toNumber()

export function reportedBonusGap(row) {
  const reported = row.actual?.bonus
  const calculated = row.computed?.bonus
  return row.sources?.[0] === '1С' && finite(reported) && finite(calculated)
    ? sumMoney(reported, -calculated) : null
}

export const hourlyPay = (hours, rate) => round(new D(hours).times(rate)).toNumber()
export const goalAt = (plan, percent) => new D(plan).times(percent).div(100).toDP(2, D.ROUND_CEIL).toNumber()
export const salesAt = (plan, rate) => new D(plan).times(new D(rate).toSignificantDigits(15)).toDP(2, D.ROUND_CEIL).toNumber()
export const paceAt = (fact, forecast, change) =>
  round(new D(forecast).minus(fact).times(D.max(0, new D(change).plus(100))).div(100).plus(fact)).toNumber()

// A blank AL may be reconstructed only within an explicitly listed band.
// Exclude unplanned people, including the manager, from both n and the weights.
export function sellerAllocations(sellers, totals, settings, regional) {
  const storePlan = totals?.turnover?.plan
  const weights = sellers.map(({ payroll }) => {
    const { plannedHours, coefficient } = payroll ?? {}
    return plannedHours > 0 && coefficient > 0 ? new D(plannedHours).times(coefficient) : zero
  })
  const participants = weights.filter(w => w.gt(0)).length
  const n = regional ? participants : settings.staffCount
  if (!(storePlan > 0 && n > 0 && participants > 0)) return []
  if (!regional && participants !== sellers.length) return []
  const average = new D(storePlan).div(n)
  const grade = settings.seller.grades.findLast(row =>
    average.gte(row.minimum) && (row.maximum == null || average.lt(row.maximum)))
  const total = D.sum(...weights)
  return weights.map(weight => {
    if (weight.isZero()) return {}
    const base = grade && weight.times(grade.amount).times(n).div(total)
    const plans = {}
    if (regional) for (const [key, metric] of Object.entries(totals)) {
      if (finite(metric?.plan)) plans[key] = round(weight.times(metric.plan).div(total)).toNumber()
    }
    return { grade: base ? (regional ? base.toDP(2, D.ROUND_DOWN) : base).toNumber() : null, plans }
  })
}

function bandFactor(points, bands, regional) {
  return bands.reduce((sum, band, index) => {
    const upper = bands[index + 1]?.start ?? points
    const count = D.max(0, D.min(points, upper).minus(band.start))
    const rate = new D(band.rate)
    return sum.plus(count.times(regional && band.start === 0 ? round(rate, 4) : rate))
  }, zero)
}

// Use sales amounts for actuals and scenarios. Percentages printed in 1C
// can already have rounded a value from the previous band up to the next one.
export function bonusParts({ grade, bands, regional, additions, plan }, rates, sales) {
  const pair = key => finite(sales?.[key]) && plan?.[key] > 0
    ? [new D(sales[key]), new D(plan[key])]
    : finite(rates[key]) ? [new D(rates[key]), new D(1)] : null
  const t = pair('turnover')
  const a = pair('accessories')
  const s = pair('services')
  if (!t || (t[0].gt(0) && (!a || !s || !finite(grade)))) return { bonus: null }
  const points = t[0].times(100).div(t[1]).floor()
  const factor = bandFactor(points, bands, regional)
  const award = factor.times(grade ?? 0)
  // Form the product before dividing so even an exact half cent stays exact.
  const product = a && s ? D.min(...a).times(D.min(...s)).div(a[1].times(s[1])) : zero
  const turnoverAward = regional ? round(award) : award
  const multiplier = regional ? round(product) : product
  const kpi = turnoverAward.times(multiplier)
  const gross = kpi.plus(additions?.shipping ?? 0).plus(additions?.other ?? 0)
  return {
    factor: factor.toNumber(), turnoverAward: turnoverAward.toNumber(),
    multiplier: multiplier.toNumber(), kpi: kpi.toNumber(),
    bonus: (regional ? round(gross, 1) : gross).toNumber(),
  }
}

// In the detailed export AV is the subtotal of AW, AX and the variable
// monthly column AY. It is not a fourth component. Preserve an explicit zero.
export function bonusAdditions(payroll) {
  if (!payroll?.awards) return null
  const { shipping, subtotal, inShop, tradeIn, special, label, complete } = payroll.awards
  const parts = D.sum(inShop ?? 0, tradeIn ?? 0, special ?? 0).toNumber()
  const detailed = complete && [inShop, tradeIn, special].some(finite)
  const other = detailed ? parts : subtotal ?? parts
  return {
    shipping: shipping ?? 0, other, inShop, tradeIn, special, label,
    complete: complete || finite(subtotal),
    mismatch: detailed && finite(subtotal) && parts !== subtotal,
    total: sumMoney(shipping ?? 0, other),
  }
}

// Only periods with a verified monthly norm can reconstruct a missing salary.
// Never use a manager's monthly salary as an hourly rate.
const monthlyNorms = { '2026-09': 176, '2026-10': 176, '2026-11': 159 }

export function wages(payroll, manager, month) {
  const [regular = null, overtime = null, holiday = null] = payroll?.hours ?? []
  const { hourly, worked, time } = payroll ?? {}
  if (!time) return [regular, overtime, holiday]
  if (manager) {
    const norm = monthlyNorms[month]
    const salary = norm && finite(hourly) && finite(time.norm) ? round(new D(hourly).times(time.norm).div(norm), 1).toNumber() : null
    return [regular ?? salary, overtime ?? 0, holiday ?? 0]
  }
  const holidays = time.holiday ?? 0
  const extra = finite(worked) && finite(time.norm) ? D.max(0, new D(worked).minus(time.norm).minus(holidays))
    : finite(time.overtime) && time.overtime >= 0 ? new D(time.overtime) : null
  if (!finite(hourly)) return [regular, overtime ?? (extra?.gt(0) ? null : 0), holiday ?? (holidays ? null : 0)]
  const units = extra && D.min(2, extra).times('0.5').plus(D.max(0, extra.minus(2)))
  return [
    regular ?? (finite(worked) ? hourlyPay(worked, hourly) : null),
    overtime ?? (units ? round(units.times(hourly)).toNumber() : null),
    holiday ?? hourlyPay(holidays, hourly),
  ]
}
