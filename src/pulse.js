import { employeeKey, tradingFraction } from './model.js'

const keys=['turnover','accessories','services']
const byKey=fn=>Object.fromEntries(keys.map(k=>[k,fn(k)]))
const clock=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'})
const localDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',dateStyle:'short'})
const valid=(date,r)=>r?.date===date && Number.isFinite(Date.parse(r.updatedAt)) &&
  localDay.format(new Date(r.updatedAt))===date
const round=n=>Math.round(n*100)/100
const sales=(start,end)=>byKey(k=>{
  const a=start?.[k]?.fact, b=end?.[k]?.fact
  return Number.isFinite(a) && Number.isFinite(b) ? round(b-a) : null
})

// Reports are cumulative. Compare just two versions of today's same shop.
// Earlier dates may themselves be incomplete and cannot stand in for the opening.
export function shiftSnapshot(date,opening,latest,goals,daily) {
  if(!valid(date,latest)) return {state:'stale'}
  if(!valid(date,opening) || opening.store!==latest.store || tradingFraction(opening)!==0 ||
    !Number.isFinite(opening.totals?.turnover?.fact)) return {state:'no-opening'}
  const start=clock.format(new Date(opening.updatedAt))
  if(opening.revision===latest.revision || tradingFraction(latest)===0) return {state:'opening',start}
  if(!Number.isFinite(latest.totals?.turnover?.fact))return {state:'incomplete'}
  const people=r=>new Map(r.employees.filter(e=>!e.manager).map(e=>[e.key,e.metrics]))
  const first=people(opening),last=people(latest)
  const team=goals.employees.filter(e=>e.shiftToday).map(e=>{
    const key=employeeKey(e.name)
    const shift=daily?.team.find(s=>employeeKey(s.name)===key)
    const hours=daily && shift?.hours>0 && daily.totalHours>0 ? byKey(k=>{
      if(k==='turnover')return shift.target
      const amount=daily.values[k]
      return Number.isFinite(amount) ? amount*shift.hours/daily.totalHours : null
    }) : null
    return {name:e.name,actual:sales(first.get(key),last.get(key)),personal:e.values,hours}
  })
  const store={actual:sales(opening.totals,latest.totals),personal:goals.store?.values,hours:daily?.values}
  return {state:'ready',start,asOf:clock.format(new Date(latest.updatedAt)),
    fraction:tradingFraction(latest),store,team}
}

// Pace is frozen at the latest upload. Refunds reduce actuals, but aren't
// extrapolated into an estimate of negative sales at closing.
export function pace(goal,fact,fraction) {
  const validFact=Number.isFinite(fact)
  const timed=Number.isFinite(fraction) && fraction>0 && fraction<=1
  const validGoal=Number.isFinite(goal)
  const comparable=validFact && validGoal && goal>0
  const left=validFact && validGoal ? Math.max(0,goal-fact) : null
  return {
    goal:validGoal?goal:null, fact:validFact?fact:null, left,
    done:comparable?fact/goal*100:null,
    gap:comparable && timed ? fact-goal*fraction : null,
    hourly:comparable && timed && fraction<1 ? left/(11*(1-fraction)) : null,
    forecast:validFact && timed && fact>=0 ? fact/fraction : null,
  }
}

export function pulseMetrics(snapshot,byHours) {
  const rows=entry=>byKey(k=>pace((byHours?entry.hours:entry.personal)?.[k],entry.actual[k],snapshot.fraction))
  return {store:rows(snapshot.store),team:snapshot.team.map(p=>({name:p.name,rows:rows(p)}))}
}
