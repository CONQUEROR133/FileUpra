import { escapeHtml as esc, sheetHeading, closeIcon } from './view-utils.js'
import { person } from './insights.js'
import { money, date, pct, stat, overview } from './overview.js'
import { metrics as columns } from './forecast-summary.js'
import { setupForecast } from './forecast-entry.js'
import { setupBriefing } from './briefing.js'
import { storeAnalysis } from './analysis-view.js'
import { validGoalsResponse } from './goals-response.js'

const exact = new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'})
const share = new Intl.NumberFormat('ru-RU',{style:'percent',maximumFractionDigits:4})
const target = (n,precise=false,monthly=false) => {
  if (!Number.isFinite(n)) return '—'
  const value = precise ? exact.format(Math.abs(n)) : money(Math.abs(n))
  if(n>=0) return value
  return monthly ? `<span class="over">Сверх плана · ${value}</span>`
    : `<span class="over">Выполнено</span>`
}

function allocationDetails(r,daily,values) {
  const breakdown = []
  function excess(name,goals,precise=false) {
    for(const [key,value] of Object.entries(goals??{})){
      if(!(value<0)) continue
      const label=columns[key]??{turnover120:'Оборот до 120%',base:'Основа',serviceWork:'Услуги',insurance:'Страховки'}[key]
      if(label)breakdown.push(`${esc(name)} · ${label.toLowerCase()} · −${precise?exact.format(-value):money(-value)}`)
    }
  }
  excess('Магазин',values)
  if(daily)for(const e of daily.team) excess(e.name,{turnover:e.target},true)
  else for(const e of r.employees) excess(e.name,e.values)
  const shifts=daily ? [] : r.employees.filter(e=>e.shiftToday && Number.isFinite(e.share))
  return (shifts.length ? `<p>Доля личного остатка на сегодня</p><ul>${shifts.map(e=>
    `<li>${esc(e.name)} · ${share.format(e.share)}</li>`).join('')}</ul>` : '') +
    (breakdown.length ? `<p>План выполнен. Отрицательные значения по формуле</p><ul>${breakdown.map(row=>`<li>${row}</li>`).join('')}</ul>` : '')
}

function shiftDetails(r,daily,values) {
  const active = r.employees.filter(e=>e.shiftToday)
  const sum = daily ? daily.team.reduce((a,e)=>a+(e.target??0),0)
    : active.reduce((a,e)=>a+(e.values?.turnover??NaN),0)
  const complete = active.length && !r.employees.some(e=>e.shiftToday==null) && Number.isFinite(sum)
  const goal = values.turnover
  const coverage = complete && Number.isFinite(goal)
    ? `В смене ${active.length} · сумма целей ${money(sum)} · разница с целью магазина ${money(sum-goal)}. ${goal>0?'Покрытие цели '+pct(sum/goal*100)+'.':''}`
    : 'Для проверки покрытия цели нужны график и личные планы.'
  const method = daily
    ? `Вес дня ${share.format(daily.weight)}. Доля остатка плана ${share.format(daily.share ?? daily.weight)}. Учтён оборот ${money(daily.fact)}. Всего часов продавцов — ${daily.totalHours}. Управляющий в распределение не входит. Смена 10М — 10 часов.`
    : `${r.dayWeight?`Вес дня ${share.format(r.dayWeight)}. Доля оставшегося плана ${share.format(r.dayWeight/r.remainingWeight)}. `:''}Для каждого продавца учтены оставшиеся смены.`
  return `<dl class="pair">${daily ?
    stat('Основа',target(values.base))+stat('Услуги',target(values.serviceWork))+stat('Страховки',target(values.insurance))
    : stat('Оборот до 120%',target(values.turnover120))}</dl>
    <p>${daily?'Сервисы включают услуги и страховки. ':''}${method}</p><p>${coverage}</p>
    ${daily && Number.isFinite(daily.hourly)?`<p>План на час · ${exact.format(daily.hourly)}</p>`:''}
    ${allocationDetails(r,daily,values)}`
}

