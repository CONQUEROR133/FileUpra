import { earningsModel, estimate, keys, money } from './earnings.js'
import { multiplier } from './payroll.js'

const amounts = fn => Object.fromEntries(keys.map(key => [key, fn(key)]))
const categories = keys.slice(1)
const finite = Number.isFinite
const sameSales = (a,b) => keys.every(k => a[k] === b[k])

// Round a threshold up to the nearest kopeck. Otherwise a fractional plan can
// put e.g. a 100% selection one kopeck below the next whole turnover step.
const threshold = value => Math.ceil(Number((value*100).toPrecision(15))) / 100

export function minimumTurnover(model, sales) {
  return money(model.fact.turnover + categories.reduce((sum,k) => sum + sales[k] - model.fact[k], 0))
}

// A category replaces part of the future basket where possible. If it no
// longer fits, grow turnover only by the shortfall. Manual sums use the
// strict validator in estimate() instead, so that typing never changes a field.
export function fitSales(model, requested) {
  const sales = amounts(k => money(Math.max(model.fact[k], requested[k])))
  sales.turnover = Math.max(sales.turnover, minimumTurnover(model, sales))
  return sales
}

export function plannerModel(row, settings) {
  const model = earningsModel(row, settings)
  if (model.error) return model
  const projected = keys.every(k => finite(row.forecast?.[k]))
    ? amounts(k => threshold(row.forecast[k]*model.plan[k])) : null
  const forecast = projected && fitSales(model, projected)
  const overview = model.store && keys.every(k => finite(model.overview?.[k]))
    ? fitSales(model, model.overview) : null
  return {
    ...model, forecast, overview,
    adjusted: Boolean(projected && !sameSales(projected, forecast)),
    canChangePace: Boolean(forecast && model.count !== 0 && keys.some(k => forecast[k] > model.fact[k])),
  }
}

export function atPercent(model, key, percent) {
  return Math.max(model.fact[key], threshold(model.plan[key]*percent/100))
}

export function atPace(model, key, change) {
  const fact = model.fact[key]
  const remaining = model.forecast?.[key] - fact
  if (!(remaining > 0) || !finite(change)) return null
  return money(fact + remaining*Math.max(0,100+change)/100)
}

export function paceChange(model, key, sales) {
  const remaining = model.forecast?.[key] - model.fact[key]
  if (!(remaining > 0)) return null
  return money((sales[key] - model.forecast[key])*100/remaining)
}

export function withPace(model, change) {
  return fitSales(model,amounts(k => atPace(model,k,change) ?? model.fact[k]))
}

export function changeTarget(model, sales, key, value, mode = 'percent') {
  const amount = mode === 'pace' ? atPace(model,key,value) : atPercent(model,key,value)
  if (amount === null) return sales
  return fitSales(model, { ...sales, [key]:amount })
}

function raise(model, sales, key, percent) {
  return fitSales(model, amounts(k => k === key || key === 'all'
    ? Math.max(sales[k],atPercent(model,k,percent)) : sales[k]))
}

// Compare one change at a time to the same personal forecast. The effects of
// two multiplicative factors cannot be summed. Recalculate their joint effect.
export function analysePotential(model, base) {
  const start = model.forecast ?? model.fact
  const calculate = sales => estimate(model,base,sales)
  const current = calculate(start)
  const full = calculate(raise(model,start,'all',100))
  const options = keys.filter(k => start[k] < model.plan[k]).map(key => {
    const complete = calculate(raise(model,start,key,100))
    return { key, complete, gain:money(complete.bonus-current.bonus) }
  }).sort((a,b) => b.gain-a.gain || current.rates[a.key]-current.rates[b.key])
  const best = options.find(o => o.gain > 0)
  const last = model.bands.at(-1)
  const cap = last.rate === 0 ? last.start : Infinity
  const next = Math.min(cap,(Math.floor(Number((full.rates.turnover*10).toPrecision(15)))+1)*10)
  const stretch = calculate(raise(model,full.sales,'turnover',next))
  const step = Math.floor(Number((current.rates.turnover*100).toPrecision(15)))+1
  const increment = calculate(raise(model,start,'turnover',step))
  let suggestion = null
  if (best) {
    const partial = calculate(raise(model,start,best.key,90))
    const use90 = partial.bonus > current.bonus && partial.bonus < best.complete.bonus
    suggestion = { key:best.key, percent:use90 ? 90 : 100, result:use90 ? partial : best.complete }
  } else if (full.bonus > current.bonus) {
    // At zero turnover multiplier or two empty categories no individual
    // change can unlock the bonus. Offer a feasible combined route instead.
    suggestion = { key:'all', percent:100, result:full }
  } else if (stretch.bonus > current.bonus) {
    suggestion = { key:'turnover', percent:next, result:stretch }
  }
  return { current, full, options, best, next, stretch, suggestion, step, increment }
}

export function scenarioPresets(model, analysis) {
  const { current, full, suggestion, stretch, next, best, step, increment } = analysis
  const list = []
  function add(id, sales, key, percent) {
    if (sales && !list.some(item => sameSales(item.sales, sales))) list.push({id,sales,key,percent})
  }
  add('pace',current.sales)
  if (!best && increment.bonus>current.bonus && step!==next) add('step',increment.sales,'turnover',step)
  if (suggestion) add('suggestion',suggestion.result.sales,suggestion.key,suggestion.percent)
  if (best) add('complete',best.complete.sales,best.key,100)
  add('plan',full.sales,'all',100)
  add('stretch',stretch.sales,'all',next)
  add('overview',model.overview)
  return list
}

// Sequential amounts, not independent losses. Keep full precision between
// multipliers and use the exact same final estimate as the salary header.
export function bonusPath(model, result) {
  const { turnover, accessories, services } = result.rates
  const factor = multiplier(turnover,model.bands)
  const earned = model.grade*factor
  const after = earned*Math.min(1,accessories)
  return [
    {factor, amount:money(earned)},
    {factor:Math.min(1,accessories), amount:money(after), loss:money(money(earned)-money(after))},
    {factor:Math.min(1,services), amount:result.bonus, loss:money(money(after)-result.bonus)},
  ]
}

// Allocate the two categories and the rest of the basket separately. Rounding
// cumulative amounts leaves any kopecks in the final shift and keeps every
// day's categories inside its turnover, even for very small targets.
export function shiftTargets(model, result) {
  const days = model.calendar
  if (!days?.length || !result.left) return []
  const total = days.reduce((sum,day) => sum+day.weight,0)
  const amountsLeft = { ...result.left, turnover:money(result.left.turnover-result.left.accessories-result.left.services) }
  let used = 0
  let previous = amounts(() => 0)
  return days.map(({date,weight}, index) => {
    used += weight
    const toDate = amounts(k => index === days.length-1 ? amountsLeft[k] :
      Math.min(amountsLeft[k],Math.round(amountsLeft[k]*used/total)))
    const day = amounts(k => money(toDate[k]-previous[k]))
    day.turnover = money(day.turnover+day.accessories+day.services)
    previous = toDate
    return { date, ...day }
  })
}
