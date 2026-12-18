import { employeeKey, isWorkShift, shiftHours } from '../src/model.js'
import { evaluateShares } from '../src/growth.js'
import { receiptQuality } from '../src/sales-analysis.js'
import { earningsModel, estimate, keys, money, opportunities } from '../src/earnings.js'

const finite=Number.isFinite
const same=(a,b)=>Math.abs(a-b)<.005
const person=(r,key)=>r?.employees.find(p=>p.key===key)
const facts=m=>Object.fromEntries(keys.map(k=>[k,m[k]?.fact]))
const per=(n,plan)=>finite(n)&&plan>0?100*n/plan:null
const amount=(a,b)=>[a,b].every(finite)?money(a-b):null
const completed=(v,goal)=>finite(v)&&goal>0&&v>=goal-.001
const target=(row,key)=>row?.[key]?.plan
const reached=(row,key,k=1)=>completed(row?.[key]?.fact,target(row,key)*k)
const receiptFields=[...keys,'base','serviceWork','insurance']

// Count only the seller's own allocated lines. A split sale is one basket for
// the store, and never gives another seller credit for this seller's add-ons.
function baskets(p) {
  if(!p?.receipts?.length || !finite(p.metrics.turnover?.fact)) return null
  const rows=new Map()
  for(const {label,facts:f} of p.receipts) {
    if(receiptFields.every(k=>f[k]==null)) continue
    if(!finite(f.turnover) || !same(f.turnover,(f.base??0)+(f.accessories??0)+(f.services??0)) ||
        !same(f.services??0,(f.serviceWork??0)+(f.insurance??0))) return null
    const id=label.trim().replace(/\s+/gu,' ').toLowerCase()
    const row=rows.get(id)??{}
    for(const k of receiptFields) row[k]=money((row[k]??0)+(f[k]??0))
    rows.set(id,row)
  }
  for(const k of receiptFields) {
    const total=[...rows.values()].reduce((s,r)=>s+r[k],0)
    if(!same(total,p.metrics[k]?.fact??0)) return null
  }
  return rows
}

export function newBaskets(before,after) {
  const a=baskets(before),b=baskets(after)
  if(!a || !b) return null
  for (const [id,row] of a)
    if(!b.has(id) || receiptFields.some(k=>!same(row[k],b.get(id)[k]))) return null
  const added=[...b].filter(([id])=>!a.has(id)).map(([,row])=>row)
  if(added.some(row=>row.turnover<=0 || receiptFields.some(k=>row[k]<0)))return null
  return {count:added.length, kits:added.filter(r=>r.base>0 && r.accessories>0).length,
    insurance:added.filter(r=>r.insurance>0).length}
}

function mission(id,title,xp,value,goal,unit) {
  return {id,title,xp,value:finite(value)?value:null,goal:goal>0?goal:null,unit,done:completed(value,goal)}
}

export function dailyTasks(entry,key,hours) {
  const {pulse,opening,report,daily,goals}=entry
  const start=person(opening,key)
  const end=person(report,key)
  const member=pulse.team?.find(t=>employeeKey(t.name)===key)
  const planned=goals.employees.find(t=>employeeKey(t.name)===key)
  const ready=pulse.state==='ready' && !!member
  const values=member?.actual
  const goal=k=>{
    if(member) return (daily?member.hours:member.personal)?.[k]
    if(!daily)return planned?.values?.[k]
    return daily.totalHours>0 && finite(daily.values[k])?daily.values[k]*hours/daily.totalHours:null
  }
  const receipts=ready?newBaskets(start,end):null
  const tasks=[
    mission('goal','В точку · оборот',100,values?.turnover,goal('turnover'),'₽'),
    mission('kits','Полный комплект · товар с аксессуаром',75,receipts?.kits,Math.ceil(3*hours/10),'чеков'),
    mission('insurance','Защита · чеки со страховкой',100,receipts?.insurance,Math.ceil(2*hours/10),'чеков'),
  ]
  if (['opening','ready'].includes(pulse.state) && start) {
    const focus=evaluateShares(start.metrics).below.find(x=>keys.includes(x.key))
    if (focus) {
      const row=end?.metrics[focus.key]
      const fact=ready?per(row?.fact,end.metrics.turnover?.fact):null
      const task=mission('recover','Прорыв · вернуть долю «'+focus.label+'»',150,fact,focus.plan,'%')
      task.done=finite(fact)&&fact>=focus.plan && values[focus.key]>0
      tasks.push(task)
    }
  }
  const steps=keys.map(k=>({key:k,value:values?.[k]??null,goal:goal(k)??null}))
  const active=steps.filter(s=>s.goal>0)
  const count=ready && active.length && active.every(s=>finite(s.value))
    ? active.filter(s=>completed(s.value,s.goal)).length : null
  const perfect=mission('perfect','Идеальная смена',250,count,active.length,'целей')
  tasks.push({...perfect,steps})
  return tasks
}

