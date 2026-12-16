import { growthReport, indicators } from './growth.js'
import { escapeHtml as esc } from './view-utils.js'
import { drawPulse } from './pulse-view.js'
import { money } from './overview.js'

const empty = 'Нет данных для расчёта'
const decimal = new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2})
const percent = (n, digits) => n.toLocaleString('ru-RU',{maximumFractionDigits:digits})+'%'
function points(n) {
  const value = Math.abs(n)
  const amount = value > 0 && value < .005
    ? value.toLocaleString('ru-RU',{maximumSignificantDigits:2}) : decimal.format(value)
  return (n < 0 ? '−' : n > 0 ? '+' : '') + amount + ' п.п.'
}

function recoveryLine(m) {
  const r=m.recovery
  if (!r) return ''
  if (r.extra) return `<div class="gr-recovery">${r.minimum===null
    ? 'Восстановить долю одними продажами этой категории нельзя.'
    : 'Нужен оборот сверх плана. Минимум '+money(Math.ceil(r.minimum))+' дополнительных продаж, если все они в этой категории.'}</div>`
  const amount = r.remaining>100000 ? '≈ '+money(r.per100k)+' на 100 000 ₽ оборота' : 'Из оставшихся '+money(r.remaining)+' оборота'
  return `<div class="gr-recovery"><div>Дальше нужно <b>${percent(r.required,r.required<0.01?5:2)}</b> оборота</div>
    <span>${amount} · всего ещё <b>${money(Math.ceil(r.needed))}</b></span></div>`
}

function metric(m, highlight=false) {
  const digits = m.delta && Math.abs(m.delta)<.01 ? 6 : 2
  const gap = m.delta < 0
  const progress = gap && m.plan > 0 ? Math.max(0,100*m.fact/m.plan) : null
  return `<li class="gr-line gr-${gap?'below':'met'}${highlight?' gr-focus':''}">
    ${highlight?'<div class="gr-caption">Самый большой недобор</div>':''}
    <div class="gr-pair"><strong>${m.label}</strong>
      <b><span class="visually-hidden">Отклонение </span>${points(m.delta)}</b></div>
    ${progress===null?'':`<div class="gr-track" aria-hidden="true"><i style="width:${progress}%"></i></div>`}
    <div class="gr-amounts"><span>Факт <b>${percent(m.fact,digits)}</b></span><span>План <b>${percent(m.plan,digits)}</b></span></div>
    ${recoveryLine(m)}
  </li>`
}

function breakdown(group, shop=false) {
  const {below, met, missing} = group
  const focus = shop && below.length > 1
  const heading = (label,style)=>`<h3 class="gr-sub ${style}">${label}</h3>`
  return `${below.length?`${focus?'':heading('Ниже плана','gr-red')}
    <ul>${below.map((m,i)=>metric(m,focus && !i)).join('')}</ul>`:''}
    ${met.length?`${heading('План выполнен','gr-green')}
    <ul>${met.map(m=>metric(m)).join('')}</ul>`:''}
    ${missing.length?`<div class="gr-unknown">${heading(empty,'')}<p>${missing.map(m=>m.label).join(', ')}</p></div>`:''}`
}

function impact(p) {
  if(!p.below.length)return ''
  if(!p.below.some(m=>['accessories','services'].includes(m.key)))
    return '<p class="gr-foot">Отдельного коэффициента премии для этой доли нет.</p>'
  const r=p.risk
  if(!r)return '<p class="gr-foot">Для сравнения премий нужны личные планы, продажи, грейд и достижимый состав продаж.</p>'
  return `<div class="gr-impact"><b>${r.loss>0?'Разница в зарплате · −'+decimal.format(r.loss)+' ₽':'При таком обороте разницы в премии нет'}</b>
    <div>Оборот в обоих случаях · ${money(r.turnover)}</div>
    <div>При текущих долях · ${decimal.format(r.low)} ₽ премии</div>
    <div>При закрытии планов · ${decimal.format(r.high)} ₽ премии</div></div>`
}

function person(p) {
  const primary = p.below[0]
  const partial = p.missing.length > 0
  const count = p.below.length
  const note = primary ? `Ниже плана · ${count} из ${count+p.met.length}`
    : !p.met.length ? empty : partial ? 'Есть показатели без данных' : 'План выполнен'
  const style = primary ? 'gr-red' : partial ? '' : 'gr-green'
  return `<details class="gr-person">
    <summary><span class="gr-name">${esc(p.name)}</span>
      <span class="gr-preview ${style}">${note}</span>
      ${primary?`<span class="gr-priority">Главный недобор · ${primary.label}</span>`:''}
      ${partial && (primary || p.met.length)?`<span class="gr-priority">Нет данных · ${p.missing.map(m=>m.label).join(', ')}</span>`:''}
      ${p.risk?.loss>0?'<span class="gr-priority gr-red">Под риском '+decimal.format(p.risk.loss)+' ₽ премии</span>':''}
    </summary>
    <div class="gr-details">${impact(p)}${breakdown(p)}</div>
  </details>`
}

function singleMetric(p) {
  const m = p.below[0] ?? p.met[0]
  if (!m) return `<li class="gr-person gr-line gr-unknown"><strong>${esc(p.name)}</strong><p>${empty}</p></li>`
  const digits = m.delta && Math.abs(m.delta)<.01 ? 6 : 2
  return `<li class="gr-person gr-line ${m.delta<0?'gr-below':'gr-met'}">
    <strong>${esc(p.name)}</strong>
    <div class="gr-pair"><span>${m.delta<0?'Ниже плана':'План выполнен'}</span>
      <b><span class="visually-hidden">Отклонение </span>${points(m.delta)}</b></div>
    <div class="gr-amounts"><span>Факт <b>${percent(m.fact,digits)}</b></span><span>План <b>${percent(m.plan,digits)}</b></span></div>
    ${impact(p)}${recoveryLine(m)}
  </li>`
}