function table(title,labels,records) {
  return `<table class="sales-table roster" aria-label="${title}">
    <thead><tr>${labels.map(l=>`<th scope="col">${l}</th>`).join('')}</tr></thead>
    <tbody>${records.map(([name,...cells])=>`<tr><th scope="row">${name}</th>
      ${cells.map((c,i)=>`<td data-label="${labels[i+1]}"${c==='—'?' class="no-value"':''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`
}

function balances({employees,store}) {
  const fields = {...columns,turnover120:'Оборот до 120%'}
  const all = store ? [...employees,{name:'Магазин',values:store}] : employees
  return table('Остатки до плана за месяц',['Сотрудник',...Object.values(fields)],
    all.map(e=>[esc(e.name),...Object.keys(fields).map(k=>target(e.values[k],false,true))]))
}

function teamTable(result,daily,onlyActive) {
  const employees = result.employees.filter(e=>!onlyActive || e.shiftToday)
  if (!employees.length) return `<p class="notice">${!result.employees.length
    ? 'Добавьте продавцов из отчёта в <a href="#schedule">график</a> и сохраните его.'
    : 'В смене никого нет. Снимите фильтр, чтобы увидеть всех сотрудников.'}</p>`
  const rows = employees.map(e=>{
    const name = esc(e.name)
    const link = result.summary?.people.some(p=>p.name===e.name)
      ? `<button type="button" class="person-link" data-person="${name}">${name}</button>` : name
    const a = daily?.team.find(t=>t.name===e.name)
    if (daily) return [link,a?.hours??'—',a?.hours===0?'Выходной':target(a?.target,true)]
    const off = e.shiftToday===false ? '<span class="staff-off">Выходной</span>' : ''
    return [link+off,
      e.status==='no-shifts'?'Нет смен':e.remaining??'—',...Object.keys(columns).map(k=>target(e.values?.[k]))]
  })
  return table('Цели сотрудников',daily?['Сотрудник','Часы','Оборот']:['Сотрудник','Осталось смен',...Object.values(columns)],rows)
}

export function renderGoals(root,api,loggedIn) {
  root.innerHTML=`
    <header class="overview-head">
      <h1 id="goals-title">Продажи и план</h1>
      <button type="button" class="button button-primary" data-open-brief aria-haspopup="dialog" hidden>Планёрка</button>
      <div class="context"><span data-store></span><span data-updated></span></div>
    </header>
    <dialog class="sheet sa-brief" data-briefing aria-labelledby="brief-title">
      ${sheetHeading('Планёрка','brief-title')}
      <select aria-label="Текст для команды"><option value="morning">Цели на день</option>
        <option value="short">Только цели магазина и смены</option>
        <option value="now">Итог смены на момент отчёта</option></select>
      <div class="brief-source">
        <p data-wait></p>
        <p id="brief-warning" role="alert" aria-hidden="true">Не удалось обновить отчёт. В тексте остались прежние данные.</p>
      </div>
      <textarea readonly aria-label="Сообщение для команды" rows="12"></textarea>
      <div class="row-title"><button class="button button-primary" data-copy-brief>Скопировать текст</button>
        <span role="status"></span></div>
    </dialog>
    <p data-status role="status"></p>
    <section class="surface sales-panel" data-summary aria-labelledby="shift-heading" hidden>
      <div class="row-title sales-method" data-method-row>
        <h2 id="shift-heading">Цели магазина</h2>
        <select data-method aria-label="Способ расчёта целей смены" hidden>
          <option value="hours">По часам · Excel</option><option value="personal">Личные остатки</option>
        </select>
      </div>
      <p class="warning" data-stale hidden></p>
      <div data-day></div>
      <div class="sales-folds">
        <details data-calculation><summary>Расчёт целей</summary>
          <div class="fold-content"><p data-source></p><div data-formula></div></div>
        </details>
        <div class="month-analysis" data-analysis></div>
      </div>
    </section>
    <dialog class="sales-dialog" data-forecast-dialog aria-labelledby="sales-detail-title">
      <form class="sales-dialog-head" method="dialog">
        <h2 id="sales-detail-title"></h2>
        <button type="submit" class="sales-close" aria-label="Закрыть прогноз" autofocus>
          ${closeIcon}
        </button>
      </form>
      <div id="forecast"></div>
      <p class="sales-notice" data-forecast-status role="status" hidden></p>
    </dialog>
    <section class="surface" data-staff aria-labelledby="staff-targets" hidden>
      <div class="row-title"><h2 id="staff-targets">Цели сотрудников</h2>
        <label class="shift-filter"><input type="checkbox" data-on-shift>Только в смене</label></div>
      <div data-team></div>
      <details data-balances hidden><summary>Остатки до плана за месяц</summary><div data-balance-list></div></details>
    </section>
    <dialog class="sheet personal" data-person-dialog aria-labelledby="person-title"></dialog>`
  const get = selector=>root.querySelector(selector)
  const filter=get('[data-on-shift]'), method=get('[data-method]'), info=get('[data-status]')
  const team=get('[data-team]'), summary=get('[data-summary]')
  let data, requestId=0, refreshing=false
  const sales=get('[data-day]')
  const forecast=setupForecast(root,()=>data)
  const plan=()=>method.value==='hours' ? data.daily : null

  const briefing=setupBriefing(root,()=>data,plan)
  function drawTeam() {
    const focused = team.contains(document.activeElement) && document.activeElement.dataset.person
    team.classList.toggle('by-hours',Boolean(plan()))
    team.innerHTML=teamTable(data,plan(),filter.checked)
    if(focused) [...team.querySelectorAll('button')].find(b=>b.dataset.person===focused)?.focus({preventScroll:true})
  }
  function drawShift() {
    const daily=plan()
    const values=daily?.values??data.store?.values
    const focused=sales.contains(document.activeElement) && document.activeElement.dataset.forecast
    sales.innerHTML=data.summary ? overview(data,values) : ''
    if (focused) sales.querySelector('[data-forecast="'+focused+'"]')?.focus({preventScroll:true})
    get('[data-calculation]').hidden=!values
    get('[data-stale]').hidden=true
    if(values){
      get('#shift-heading').textContent='Цели на '+date(data.date,'long')
      get('[data-source]').textContent=daily
        ? daily.source+' · '+(daily.usedDays?'учтены продажи по '+daily.usedDays+' дек.':'начало месяца')
        : 'По данным 1С за '+date(data.reportDate)
      const stale=get('[data-stale]')
      stale.hidden=!daily || daily.usedDays>=Number(data.date.slice(-2))-1
      stale.textContent=stale.hidden?'':'Цели предварительные. Не учтены продажи за вчера.'
      get('[data-formula]').innerHTML=shiftDetails(data,daily,values)
    }
    drawTeam()
  }
  function draw() {
    get('[data-store]').textContent=data.storeName||'Магазин'
    get('[data-updated]').textContent=data.updatedAt?'Обновлено '+new Date(data.updatedAt).toLocaleString('ru-RU',
      {timeZone:'Europe/Moscow',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})+' МСК':''
    get('[data-open-brief]').hidden=!data.store
    get('[data-method-row]').classList.toggle('visually-hidden',!data.daily)
    method.hidden=!data.daily
    if (!data.daily) method.value='hours'
    summary.hidden=!data.summary
    const analysis=get('[data-analysis]')
    const expanded=analysis.querySelector('details')?.open
    const focused=analysis.contains(document.activeElement)
    analysis.innerHTML=data.summary ? storeAnalysis(data) : ''
    const fold=analysis.querySelector('details')
    if(fold) {
      fold.open=Boolean(expanded)
      if(focused) fold.querySelector('summary').focus({preventScroll:true})
    }
    briefing.update()
    get('[data-staff]').hidden=!data.reportDate
    get('[data-balances]').hidden=!data.balances
    get('[data-balance-list]').innerHTML=data.balances?balances(data.balances):''
    drawShift()
    forecast.update()
  }
  function status(html) {
    if(info.dataset.message===html) return
    info.dataset.message=html
    info.innerHTML=html
  }
  async function refresh(background=false, openTurnover=false) {
    if(background && refreshing) return
    const id=++requestId
    refreshing=true
    if(!background && !data) status('Загружаем показатели…')
    if(!background) root.setAttribute('aria-busy','true')
    try {
      const result=await api('/goals',{signal:AbortSignal.timeout(15000)})
      if(id!==requestId) return
      if(!validGoalsResponse(result)) {
        throw new Error('Сервер вернул неполные данные обзора. Повторите обновление.')
      }
      forecast.setOutdated(false)
      briefing.setOutdated(false)
      if(JSON.stringify(data)!==JSON.stringify(result)){
        data=result
        draw()
      }
      if(openTurnover && !root.hidden) forecast.open('turnover')
      if(!data.reportDate || !data.store) {
        const reason=data.reportDate?'В отчёте нет строки «Итого». Вставьте отчёт вместе с итогами магазина.':'За этот месяц пока нет данных. Добавьте отчёт из 1С вместе со строкой «Итого».'
        status(`<div class="empty-report"><p>${reason}</p><a class="button button-primary" href="#report">Добавить отчёт</a></div>`)
      } else {
        const warnings=[]
        if(data.summary?.stale) warnings.push('Отчёт старше одного дня. Проверьте дату отчёта в разделе «План и факт».')
        if(data.dayOne) warnings.push('В первый день месяца формула Excel не рассчитывает цели продавцов.')
        status(warnings.join(' '))
      }
    } catch(error) {
      if(id===requestId) {
        forecast.setOutdated(true)
        briefing.setOutdated(true)
        status(esc(error.message)+(data?' Показаны последние загруженные данные.':''))
      }
    } finally {
      if(id===requestId) {
        refreshing=false
        root.removeAttribute('aria-busy')
      }
    }
  }
  method.onchange=drawShift
  filter.onchange=drawTeam
  team.onclick=e=>{
    const name=e.target.closest('[data-person]')?.dataset.person
    if(name) void person(get('[data-person-dialog]'),data,name,api)
  }
  setInterval(()=>{if(loggedIn() && !document.hidden && !root.hidden) void refresh(true)},5000)
  return refresh
}
