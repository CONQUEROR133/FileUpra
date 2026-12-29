import { salesKeys } from './sales-analysis.js'
import { validDate } from './calendar.js'

export const metrics = salesKeys
/** @typedef {keyof typeof metrics} Metric */
/** @typedef {{plan?: number|null, fact?: number|null}} Totals */
/** @typedef {Totals & {accessories?: number|null, services?: number|null, accessoriesPlan?: number|null, servicesPlan?: number|null}} Reading */
/** @typedef {{day: number, trend?: Reading[], projections?: Partial<Record<Metric, {projected: number}|null>>}} Workbook */
/** @typedef {Totals & {length: number, share?: number|null, fraction?: number|null, weights?: number[]|null,
 * projected?: number|null, workbook?: Workbook|null}} Summary */
/** @typedef {{reportDate?: string|null, updatedAt?: string|null, totals?: Partial<Record<Metric, Totals>>|null,
 * summary?: Summary|null, trend?: (Reading & {date: string})[]|null, quality?: {daySales?: number|null}|null}} ForecastData */

export const planFields = /** @type {const} */ ({ turnover: 'plan', accessories: 'accessoriesPlan', services: 'servicesPlan' })
/** @param {string} month @param {number} day */
export const isoDay = (month, day) => month + '-' + String(day).padStart(2, '0')
/** @param {unknown} value @returns {value is number} */
const finite = value => Number.isFinite(value)

// One baseline and one report cutoff for the overview and the interactive view.
/** @param {ForecastData} data @param {Metric} key */
export function forecastSummary(data, key) {
  const s = data?.summary
  const metric = data?.totals?.[key] ?? (key === 'turnover' ? s : null)
  if (!s || !validDate(data.reportDate) || !finite(metric?.fact) || !finite(metric.plan) || metric.plan <= 0) return null
  const month = data.reportDate.slice(0,7)
  const day = s.workbook?.day ?? Number(data.reportDate.slice(-2))
  const length = s.length
  if (!Number.isInteger(length) || !Number.isInteger(day) || day < 1 || day > length || length > 31) return null
  const fraction = s.workbook ? 1 : Math.max(0,Math.min(1,s.fraction ?? 1))
  const weights = s.weights ?? Array.from({length}, () => 1/length)
  if (!finite(fraction) || !Array.isArray(weights) || weights.length !== length ||
      weights.some(w => !finite(w) || w < 0) || !weights.some(w=>w>0)) return null
  const plan = Math.round(metric.plan)
  if (plan < 1) return null
  const fact = Math.round(metric.fact)
  const start = fraction < 1 ? day : day+1
  const rest = weights.slice(start-1)
  if (start === day) rest[0] *= 1-fraction
  const closed = !rest.some(w=>w>0)
  const imported = key === 'turnover' ? s.projected : s.workbook?.projections?.[key]?.projected
  // A rolling workbook target can overshoot the monthly plan. If that drives
  // the projection below posted sales, use calendar pace at the receipt cutoff.
  const belowFact = !closed && Boolean(s.workbook) && finite(imported) && imported < metric.fact
  const share = belowFact
    ? weights.slice(0, day).reduce((sum, weight) => sum + weight, 0) / weights.reduce((sum, weight) => sum + weight, 0)
    : s.share
  const fallback = finite(share) && share > 0 ? metric.fact / share : null
  const source = closed ? fact : (belowFact ? fallback ?? fact : imported ?? fallback)
  const base = finite(source) ? Math.max(fact, Math.round(source)) : null
  const gap = base == null ? null : base-plan
  const goalPace = base != null && base > fact && plan > base
    ? Math.max(1, Math.ceil((plan-base-0.5)*100/(base-fact))) : null
  const byDate = s.workbook?.trend?.[day-1]?.[planFields[key]]
  // An older API may return the workbook forecast without its category targets.
  // A share of the calendar plan is not the workbook's rolling target.
  const planToDate = finite(byDate) ? byDate : !s.workbook && finite(s.share) ? s.share*metric.plan : null
  return {
    key, month, day, length, fraction, plan, fact, base, gap, closed, start, weights,
    rest:closed?[]:rest, goalPace, remaining:Math.max(0, plan-fact),
    updatedAt:data.updatedAt, asOf:isoDay(month, day), last:isoDay(month,length),
    done:metric.fact*100/metric.plan, rate:base===null ? null : base*100/plan,
    planToDate, deviation:planToDate==null ? null : Math.round(metric.fact-planToDate),
    includesReceipts:key==='turnover' && data.quality?.daySales!=null,
    weighted:Boolean(s.weights), workbook: imported != null && Boolean(s.workbook) && !belowFact,
  }
}
