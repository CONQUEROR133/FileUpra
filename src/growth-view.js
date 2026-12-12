import { currentReports, growthReport, indicators } from './growth.js'
import { escapeHtml as esc } from './view-utils.js'
import { today } from './model.js'

const dateLabel = d => d.split('-').reverse().join('.')
const decimal = new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2})
const percent = (n, digits) => n === null ? '—' : n.toLocaleString('ru-RU',{maximumFractionDigits:digits})+'%'
function points(n) {
  if (n === null) return '—'
  const value = Math.abs(n)
  const amount = value > 0 && value < .005
    ? value.toLocaleString('ru-RU',{maximumSignificantDigits:2}) : decimal.format(value)
  return (n < 0 ? '−' : n > 0 ? '+' : '') + amount + ' п.п.'
}
const field = (label,value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`
const option = (value,label) => `<option value="${esc(value)}">${esc(label)}</option>`
const empty = 'Нет данных для расчёта'

function metric(m, trend) {
  const change = trend?.changes[m.key]
  const digits = m.delta && Math.abs(m.delta)<.01 ? 6 : 2
  const reason = m.delta === null ? empty : m.delta < 0 ? 'Доля ниже плана' : m.delta > 0 ? 'Выше плана' : 'План выполнен'
  const status = m.delta === null ? 'missing' : m.delta < 0 ? 'below' : 'met'
  const detail = Number.isFinite(change) && Math.abs(change) >= .005
    ? ' · '+(change > 0 ? 'недобор сократился на ' : 'недобор вырос на ')+points(Math.abs(change)).replace('+','')
    : ''
  const note = status === 'below' && m.delta-change >= 0 ? ' · ранее в норме' : detail
  return `<li class="gr-line gr-${status}">
    <div><strong>${m.label}</strong><small>${reason}${note}</small></div>
    <dl>${field('План',percent(m.plan,digits))}${field('Факт',percent(m.fact,digits))}${field('Отклонение',points(m.delta))}</dl>
  </li>`
}

function lines(items, trend) {
  return `<ul class="gr-lines">${items.map(item => metric(item,trend)).join('')}</ul>`
}

function compact(title, groups, key) {
  if (!groups.length) return ''
  return `<details class="gr-box gr-fold">
    <summary>${title}</summary>
    ${groups.map(g=>`<h3>${esc(g.name || 'Магазин')}</h3>${lines(g[key])}`).join('')}
  </details>`
}

export function growthContent(row, previous, filter) {
  const {store, people, attention, missing, met, trend, allMet} = growthReport(row,previous,filter)
  const worst = store.below[0]
  const valid = store.below.length+store.met.length
  const checked = people.filter(p => p.below.length || p.met.length).length
  const heading = allMet ? 'Все показатели в норме'
    : worst ? 'Главный недобор · '+worst.label
    : !valid ? empty : attention.length ? 'Проверьте личные показатели' : 'Часть показателей без данных'
  const trendValue = trend ? `${trend.before} → ${trend.now}` : '—'
  const trendNote = trend
    ? `Ниже плана из ${trend.count} сопоставимых · с ${dateLabel(previous.date)}`
    : 'Нет предыдущего сопоставимого отчёта'
  return `<section class="gr-box gr-top" aria-label="Сводка">
    <div class="gr-lead"><h2>${heading}</h2>${worst ? `<strong class="gr-negative"><span class="visually-hidden">Отклонение </span>${points(worst.delta)}</strong>`:''}</div>
    <dl class="gr-stats">
      ${field('Ниже плана в магазине',`${valid ? store.below.length+' из '+valid : '—'}<small>Показатели с данными</small>`)}
      ${field('Требуют внимания',`${checked ? attention.length+' из '+checked : '—'}<small>Сотрудники с данными</small>`)}
      ${field('Динамика магазина',`${trendValue}<small>${trendNote}</small>`)}
    </dl>
    ${missing.length?'<p class="gr-note">Не все доли удалось рассчитать. <a href="#growth" data-jump>Показать пропуски</a></p>':''}
  </section>
  <section class="gr-box"><h2>Зоны роста магазина</h2>
    ${worst ? lines(store.below,trend) : `<p class="gr-note">${valid ? 'Среди рассчитанных долей магазина нет недобора.' : empty}</p>`}
  </section>
  <section class="gr-box"><h2>Зоны роста сотрудников</h2>
    ${attention.map(p=>`<details class="gr-person">
      <summary><span>${esc(p.name)}</span><small>Ниже плана · ${p.below.length}</small></summary>
      ${lines(p.below)}
    </details>`).join('') || `<p class="gr-note">${checked ? 'Среди рассчитанных личных долей нет недобора.' : empty}</p>`}
  </section>
  ${compact('В норме',met,'met')}
  ${compact(empty,missing,'missing')}
  <details class="gr-box gr-fold"><summary>Как считаются доли</summary>
    <p>План — доля категории в плановом обороте. Факт — доля в фактическом обороте. Отклонение — факт минус план в процентных пунктах. У каждого сотрудника свой оборот и свой план.</p>
    <p>Сервисы включают услуги и страховки. Доли не складываются. Динамика показывает число показателей ниже плана на предыдущую и выбранную даты в этом месяце. Используются последние версии отчётов.</p>
    <p>При отсутствии суммы или положительного оборота долю рассчитать нельзя. Нулевые продажи категории при положительном обороте дают 0%.</p>
  </details>`
}

export function renderGrowth(container,api) {
  container.innerHTML=`<header class="overview-head">
      <h1 class="section-heading" id="growth-title">Зоны роста</h1>
      <button class="button button-quiet" data-refresh-growth>Обновить</button>
    </header>
    <div class="gr-filters">
      <label>Месяц<input type="month" value="${today().slice(0,7)}"></label>
      <label>Магазин<select data-shop></select></label>
      <label>Дата отчёта<select data-asof></select></label>
      <label>Показатель<select data-kpi>${option('all','Все показатели')}${indicators.map(([key,label])=>option(key,label)).join('')}</select></label>
    </div>
    <p role="status" class="gr-status"></p><div class="gr-results"></div>`
  const find = s=>container.querySelector(s)
  const month=find('input'), shop=find('[data-shop]'), asof=find('[data-asof]'), kpi=find('[data-kpi]')
  const status=find('[role=status]'), results=find('.gr-results')
  let rows=[], request=0
  function draw(){
    const available=rows.filter(r=>r.store===shop.value)
    const i=available.findIndex(r=>r.date===asof.value)
    if(i<0) return
    results.innerHTML=growthContent(available[i],available[i+1],kpi.value)
    status.textContent='С начала месяца по '+dateLabel(asof.value)+' · доли в обороте'
    const jump=find('[data-jump]')
    if(jump) jump.onclick=e=>{
      e.preventDefault()
      const box=find('.gr-missing').closest('details')
      box.open=true
      box.querySelector('summary').focus()
    }
  }
  function dates(keep){
    const old=asof.value
    const available=rows.filter(r=>r.store===shop.value)
    asof.innerHTML=available.map(r=>option(r.date,dateLabel(r.date))).join('')
    if(keep && available.some(r=>r.date===old)) asof.value=old
    draw()
  }
  async function load(keep=false){
    const id=++request
    const saved=shop.value
    const latest=asof.selectedIndex===0
    shop.disabled=asof.disabled=true
    results.replaceChildren()
    rows=[]
    status.textContent='Загружаем отчёты…'
    try {
      if(!/^\d{4}-\d{2}$/.test(month.value)) throw Error('Выберите месяц.')
      const {list}=await api('/history?month='+month.value,{signal:AbortSignal.timeout(15000)})
      if(id!==request) return
      rows=currentReports(list)
      const shops=[...new Set(rows.map(r=>r.store))]
      shop.innerHTML=shops.map(s=>option(s,s||'Магазин без названия')).join('')
      if(!rows.length) {
        asof.replaceChildren()
        status.textContent=empty+'. За этот месяц нет отчётов.'
        results.innerHTML='<a href="#report">Добавить отчёт в «План / факт»</a>'
        return
      }
      if(shops.includes(saved))shop.value=saved
      shop.disabled=asof.disabled=false
      dates(keep && !latest)
    } catch(e) {
      if(id!==request)return
      shop.replaceChildren()
      asof.replaceChildren()
      status.textContent=e.message+' Попробуйте обновить данные.'
    }
  }
  month.onchange=()=>load()
  shop.onchange=()=>dates(false)
  kpi.onchange=asof.onchange=draw
  find('[data-refresh-growth]').onclick=()=>load(true)
  return ()=>load(true)
}