export function growthContent(row, filter='all') {
  const {store, people, attention, checked, allMet} = growthReport(row,filter)
  const n = store.below.length
  const valid = n + store.met.length
  const status = !valid ? empty : n ? `Ниже плана · ${n} из ${valid}`
    : store.missing.length ? 'Часть показателей без данных' : 'План выполнен'
  const staff = !checked.length ? empty : attention.length
    ? `Недобор у ${attention.length} из ${checked.length}`
    : people.some(p=>p.missing.length) ? 'Часть показателей без данных' : 'План выполнен'
  return `${allMet?'<p class="gr-banner gr-green">Все показатели в норме</p>':''}
    <div class="gr-grid">
      <section class="gr-box gr-store">
        <div class="gr-lead"><h2>Магазин</h2>${filter==='all' && valid? `<span>${status}</span>`:''}</div>
        ${n || attention.length?'<p class="gr-context">Расчёт восстановления долей при выполнении плана оборота на 100%.</p>':''}
        ${breakdown(store,true)}
        ${filter==='all' && valid?'<p class="gr-foot">В сервисы уже входят услуги и страховки.</p>':''}
      </section>
      <section class="gr-box gr-team">
        <div class="gr-lead"><h2>Сотрудники</h2>${people.length?`<span>${staff}</span>`:''}</div>
        ${attention.length?'<p class="gr-context">Сравниваем премию V2 при одинаковом обороте и оплате часов. На неё влияют аксессуары и сервисы. Оценки по фильтрам не складываются. Итог — по 1С.</p>':''}
        ${!people.length ? `<p class="gr-foot">${empty}</p>` : filter==='all'
          ? people.map(person).join('') : `<ul>${people.map(singleMetric).join('')}</ul>`}
      </section>
    </div>
    <details class="gr-help"><summary>Как читать показатели</summary>
      <p>«Дальше нужно» — доля категории в оставшихся продажах до 100% плана оборота. Делим остаток плана категории на остаток плана оборота. Для сотрудника берём его личные суммы. Если оборот превысит план, ориентир изменится.</p>
      <p>Факт показывает, какую долю оборота дали продажи категории. План показывает целевую долю. У каждого сотрудника свой план и оборот.</p>
      <p>Вычитаем план из факта. Например, при факте 9% и плане 11% до цели не хватает 2 процентных пунктов (−2 п.п.). Полоска показывает, какая часть цели достигнута.</p>
      <p>В итогах учитываются только показатели с данными. Если оборот равен нулю или в отчёте нет нужных сумм, рассчитать долю нельзя.</p>
    </details>`
}

export function renderGrowth(container,api,signedIn) {
  container.innerHTML=`<header class="gr-head">
    <div><h1 class="section-heading" id="growth-title">Зоны роста</h1>
      <p>Архангельск · Доли в обороте с начала месяца</p></div>
    <select data-kpi aria-label="Показатель"><option value="all">Все показатели</option>
      ${indicators.map(([key,label])=>`<option value="${key}">${label}</option>`).join('')}</select>
    <button class="button button-quiet" data-refresh-growth>Обновить</button>
    </header>
    <p role="status" class="gr-status"></p><div data-pulse></div><div class="gr-results"></div>`
  const find = s=>container.querySelector(s)
  const kpi=find('[data-kpi]'), button=find('[data-refresh-growth]')
  const status=find('[role=status]'), results=find('.gr-results')
  let row, loading=false
  function draw(){
    if(!row || row.empty) return
    const key = d=>d.querySelector('.gr-name')?.textContent ?? 'help'
    const opened = new Set([...results.querySelectorAll('details[open]')].map(key))
    const focus = document.activeElement?.closest('#growth details')
    results.innerHTML=growthContent(row,kpi.value)
    for (const d of results.querySelectorAll('details')) {
      d.open=opened.has(key(d))
      if(focus && key(focus)===key(d))d.querySelector('summary').focus({preventScroll:true})
    }
  }
  async function load(){
    if(loading || !signedIn())return
    loading=true
    button.setAttribute('aria-busy','true')
    if(!row)status.textContent='Загружаем показатели…'
    try {
      const current=await api('/growth',{signal:AbortSignal.timeout(15000)})
      status.textContent=''
      if(JSON.stringify(current)===JSON.stringify(row))return
      row=current
      drawPulse(find('[data-pulse]'),row.pulse,!!row.pulse?.store?.hours,true)
      if(row.empty){
        results.innerHTML=`<div class="gr-box">${empty}. <a href="#report">Добавьте отчёт Архангельска за текущий месяц</a></div>`
      } else draw()
    } catch(e) {
      status.textContent=e.message+(row && !row.empty?' Показаны ранее загруженные данные.':' Попробуйте обновить данные.')
    } finally {
      loading=false
      button.removeAttribute('aria-busy')
    }
  }
  button.onclick=load
  kpi.onchange=draw
  const refresh=()=>{ if(!container.hidden && !document.hidden)void load() }
  document.addEventListener('visibilitychange',refresh)
  setInterval(refresh,60000)
  return load
}
