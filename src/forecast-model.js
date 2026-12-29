import { forecastSummary, isoDay, metrics, planFields } from './forecast-summary.js'
import { validDate } from './calendar.js'

/** @typedef {import('./forecast-summary.js').ForecastData} ForecastData */
/** @typedef {import('./forecast-summary.js').Metric} Metric */
/** @param {unknown} value @returns {value is number} */
const isNumber = value => Number.isFinite(value)
/** @param {number[]} weights */
const total = weights => weights.reduce((sum, weight) => sum + weight, 0)
/** @param {number} n @param {number} low @param {number} high */
const clamp = (n, low, high) => Math.min(high, Math.max(low, n))

// Prefer reconciled receipt totals, then use the last saved report per day.
/** @param {ForecastData} data @param {Metric} [key] */
export function series(data, key = 'turnover') {
  const {summary:s,reportDate,trend} = data
  if (!s || !validDate(reportDate)) return []
  const metric = data.totals?.[key] ?? (key==='turnover'?s:null)
  /** @type {Map<string, number|null|undefined>} */
  const values = new Map()
  if (Array.isArray(trend)) for (const point of trend) {
    if (validDate(point?.date)) values.set(point.date, key === 'turnover' ? point.fact : point[key])
  }
  const day = s.workbook?.day ?? Number(reportDate.slice(-2))
  const month = reportDate.slice(0,7)
  values.set(isoDay(month,day),metric?.fact)
  let share = 0
  return Array.from({length:s.length},(_,i)=>{
    share += s.weights?.[i] ?? 1/s.length
    const date = isoDay(month,i+1)
    const point = s.workbook?.trend?.[i]
    const reading = point?.[key==='turnover'?'fact':key]
    const target = point?.[planFields[key]]
    const cut = !s.workbook && date===reportDate && isNumber(s.fraction) ? s.share : share
    const plan = isNumber(metric?.plan) && metric.plan > 0 && isNumber(cut) ? cut*metric.plan : null
    return { day:i+1,date,plan:target ?? plan,fact:reading ?? values.get(date) }
  })
}

// Round cumulative values, then subtract adjacent points so daily rubles sum exactly.
/** @param {number} amount @param {number[]} weights */
function distribute(amount, weights) {
  const sum = total(weights)
  let previous = 0
  let used = 0
  return weights.map((weight, i) => {
    used += weight
    const next = i === weights.length-1 ? amount : Math.round(amount*used/sum)
    const value = next-previous
    previous = next
    return value
  })
}

/** @param {ForecastData} data @param {Metric} key @param {number} [change] */
export function buildForecast(data, key, change = 0) {
  const summary = forecastSummary(data,key)
  if (!summary) return null
  const {day,month,length,fraction,weights,rest,plan,fact,remaining,start,base,closed} = summary
  const past = series(data,key)
  const pace = isNumber(change) && base != null && base > fact ? clamp(Math.round(change),-40,40) : 0
  const projected = base === null ? null : fact + Math.round((base-fact)*(100+pace)/100)
  const gap = projected === null ? null : projected-plan
  const dailyNeed = distribute(remaining, rest)
  const dailySales = projected === null ? [] : distribute(projected-fact, rest)
  // Keep the chart scale stable across the entire range of the pace control.
  const ceiling = Math.round(((base ?? fact)-fact)*140/100)
  const maxDaily = distribute(ceiling, rest)
  const future = rest.map((_,i) => ({
    day: start+i, date: isoDay(month,start+i), partial: start+i === day,
    need: dailyNeed[i], sales: dailySales[i] ?? null,
    gap: dailySales[i] == null ? null : dailySales[i]-dailyNeed[i],
  }))

  const targets = distribute(plan, weights)
  let calendar = 0
  let sale = fact
  const points = past.map(({fact:reading,date}, i) => {
    const n = i+1
    const actual = n <= day && isNumber(reading) ? (n===day ? fact : Math.round(reading)) : null
    const before = n===1 ? 0 : past[i-1].fact
    const dailyActual = isNumber(actual) && isNumber(before) ? actual-Math.round(before) : null
    const estimate = future[n-start]
    const alreadySold = estimate?.partial ? dailyActual : 0
    calendar += targets[i]
    if (estimate?.sales != null) sale += estimate.sales
    return {
      day:n, date, actual, dailyActual,
      maxDaily: (maxDaily[n-start]??0) + (alreadySold ?? 0),
      estimate: estimate?.sales != null ? sale : null,
      dailyEstimate: estimate?.sales == null || alreadySold == null ? null : estimate.sales + alreadySold,
      plan:calendar, dailyPlan:targets[i],
    }
  })
  return {
    ...summary, projected, gap, pace, maxTotal:fact+ceiling, points, future,
    dailyAverage: closed ? null : Math.ceil(remaining/(length-day+1-fraction)),
    rate: projected === null ? null : projected*100/plan,
  }
}

/** @param {NonNullable<ReturnType<typeof buildForecast>>} model */
export function forecastCsv(model) {
  const rows = [
    ['Дата', metrics[model.key]+' к плану, ₽', 'Прогноз, ₽', 'Отклонение, ₽', 'Изменение темпа, %'],
    ...model.future.map(d => [d.date+(d.partial ? ' (остаток дня)' : ''), d.need, d.sales, d.gap, model.pace]),
    ['Итого', model.remaining, model.projected == null ? null : model.projected-model.fact,
      model.projected == null ? null : model.projected-model.fact-model.remaining, model.pace],
  ]
  return '\uFEFF'+rows.map(row=>row.join(';')).join('\r\n')
}
