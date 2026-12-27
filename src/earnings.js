import { bonusParts, money, salesAt, sumMoney } from './payroll-math.js'

export const keys = ['turnover','accessories','services']
export { money }
const amounts = fn => Object.fromEntries(keys.map(key => [key,fn(key)]))

export function minimumTurnover({fact}, sales) {
  return sumMoney(fact.turnover, sales.accessories, -fact.accessories, sales.services, -fact.services)
}

// Future category sales can use room in the future basket, never the past.
export function fitSales(model, requested) {
  const sales = amounts(k => money(Math.max(model.fact[k], requested[k])))
  sales.turnover = Math.max(sales.turnover, minimumTurnover(model, sales))
  return sales
}

// Use the very same kopeck targets in the API and in the simulator, including
// forecasts below already booked sales and rounded percentages near a step.
export function projectedSales(model, rates) {
  if (model.closed || !keys.every(k => Number.isFinite(rates?.[k]) && model.plan?.[k] > 0 &&
    Number.isFinite(model.fact?.[k]) && model.fact[k] >= 0)) return null
  const raw = amounts(k => salesAt(model.plan[k], rates[k]))
  const sales = fitSales(model, raw)
  return { sales, adjusted: keys.some(k => sales[k] !== raw[k]) }
}
const take = (metrics,field)=>Object.fromEntries(keys.map(k=>[k,metrics?.[k]?.[field]]))
export function earningsModel(row,settings) {
  const store=row.key==='manager'
  const {grade,extra}=row.scenario ?? {}
  const bands=store ? settings.bands : settings.sellerBands
  const plan=take(row.metrics,'plan')
  const fact=take(row.metrics,'fact')
  if (!bands?.length || !Number.isFinite(grade) || grade<=0) return {error:'Для расчёта нужна целевая премия. Проверьте грейд или загрузите полный отчёт 1С.'}
  if (!keys.every(k=>Number.isFinite(plan[k]) && plan[k]>0 && Number.isFinite(fact[k]) && fact[k]>=0))
    return {error:'Для расчёта нужны положительные планы и фактические суммы оборота, аксессуаров и сервисов.'}
  // Match the fixed part of the monthly estimate even on a previous API.
  const monthly=Number.isFinite(row.monthPay) && Number.isFinite(row.forecast?.bonus)
  const base=monthly ? sumMoney(row.monthPay,-row.forecast.bonus)
    : Number.isFinite(row.payment.total) ? sumMoney(row.payment.total,extra ?? 0) : null
  const futureHours=monthly ? row.future : Number.isFinite(extra) ? row.future ?? row.scenario.hoursLeft : null
  return {store,grade,bands,plan,fact,base,futureHours,regional:settings.region==='Архангельск',...row.scenario}
}

// All sales inputs are cumulative monthly amounts in rubles, including both categories.
export function estimate(model,base,sales) {
  const {plan,fact}=model
  if (!Number.isFinite(base) || base<0) return {error:'Укажите оплату без премии за месяц.'}
  if (!keys.every(k=>Number.isFinite(sales[k]))) return {error:'Заполните три суммы продаж за месяц.'}
  const left=Object.fromEntries(keys.map(k=>[k,sumMoney(sales[k],-fact[k])]))
  if (keys.some(k=>left[k]<0)) return {error:'Сумма за месяц не может быть меньше уже проданного.'}
  if (sumMoney(left.accessories,left.services)>left.turnover)
    return {error:'Аксессуары и сервисы входят в оборот. Увеличьте оборот или уменьшите суммы категорий.'}
  const rates=Object.fromEntries(keys.map(k=>[k,sales[k]/plan[k]]))
  const breakdown=bonusParts(model,rates,sales)
  const bonus=money(breakdown.bonus)
  return {sales, rates, left, breakdown, bonus, pay:sumMoney(base,bonus)}
}

// First integer satisfying a monotone test. Do not interpolate across whole KPI steps.
function first(lo,hi,passes) {
  while (lo<hi) {
    const mid=lo+Math.floor((hi-lo)/2)
    if (passes(mid)) hi=mid
    else lo=mid+1
  }
  return lo
}

function gaps({plan,fact}) {
  const gap=k=>Math.max(0,Math.ceil(money(plan[k]-fact[k])))
  return [gap('accessories'),gap('services')]
}

export function milestone(model,base,percent) {
  const {plan,fact}=model
  const [a,s]=gaps(model)
  const turnover=Math.max(Math.ceil(plan.turnover*percent/100),money(fact.turnover+a+s))
  return estimate(model,base,{turnover,accessories:money(fact.accessories+a),services:money(fact.services+s)})
}

// Compare two independent additions to the same basket, including each sale once.
export function opportunities(model,scenario) {
  if (!scenario.sales) return []
  return keys.slice(1).flatMap(key=>{
    const add=money(model.plan[key]-scenario.sales[key])
    if (add<=0) return []
    const sales={...scenario.sales,[key]:model.plan[key],turnover:money(scenario.sales.turnover+add)}
    const next=estimate(model,0,sales)
    return [{key,add,gain:money(next.bonus-scenario.bonus)}]
  }).sort((a,b)=>b.gain-a.gain)
}

export function targetSales(model,base,goal,start=model.fact) {
  if (!Number.isFinite(goal) || goal<=0) return {error:'Введите желаемую зарплату больше нуля.'}
  const {bands,plan}=model
  const current=estimate(model,base,start)
  if (current.error || current.pay>=goal) return current
  const [a,s]=gaps({plan,fact:start})
  const total=a+s
  // Keep the chosen floor for each metric. The forecast's unallocated
  // turnover can accommodate more accessories and services before total
  // turnover needs to rise. Booked turnover cannot be repurposed.
  const room=Math.floor(money(current.left.turnover-current.left.accessories-current.left.services))
  function sample(turnover,parts=Math.min(room+turnover,total)) {
    const acc=total ? Math.round(parts*a/total) : 0
    return estimate(model,base,{
      turnover:money(start.turnover+turnover),
      accessories:money(start.accessories+acc),
      services:money(start.services+parts-acc),
    })
  }
  const last=bands.at(-1)
  let hi=Math.max(total,1,Math.ceil(plan.turnover*Math.max(1,last.start/100)-start.turnover)+1)
  if (last.rate===0) {
    const max=sample(hi)
    if (max.pay<goal) return {unreachable:true, maximum:max.pay}
  } else {
    while (sample(hi).pay<goal) {
      if(hi>1e12)return {error:'Слишком большая цель. Проверьте введённую сумму.'}
      hi*=2
    }
  }
  const turnover=first(0,hi,t=>sample(t).pay>=goal)
  const parts=first(0,Math.min(room+turnover,total),v=>sample(turnover,v).pay>=goal)
  return sample(turnover,parts)
}
