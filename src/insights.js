import { escapeHtml as esc } from './view-utils.js'
import { multiplier } from './payroll.js'
import { today } from './model.js'

const money = v => Number.isFinite(v) ? v.toLocaleString('ru-RU',{maximumFractionDigits:0})+' ₽' : '—'
const pct = n => Number.isFinite(n) ? n.toLocaleString('ru-RU',{maximumFractionDigits:2})+'%' : '—'
const date = d => new Date(d).toLocaleDateString('ru-RU',{day:'numeric',month:'short',timeZone:'UTC'})
const amount = (name,value) => `<div><small>${name}</small><strong>${value}</strong></div>`
const metrics = {turnover:'Оборот',accessories:'Аксессуары',services:'Сервисы'}
const difference = (a,b) => [a,b].every(Number.isFinite) ? money(a-b) : '—'

export function insights(r,daily) {
  const s=r.summary
  if (!s) return ''
  const active=r.employees.filter(e=>e.shiftToday)
  const target=daily ? daily.values.turnover : r.store?.values.turnover
  const sum=daily ? daily.team.reduce((a,e)=>a+(e.target??0),0) : active.reduce((a,e)=>a+(e.values?.turnover ?? NaN),0)
  const complete=active.length && !r.employees.some(e=>e.shiftToday==null) && Number.isFinite(sum)
  const cover=complete && target>0 ? sum/target*100 : null
  const facts=r.trend.filter(e=>Number.isFinite(e.fact))
  let cumulative=0
  const points=Array.from({length:s.length},(_,i)=>{
    cumulative+=s.weights?.[i] ?? 1/s.length
    return cumulative
  })
  const x=i=>8+(i-1)*304/(s.length-1)
  const max=Math.max(s.plan||1,...facts.map(e=>e.fact))
  const y=f=>90-80*f/max
  const graph=s.plan>0 ? `<details><summary>Динамика оборота · ${facts.length} отч.</summary>
  <svg class="trend" viewBox="0 0 320 110" role="img" aria-label="План и накопленный оборот по датам отчётов">
    <path d="M8 90H312" stroke="currentColor" opacity=".3"/>
    <polyline fill="none" stroke="#8594af" stroke-width="2" stroke-dasharray="4 3" points="${points.map((v,i)=>x(i+1)+','+y(v*s.plan)).join(' ')}"/>
    <polyline fill="none" stroke="#16a481" stroke-width="2.5" points="${facts.map(f=>x(+f.date.slice(-2))+','+y(f.fact)).join(' ')}"/>
    ${facts.map(f=>`<circle cx="${x(+f.date.slice(-2))}" cy="${y(f.fact)}" r="3" fill="#16a481"><title>${date(f.date)} · ${money(f.fact)}</title></circle>`).join('')}
    ${[1,10,20,s.length].map(d=>`<text x="${x(d)}" y="104" fill="currentColor" text-anchor="middle" font-size="9">${d}</text>`).join('')}
  </svg><small>Пунктир — план, зелёные точки — факт на дату отчёта.</small></details>` : ''
  return `<h3>Сводка 1С · ${date(r.reportDate)}</h3><div class="numbers">
  ${amount('Выполнено',pct(s.plan>0 && Number.isFinite(s.fact) ? s.fact/s.plan*100 : null))}
  ${amount('Факт',money(s.fact))}${amount('План месяца',money(s.plan))}
  ${amount('Остаток',difference(s.plan,s.fact))}
  ${amount('Прогноз 1С',pct(s.forecast))}
  ${s.share ? amount('По весам',pct(s.weighted)) : ''}</div>
  ${s.share ? `<p>К ${date(r.reportDate)} прошло ${pct(s.share*100)} веса месяца. Прогноз по весам сохраняет текущий темп продаж.</p>` : ''}
  <div class="coverage"><strong>Покрытие цели · ${pct(cover)}</strong>
  <span>${complete ? `В смене ${active.length} · сумма целей ${money(sum)} · разница ${difference(sum,target)}` : 'Проверьте график и индивидуальные планы'}</span></div>
  ${graph}`
}

