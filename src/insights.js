import { sheetHeading } from './view-utils.js'
import { bonusParts } from './payroll-math.js'
import { exact } from './salary-format.js'

const money = v => Number.isFinite(v) ? v.toLocaleString('ru-RU',{maximumFractionDigits:0})+' ₽' : '—'
const pct = n => Number.isFinite(n) ? n.toLocaleString('ru-RU',{maximumFractionDigits:2})+'%' : '—'
const date = d => new Date(d).toLocaleDateString('ru-RU',{day:'numeric',month:'short',timeZone:'UTC'})
const amount = (name,value) => `<div><small>${name}</small><strong>${value}</strong></div>`
const metrics = {turnover:'Оборот',accessories:'Аксессуары',services:'Сервисы'}
const difference = (a,b) => [a,b].every(Number.isFinite) ? (a>b?'+':'')+money(a-b) : '—'

export function message(r,daily) {
  const goal = value => !Number.isFinite(value) ? 'нет данных'
    : value<0 ? 'план выполнен (расчёт '+money(value)+')' : money(value)
  const lines=['Цели на '+date(r.date),'Магазин']
  for(const [k,label] of Object.entries(metrics)) lines.push(label+' — '+goal(daily?daily.values[k]:r.store?.values[k]))
  lines.push('','Оборот по смене')
  const team=r.employees.filter(e=>e.shiftToday)
  const names=team.map(e=>e.name.split(' ')[1]||e.name)
  team.forEach((e,i)=>lines.push((names.indexOf(names[i])===names.lastIndexOf(names[i])?names[i]:e.name)+' — '+goal(daily?daily.team.find(t=>t.name===e.name)?.target:e.values?.turnover)))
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
  dialog.innerHTML=`${sheetHeading(name,'person-title')}
    <p class="personal-meta">Отчёт за ${date(r.reportDate)} · осталось смен\u00a0${left??'—'}</p>
    <dl class="personal-sales">${Object.entries(metrics).map(([k,label])=>{
      const v=p.metrics[k]??{}
      const rate=v.plan>0&&Number.isFinite(v.fact)?100*v.fact/v.plan:null
      return `<div><dt>${label}</dt><dd>${money(v.fact)} <span>из ${money(v.plan)}</span></dd>
        <dd>${pct(rate)}</dd></div>`
    }).join('')}</dl>
    <div class="personal-pace numbers">
      ${amount('За смену по графику',money(p.shifts && Number.isFinite(fact)?fact/p.shifts:null))}
      ${amount(p.plannedHours?'За час по графику':'За час по 1С',money(p.hours>0&&Number.isFinite(fact)?fact/p.hours:null))}
    </div>
    <h3>Осталось по обороту</h3>
    <div class="personal-targets numbers">${[100,110,120].map(n=>amount('До '+n+'%',money(gap(n/100)))).join('')}</div>
    <div data-more role="status">Загружаем выплаты…</div>`
  dialog.showModal()
  dialog.scrollTop=0
  const more=dialog.querySelector('[data-more]')
  const prev=new Date(Date.UTC(+r.date.slice(0,4),+r.date.slice(5,7)-2,1)).toISOString().slice(0,7)
  try {
    const [pay,h]=await Promise.all([api('/payroll'),api('/history?month='+prev)])
    const row=pay.rows.find(a=>a.name===name)
    const last=h.list.find(a=>a.date.slice(-2)===r.reportDate.slice(-2)&&a.store===r.storeName)?.people.find(a=>a.name===name)
    more.innerHTML=`<div class="numbers">${amount('Премия',money(row?.actual.bonus))}${amount('Прогноз премии',money(row?.forecast.bonus))}</div>
    <p>${last?'Изменение оборота к той же дате прошлого месяца · '+difference(fact,last.metrics.turnover.fact):'За ту же дату прошлого месяца нет отчёта для сравнения.'}</p>`
  } catch {more.textContent='Не удалось загрузить выплаты.'}
}

export function calculator(root, result, draft) {
  const manager = result.rows.find(row => row.key === 'manager')
  if (!manager || !result.settings.bands?.length) return
  const el = document.createElement('details')
  el.className = 'extra'
  el.open = Boolean(draft.open)
  el.innerHTML = `<summary>Премия управляющего</summary>
    <p>Меняйте проценты выполнения плана магазина. ${Number.isFinite(manager.grade)
      ? 'Целевая премия — '+exact(manager.grade)+'.' : 'Для расчёта премии нужен грейд управляющего.'}
      ${manager.scenario?.additions?.total ? 'Отгрузки и другие премии — '+exact(manager.scenario.additions.total)+'.' : ''}</p>
    <div class="pay-sliders">
      ${Object.entries(metrics).map(([key,label]) => `<label class="slide">${label}<output></output>
        <input type="range" min="0" max="${key === 'turnover' ? 200 : 120}" value="${draft[key] ?? 100}"
          name="${key}" aria-label="${label}"></label>`).join('')}
    </div>
    <div data-sum class="numbers" role="status">
      ${amount('Премия по сценарию','')}${amount('Осталось продать','')}
    </div><p data-next></p>`
  root.append(el)
  el.ontoggle = () => { if (el.isConnected) draft.open = el.open }
  const [bonusValue, gapValue] = el.querySelectorAll('[data-sum] strong')
  const hint = el.querySelector('[data-next]')
  const { plan, fact } = manager.metrics?.turnover ?? {}
  const gap = v => plan > 0 && Number.isFinite(fact) ? money(Math.max(0,plan*v-fact)) : '—'
  const model = { regional:result.settings.region==='Архангельск', ...manager.scenario, grade:manager.grade, bands:result.settings.bands }
  function read(input) {
    const text = input.value+'%'
    input.previousElementSibling.value = text
    input.setAttribute('aria-valuetext',text)
    draft[input.name] = Number(input.value)
  }
  function draw() {
    const t = draft.turnover/100
    const bonus = Number.isFinite(manager.grade)
      ? bonusParts(model, { turnover:t, accessories:draft.accessories/100, services:draft.services/100 }).bonus : null
    const total = exact(bonus)
    if (bonusValue.textContent !== total) bonusValue.textContent = total
  }
  function drawTurnover() {
    const t = draft.turnover/100
    gapValue.textContent = gap(t)
    const next = [.81,.9,1,1.05,1.1,1.2].find(x => x > t)
    const message = !(plan > 0 && Number.isFinite(fact))
      ? 'Загрузите план и факт оборота магазина, чтобы увидеть остаток продаж.'
      : next ? `До ${pct(next*100)} плана по обороту осталось продать на ${gap(next)}.` : 'У премии нет верхнего ограничения.'
    if (hint.textContent !== message) hint.textContent = message
  }
  for (const input of el.querySelectorAll('input')) {
    read(input)
    input.oninput = () => {
      read(input)
      draw()
      if (input.name === 'turnover') drawTurnover()
    }
  }
  draw()
  drawTurnover()
}
