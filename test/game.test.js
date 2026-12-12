import { test,expect } from 'vitest'
import { gameSeason, shiftRun, awards, dailyTasks, newBaskets, bonusImpact } from '../server/game.js'
import { shiftSnapshot } from '../src/pulse.js'

const date='2026-12-12'
const item=(id,base,accessories=0,insurance=0)=>({label:'Чек ККМ '+id,
  facts:{base,accessories,insurance,serviceWork:0,services:insurance,turnover:base+accessories+insurance}})
const seller=(receipts)=>{
  const plan={turnover:2000,accessories:200,services:100}
  const metrics=Object.fromEntries(Object.keys(receipts[0].facts).map(k=>[k,{
    plan:plan[k]??null,fact:receipts.reduce((v,r)=>v+r.facts[k],0)}]))
  return {key:'a',name:'A',receipts,metrics}
}
const old=item('one',1000)
const first=seller([old])
const second=seller([old,item('two',350,100,45),item('three',250,150,55),item('four',150,15)])
const open={date,updatedAt:date+'T07:15:00Z',revision:1,store:'Архангельск',totals:first.metrics,employees:[first]}
const report={...open,updatedAt:date+'T11:15:00Z',revision:2,totals:second.metrics,employees:[second]}
const goals={employees:[{name:'A',shiftToday:true,values:{turnover:900,accessories:150,services:30}}]}
const entry={date,report,opening:open,goals,pulse:shiftSnapshot(date,open,report,goals,null)}

test('tasks use the opening focus, own added receipts, insurance and personal goals',()=>{
  const tasks=dailyTasks(entry,'a',10)
  expect(tasks.map(t=>t.id)).toEqual(['goal','kits','insurance','recover','perfect'])
  expect(tasks.map(t=>t.xp)).toEqual([100,75,100,150,250])
  expect(tasks.every(t=>t.done)).toBe(true)
  expect(tasks[1].value).toBe(3)
  expect(tasks[2].value).toBe(2)
  expect(dailyTasks(entry,'a',5)[1].goal).toBe(2)
  expect(dailyTasks(entry,'a',5)[2].goal).toBe(1)
})
test('unverified, corrected, missing or negative receipts cannot count as new sales',()=>{
  expect(newBaskets(first,first).count).toBe(0)
  expect(newBaskets(first,second).count).toBe(3)
  expect(newBaskets(first,{...second,receipts:[old]})).toBeNull()
  expect(newBaskets(first,seller([old,item('negative',-500)]))).toBeNull()
  expect(newBaskets(first,seller([item('one',50)]))).toBeNull()
  expect(newBaskets(first,{...second,receipts:null})).toBeNull()
})
test('streak skips rest days, cannot bridge missing reports and protects the ongoing day',()=>{
  const done=[{id:'goal',value:100,goal:80,done:true,xp:100}]
  const miss=[{...done[0],value:70,done:false}]
  const map=new Map([[1,done],[3,done],[4,miss],[5,done]])
  expect(shiftRun([10,'',8,8,8],map,4)).toMatchObject({xp:200,best:2,streak:2})
  expect(shiftRun([10,8,8,8,8],map,5)).toEqual({xp:300,best:1,streak:1,unknown:1})
})
test('month awards have independent gates and a December exclusive',()=>{
  const metrics={turnover:{plan:1e6,fact:1200000},accessories:{plan:100,fact:100},services:{plan:100,fact:100}}
  expect(awards(metrics,5,true).every(b=>b.earned)).toBe(true)
  expect(awards(metrics,4,false).filter(b=>b.earned)).toHaveLength(4)
  expect(awards({},8,false).filter(b=>b.earned)).toHaveLength(1)
})
test('season is derived once, not incremented by refreshing, and midnight clears shift sales',()=>{
  const schedule={rows:[{key:'a',days:Array(31).fill(10)}]}
  const config={date,entries:[entry],schedule,payroll:[],prior:open,priorShift:{...entry,report:open,pulse:{state:'opening'}}}
  const season=gameSeason(config)
  expect(season.members[0].earned).toBe(675)
  expect(season.members[0].xp).toBe(1075)
  expect(season.events.find(e=>e.title.startsWith('Миллион')).value).toBe(1115)
  expect(JSON.stringify(season)).not.toContain('ККМ')
  expect(gameSeason(config)).toEqual(season)
  const tomorrow=gameSeason({...config,date:'2026-12-13',todayGoals:{goals,pulse:{state:'stale'}}})
  expect(tomorrow.members[0].tasks.every(t=>t.value===null&&!t.done)).toBe(true)
  expect(tomorrow.members[0].xp).toBe(season.members[0].xp)
  expect(tomorrow.members[0].earned).toBeNull()
  expect(tomorrow.members[0].log).toHaveLength(1)
  expect(tomorrow.members[0].log[0]).toMatchObject({date,xp:675})
})
test('one additional sale is identified only when its receipt and previous plan agree',()=>{
  const end=seller([old,item('two',600,200,100)])
  const row={...end,key:'seller:a',payment:{total:0},scenario:{grade:10000}}
  const bands=[{start:50,rate:.01},{start:110,rate:.02}]
  const result=bonusImpact(row,bands,first,end)
  expect(result).toMatchObject({sales:900,single:true,bonus:4500,change:4500})
  expect(result.next.left).toBe(20)
  expect(result.next.gain).toBe(100)
  expect(bonusImpact({...row,metrics:second.metrics},bands,first,second).single).toBe(false)
  expect(bonusImpact(row,bands,null,end).change).toBeNull()
  expect(bonusImpact(row,bands,{...first,metrics:end.metrics},end).single).toBe(false)
  expect(bonusImpact({...row,scenario:{}},bands,first,end)).toBeNull()
})
