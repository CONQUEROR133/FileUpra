import { employeeKey, tradingFraction, validDate } from './model.js'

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

// Reconstruct the balance before today's dated receipts. Never infer dates
// from upload order or count an unreconciled monthly export as daily sales.
export function receiptOpening(report) {
  const {date,employees,totals}=report
  if(!valid(date,report)||!Number.isFinite(totals?.turnover?.fact))return null
  const all=[], prior=[], people=[]
  const balance=(metrics,lines,old)=>Object.fromEntries(Object.entries(metrics).map(([k,v])=>{
    const sum=rows=>round(rows.reduce((n,r)=>n+(r.facts[k]??0),0))
    const matches=Number.isFinite(v?.fact)&&Math.abs(sum(lines)-v.fact)<.005
    return [k,{...v,fact:matches?sum(old):null}]
  }))
  for(const person of employees){
    const lines=person.receipts??[], old=[]
    for(const line of lines){
      const parts=/\b(\d{2})\.(\d{2})\.(\d{4})\b/u.exec(line.label)
      if(!parts||!Number.isFinite(line.facts?.turnover))return null
      const day=parts[3]+'-'+parts[2]+'-'+parts[1]
      if(!validDate(day)||day.slice(0,7)!==date.slice(0,7)||day>date)return null
      if(day<date)old.push(line)
    }
    all.push(...lines)
    prior.push(...old)
    people.push({...person,metrics:balance(person.metrics,lines,old),receipts:old})
  }
  if(!all.length || all.length===prior.length)return null
  const start=balance(totals,all,prior)
  if(start.turnover.fact===null)return null
  return {...report,employees:people,totals:start,fromReceipts:true,
    updatedAt:date+'T10:00:00+03:00',revision:0}
}

// Reports are cumulative. Compare just two versions of today's same shop.
// Earlier dates may themselves be incomplete and cannot stand in for the opening.
export function shiftSnapshot(date,opening,latest,goals,daily) {
  if(!valid(date,latest)) return {state:'stale'}
  if(!valid(date,opening) || opening.store!==latest.store || tradingFraction(opening)!==0 ||
    !Number.isFinite(opening.totals?.turnover?.fact)) return {state:'no-opening'}
  const start=clock.format(new Date(opening.updatedAt))
  const fraction=tradingFraction(latest,opening.fromReceipts)
  if(opening.revision===latest.revision || fraction===0) return {state:'opening',start}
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
    fraction,store,team,fromReceipts:!!opening.fromReceipts}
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
  const unchanged=!snapshot.fromReceipts && snapshot.store.actual.turnover===0
  const rows=entry=>byKey(k=>{
    const fact=unchanged && k==='turnover' && entry.actual[k]===0 ? null : entry.actual[k]
    return pace((byHours?entry.hours:entry.personal)?.[k],fact,snapshot.fraction)
  })
  return {store:rows(snapshot.store),team:snapshot.team.map(p=>({name:p.name,actual:p.actual,rows:rows(p)}))}
}