// Price one more ruble of turnover using the existing payroll model. Keep the
// grade and all targets fixed for both sides of a comparison.
export function bonusImpact(row,bands,previous,current) {
  if(!row)return null
  const model=earningsModel(row,{sellerBands:bands})
  if(model.error) return null
  const now=estimate(model,0,model.fact)
  if(now.error)return null
  const before=previous?.metrics
  const comparable=before && keys.every(k=>before[k]?.plan===model.plan[k] &&
    finite(before[k].fact) && before[k].fact>=0)
  const old=comparable?facts(before):null
  const previousBonus=old?estimate({...model,fact:old},0,old).bonus:null
  const difference=old?amount(model.fact.turnover,old.turnover):null
  const receipts=comparable?newBaskets(previous,current):null
  const additions=opportunities(model,now)
  const start=Math.floor(now.rates.turnover*100+1e-8)+1
  const end=Math.min(120,Math.max(...bands.map(b=>b.start),start)+1)
  let next=null
  for(let n=start;n<=end;n++) {
    const sales={...model.fact,turnover:Math.ceil(model.plan.turnover*n/100)}
    const test=estimate(model,0,sales)
    if(test.bonus>now.bonus) {
      next={rate:n,left:test.left.turnover,gain:amount(test.bonus,now.bonus)}
      break
    }
  }
  return {bonus:now.bonus,single:receipts?.count===1 && difference>0,
    sales:difference,change:amount(now.bonus,previousBonus),next,addition:additions[0]??null}
}

const badge=(id,title,rule,earned)=>({id,title,rule,earned:!!earned})

export function awards(metrics,best,december) {
  return [
    badge('million','Первый миллион','Продать на 1 000 000 ₽ за месяц',metrics.turnover?.fact>=1000000),
    badge('fire','На огне','Выполнить план оборота в пяти сменах подряд',best>=5),
    badge('diamond','Ювелир','Выполнить месячный план аксессуаров',reached(metrics,'accessories')),
    badge('crown','Большая игра','Закрыть 120% месячного плана оборота',reached(metrics,'turnover',1.2)),
    badge('star','Универсал','Выполнить три месячных плана продаж',keys.every(k=>reached(metrics,k))),
    ...(december?[badge('winter','Декабрьская легенда','Закрыть три плана декабря и 120% оборота',
      reached(metrics,'turnover',1.2)&&keys.every(k=>reached(metrics,k)))]:[]),
  ]
}

const points=tasks=>tasks.filter(t=>t.done).reduce((sum,t)=>sum+t.xp,0)

export function shiftRun(schedule,days,today) {
  let streak=0,best=0,xp=0,unknown=0
  for(let n=1;n<=today;n++) {
    if(!isWorkShift(schedule?.[n-1])) continue
    const tasks=days.get(n)??[]
    xp+=points(tasks)
    const goal=tasks.find(t=>t.id==='goal')
    if(goal?.done) {streak++;best=Math.max(best,streak)}
    else if(n<today){
      if(goal?.value==null || !goal.goal)unknown++
      streak=0
    }
  }
  return {xp,streak,best,unknown}
}