export function message(r,daily) {
  const lines=['Цели на '+date(r.date),'Магазин']
  for(const [k,label] of Object.entries(metrics)) lines.push(label+' — '+money(daily?daily.values[k]:r.store?.values[k]))
  lines.push('','Оборот по смене')
  const team=r.employees.filter(e=>e.shiftToday)
  const names=team.map(e=>e.name.split(' ')[1]||e.name)
  team.forEach((e,i)=>lines.push((names.indexOf(names[i])===names.lastIndexOf(names[i])?names[i]:e.name)+' — '+money(daily?daily.team.find(t=>t.name===e.name)?.target:e.values?.turnover)))
  if(!team.length) lines.push('Нет данных о смене')
  return lines.join('\n')
}

export async function person(dialog, r, name, api) {
  const p=r.summary?.people.find(e=>e.name===name)
  if(!p) return
  const e=r.employees.find(e=>e.name===name)
  const {plan,fact}=p.metrics.turnover
  const left=e.remaining
  const gap=n=>Number.isFinite(fact)&&Number.isFinite(plan)?Math.max(0,plan*n-fact):null
  dialog.innerHTML=`<form method="dialog"><button class="button button-quiet">Закрыть</button></form>
    <h2>${esc(name)}</h2><p>${date(r.reportDate)} · осталось смен ${left??'—'}</p>
    <div class="numbers">${Object.entries(metrics).map(([k,label])=>{
      const v=p.metrics[k]
      return amount(label+' · '+pct(v.plan>0&&Number.isFinite(v.fact)?100*v.fact/v.plan:null),money(v.fact)+' / '+money(v.plan))
    }).join('')}
    ${amount('За смену по графику',money(p.shifts && Number.isFinite(fact)?fact/p.shifts:null))}
    ${amount(p.plannedHours?'За час по графику':'За час по 1С',money(p.hours>0&&Number.isFinite(fact)?fact/p.hours:null))}
    ${[100,110,120].map(n=>amount('До '+n+'%',money(gap(n/100)))).join('')}</div>
    <div data-more>Загружаем выплаты…</div>`
  dialog.showModal()
  const more=dialog.querySelector('[data-more]')
  const prev=new Date(Date.UTC(+r.date.slice(0,4),+r.date.slice(5,7)-2,1)).toISOString().slice(0,7)
  try {
    const [pay,h]=await Promise.all([api('/payroll'),api('/history?month='+prev)])
    const row=pay.rows.find(a=>a.name===name)
    const last=h.list.find(a=>a.date.slice(-2)===r.reportDate.slice(-2)&&a.store===r.storeName)?.people.find(a=>a.name===name)
    more.innerHTML=`<div class="numbers">${amount('Премия',money(row?.actual.bonus))}${amount('Прогноз премии',money(row?.forecast.bonus))}</div>
    <p>Оборот к той же дате прошлого месяца · ${last?difference(fact,last.metrics.turnover.fact):'нет сопоставимого отчёта'}</p>`
  } catch {more.textContent='Не удалось загрузить выплаты.'}
}

export function calculator(root,result) {
  const m=result.rows.find(e=>e.key==='manager')
  if(!m || !result.settings.bands) return
  const el=document.createElement('details')
  el.className='extra'
  el.innerHTML=`<summary>Что если? · Премия управляющего</summary>
  <p>Сценарий без изменения отчёта. База ${money(m.grade)}</p>
  ${Object.entries(metrics).map(([k,label])=>`<label class="slide">${label}<output></output><input type="range" min="0" max="${k==='turnover'?200:120}" value="100" aria-label="${label}"></label>`).join('')}
  <div data-sum class="numbers"></div><p data-next></p>`
  root.prepend(el)
  function draw(){
    const [t,a,b]=[...el.querySelectorAll('input')].map(i=>{
      i.previousElementSibling.textContent=i.value+'%'
      return Number(i.value)/100
    })
    const {plan,fact}=m.metrics?.turnover??{}
    const rate=multiplier(t,result.settings.bands)
    const gap=v=>plan>0&&Number.isFinite(fact)?money(Math.max(0,plan*v-fact)):'—'
    el.querySelector('[data-sum]').innerHTML=amount('Премия по сценарию',money(Number.isFinite(m.grade)?m.grade*rate*Math.min(1,a)*Math.min(1,b):null))+amount('Продать до цели',gap(t))
    const next=[.81,.9,1,1.05,1.1,1.2].find(x=>x>t)
    el.querySelector('[data-next]').textContent=next?'От текущего факта до '+pct(next*100)+' нужно '+gap(next):'Расчёт без верхнего ограничения премии.'
  }
  el.oninput=draw
  draw()
}
