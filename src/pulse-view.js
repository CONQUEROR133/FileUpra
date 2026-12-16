import { pulseMetrics } from './pulse.js'
import { money,pct } from './overview.js'
import { escapeHtml as esc } from './view-utils.js'
import './pulse.css'

const labels={turnover:'Оборот',accessories:'Аксессуары',services:'Сервисы'}
const time=n=>pct(Math.round(n*1000)/10)
const width=n=>Math.min(100,Math.max(0,n))
const number=n=>Number.isFinite(n) ? money(n) : '—'
const row=(label,text)=>`<div><span>${label}</span><b>${text}</b></div>`

function gapText(r) {
  if (r.gap===null)return Number.isFinite(r.goal) && r.goal<=0 && r.left===0 ? 'План выполнен' : 'Нет данных для темпа'
  const gap=Math.round(r.gap)
  return gap===0 ? 'По темпу' : (gap>0?'Впереди на ':'Отставание ')+money(Math.abs(gap))
}

function metric(r,k,fraction) {
  const relative = r.gap===null?'':r.gap<-.5?'sp-slow':'sp-fast'
  const headline = r.done===null?'—':r.done!==0 && Math.abs(r.done)<.005
    ? (r.done<0?'−':'')+'&lt;0,01%' : pct(r.done)
  const need = r.hourly===null?'—':money(Math.ceil(r.hourly))+'/ч'
  return `<article class="sp-metric ${relative}">
    <div class="sp-main"><strong>${labels[k]}</strong><b>${headline}<span class="visually-hidden"> цели выполнено</span></b></div>
    <div class="sp-meter" aria-hidden="true"><i style="width:${width(r.done??0)}%"></i><b style="left:${width(fraction*100)}%"></b></div>
    <div class="sp-values"><span>Факт <b>${number(r.fact)}</b></span><span>Цель <b>${number(r.goal)}</b></span></div>
    <div class="sp-gap">${gapText(r)}</div>
    <div class="sp-breakdown">${row('Осталось',number(r.left))}
      ${fraction<1 ? row('Нужно в час',need)+row('Прогноз к 21:00',number(r.forecast)):''}</div>
  </article>`
}

function metrics(rows,fraction){
  return `<div class="sp-grid">${Object.keys(labels).map(k=>metric(rows[k],k,fraction)).join('')}</div>`
}

function content(p,byHours) {
  const {store,team}=pulseMetrics(p,byHours)
  const equal=!p.fromReceipts && store.turnover.fact===0
  return `<div class="sp-body">
    <div class="sp-context"><span>Магазин · ${byHours?'По часам · Excel':'Личные остатки'}</span>
      <span>Смена 10:00–21:00 · прошло ${time(p.fraction)}</span></div>
    ${equal?'<p class="sp-note">Оборот в двух загрузках совпадает. Если продажи уже были, загрузите полный отчёт 1С за месяц с датами чеков.</p>':''}
    ${equal?'<p class="sp-note">Изменение с '+p.start+' · 0 ₽. Выполнение цели по обороту пока не подтверждено.</p>':''}
    ${metrics(store,p.fraction)}
    <p class="sp-note">${p.fromReceipts?'По чекам за день на '+p.asOf+' МСК. Оборот за месяц сверен со строкой «Итого».':'Факт за смену — разница между загрузками в '+p.start+' и '+p.asOf+' МСК.'} Черта на шкале показывает, сколько времени прошло к последней загрузке.</p>
    ${team.length?`<details class="sp-team" data-sp="team">
      <summary>Сотрудники в смене · ${team.length}</summary>
      <p class="sp-note">${byHours?'Цели по категориям распределены пропорционально часам продавцов.':'Цели рассчитаны по личным остаткам.'} Темп рассчитан по времени работы магазина.</p>
      ${team.map(e=>`<details class="sp-person" data-sp="seller-${esc(e.name)}"><summary>
        <span>${esc(e.name)}</span><span>Оборот ${equal&&e.actual?.turnover===0?'без изменений':number(e.rows.turnover.fact)+' · '+pct(e.rows.turnover.done)}</span>
      </summary>${metrics(e.rows,p.fraction)}</details>`).join('')}
    </details>`:'<p class="sp-note">Нет сотрудников в смене по графику.</p>'}
    <details class="sp-help" data-sp="help"><summary>Как считается темп</summary>
      <p class="sp-note">Сравниваем продажи за смену с той частью дневной цели, которая соответствует прошедшему времени. Остаток делим на часы до 21:00. Прогноз предполагает, что средняя скорость продаж сохранится. Возвраты и исправления отчёта тоже влияют на факт. Отрицательные продажи не экстраполируем.</p>
    </details>
  </div>`
}

const notices={
  stale:'Сегодня ещё нет отчёта. Нужны утренние показатели и следующая загрузка 1С.',
  'no-opening':'Нет утреннего отчёта до 11:00 МСК. Загрузите полный отчёт за месяц с датами чеков и строкой «Итого».',
  incomplete:'Для расчёта нужна строка «Итого» с оборотом.',
  opening:'Утренний отчёт принят. После следующей загрузки в рабочее время здесь появятся продажи за смену.',
}

export function drawPulse(root,p,byHours,compact=false) {
  if(!p) {root.replaceChildren();return}
  const details=()=>[...root.querySelectorAll('details[data-sp]')]
  const opened=new Set(details().filter(d=>d.open).map(d=>d.dataset.sp))
  const focus=root.contains(document.activeElement)?document.activeElement.parentElement.dataset.sp:null
  const ready=p.state==='ready'
  if(!details().length && !compact)opened.add('main')
  const short=ready?`${p.asOf} МСК · ${!p.fromReceipts&&p.store.actual.turnover===0?'Оборот без изменений':'Оборот '+money(p.store.actual.turnover)}`
    : p.state==='opening'?`${p.start} МСК · Ждём обновления`:'Недостаточно данных'
  root.innerHTML=`<details class="sp-shell" data-sp="main">
    <summary><span class="sp-title"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M1 12h6l3-9 4 18 3-9h6"/></svg>Пульс смены</span>
      <span class="sp-time">${short}</span></summary>
    ${ready?content(p,byHours):`<p class="sp-wait">${notices[p.state]}</p>`}
  </details>`
  for(const d of details()){
    d.open=opened.has(d.dataset.sp)
    if(d.dataset.sp===focus)d.querySelector('summary').focus({preventScroll:true})
  }
}