const num=date=>Number(date.slice(-2))
function teamEvents(date,latest,entries,december) {
  const events=[]
  const weekday=(new Date(date+'T12:00Z').getUTCDay()+6)%7
  const day=num(date)
  const valid=latest.date===date && latest.pulse.state==='ready'
  const first=day-weekday
  const thisWeek=entries.find(e=>num(e.date)===first)
  const weekend=entries.find(e=>num(e.date)===first+5)
  function during(entry,k) {
    if(!valid || !entry || !['ready','opening'].includes(entry.pulse.state))return null
    return amount(latest.report.totals?.[k]?.fact,entry.opening.totals?.[k]?.fact)
  }
  const metrics=latest.report.totals
  const a=metrics?.accessories
  const plan=metrics?.turnover?.plan
  const turnover=metrics?.turnover?.fact
  const start=latest.opening
  const full=valid?receiptQuality(latest.report):null
  const base=valid?receiptQuality(start):null
  let without=null,total=null
  if(full?.state==='ready'&&base?.state==='ready' && !full.excluded && !base.excluded &&
      start.employees.length===latest.report.employees.length && latest.report.employees.every(p=>{
        const old=person(start,p.key)
        return old && ((!old.receipts?.length && !p.receipts?.length)||newBaskets(old,p))
      })) {
    total=full.core-base.core
    without=full.bare-base.bare
    if(total<1 || without<0 || without>total)total=null
  }
  events.push({title:'День без пустых чеков',value:total?total-without:null,goal:total,
    unit:'чеков',hint:'Все покупки основного товара за смену с дополнениями'})
  if(weekday>=5)events.push({title:'Миллион за выходные',value:during(weekend,'turnover'),
    goal:1000000,unit:'₽',hint:'С открытия в субботу до конца воскресенья'})
  const acc=during(thisWeek,'accessories'),sales=during(thisWeek,'turnover')
  events.push({title:'Неделя аксессуаров',value:per(acc,sales),goal:per(a?.plan,plan),unit:'%',
    hint:'Доля аксессуаров с понедельника на уровне плана месяца'})
  events.push({title:'Операция 120%',value:per(turnover,plan),goal:120,unit:'%',hint:'Общий оборот за месяц'})
  if(december)events.push({title:'Новогодний марафон',value:keys.every(k=>metrics?.[k]?.plan>0 && finite(metrics[k].fact))?
    keys.filter(k=>reached(metrics,k)).length:null,goal:3,unit:'целей',hint:'Оборот, аксессуары и сервисы за декабрь'})
  return events
}

export function gameSeason({date,entries,schedule,payroll,bands,prior,priorShift,todayGoals}) {
  const latest=entries.at(-1)
  if(!latest)return {empty:true}
  const {report}=latest
  const day=num(date)
  const december=date.slice(5,7)==='12'
  const current=latest.date===date?latest:todayGoals
  const members=report.employees.filter(e=>!e.manager).map(p=>{
    const calendar=schedule.rows.find(r=>r.key===p.key)?.days
    const hours=shiftHours(calendar?.[day-1])
    const days=new Map()
    for(const entry of entries) {
      const n=num(entry.date)
      const h=shiftHours(calendar?.[n-1])
      if(h>0 && entry.pulse.state==='ready')days.set(n,dailyTasks(entry,p.key,h))
    }
    const run=shiftRun(calendar,days,day)
    const tasks=hours>0?(days.get(day)??dailyTasks(current,p.key,hours)):[]
    const badges=awards(p.metrics,run.best,december)
    const before=person(prior,p.key)
    const compare=priorShift && prior?.date===date && hours>0 && before &&
      ['opening','ready'].includes(priorShift.pulse.state) && days.has(day)
    const earned=compare?points(tasks)-points(dailyTasks(priorShift,p.key,hours)):null
    const log=[...days].reverse().map(([n,items])=>({
      date:date.slice(0,8)+String(n).padStart(2,'0'),xp:points(items),
      wins:items.filter(t=>t.done).map(t=>({title:t.title,xp:t.xp})),
    }))
    return {name:p.name,key:p.key,hours,scheduled:!!calendar,tasks,badges,earned,log,
      ...run, xp:run.xp+badges.filter(b=>b.earned).length*200,
      impact:bonusImpact(payroll.find(r=>r.key==='seller:'+p.key),bands,before,p)}
  })
  const {plan,fact}=report.totals?.turnover??{}
  return {date,reportDate:report.date,store:report.store,updatedAt:report.updatedAt,
    priorAt:prior?.updatedAt,plan,fact,rate:per(fact,plan),state:current.pulse.state,
    discrepancy:receiptQuality(report).state==='incomplete',byHours:!!current.daily,
    events:teamEvents(date,latest,entries,december),members}
}
