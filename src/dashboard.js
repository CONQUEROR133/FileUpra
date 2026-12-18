import { escapeHtml as esc } from './view-utils.js'
import { message, person } from './insights.js'
import { money, date, pct, stat, overview } from './overview.js'
import { setupBriefing } from './briefing.js'
import { storeAnalysis } from './analysis-view.js'
import { drawPulse } from './pulse-view.js'

const exact = new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'})
const share = new Intl.NumberFormat('ru-RU',{style:'percent',maximumFractionDigits:4})
const columns = {turnover:'Оборот',accessories:'Аксессуары',services:'Сервисы'}
const target = (n,precise=false,monthly=false) => {
  if (!Number.isFinite(n)) return '—'
  const value = precise ? exact.format(Math.abs(n)) : money(Math.abs(n))
  if(n>=0) return value
  return monthly ? `<span class="over">Сверх плана · ${value}</span>`
    : `<span class="over">План выполнен</span><span class="subline">Расчёт · −${value}</span>`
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
    ${daily && Number.isFinite(daily.hourly)?`<p>План на час · ${exact.format(daily.hourly)}</p>`:''}`
}

function table(title,labels,records) {
  return `<table class="sales-table roster" aria-label="${title}">
    <thead><tr>${labels.map(l=>`<th scope="col">${l}</th>`).join('')}</tr></thead>
    <tbody>${records.map(([name,...cells])=>`<tr><th scope="row">${name}</th>
      ${cells.map((c,i)=>`<td data-label="${labels[i+1]}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`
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
    const note = e.share!=null ? (e.shiftToday?share.format(e.share)+' остатка':'Сегодня выходной') : ''
    return [link+(note?`<span class="subline">${note}</span>`:''),
      e.status==='no-shifts'?'Нет смен':e.remaining??'—',...Object.keys(columns).map(k=>target(e.values?.[k]))]
  })
  return table('Цели сотрудников',daily?['Сотрудник','Часы','Оборот']:['Сотрудник','Осталось смен',...Object.values(columns)],rows)
}

export function renderGoals(root,api,loggedIn) {
  root.innerHTML=`
    <header class="overview-head">
      <div><h1 id="goals-title">Продажи и план</h1>
        <div class="context"><span data-store></span><span data-updated></span>
          <button type="button" class="icon-action" data-refresh title="Обновить данные" aria-label="Обновить данные">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 5v5h-5M4 19v-5h5m11-4a8 8 0 0 0-15-2m-1 6a8 8 0 0 0 15 2"/></svg>
          </button>
        </div>
      </div>
      <div class="sa-actions" hidden>
      <button type="button" class="button button-quiet" data-open-brief aria-haspopup="dialog">Планёрка</button>
      <button class="button button-primary" data-copy hidden title="Скопировать цели магазина и смены для Telegram">
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 5V3H4v13h1"/></svg>
        <span>Скопировать цели</span>
      </button>
      </div>
    </header>
    <dialog class="sheet sa-brief" data-briefing aria-labelledby="brief-title">
      <div class="row-title"><h2 id="brief-title">Планёрка</h2>
        <form method="dialog"><button class="button button-quiet">Закрыть</button></form></div>
      <select aria-label="Текст для команды"><option value="morning">Цели на день</option>
        <option value="now">Итог смены на момент отчёта</option></select>
      <p data-wait>Для промежуточного итога нужны утренний и дневной отчёты за сегодня.</p>
      <textarea readonly aria-label="Сообщение для команды" rows="12"></textarea>
      <div class="row-title"><button class="button button-primary" data-copy-brief>Скопировать текст</button>
        <span role="status"></span></div>
    </dialog>
    <p class="visually-hidden" data-copied role="status"></p>
    <p data-status role="status"></p>
    <div data-pulse></div>
    <section class="surface" data-summary aria-label="Выполнение плана за месяц" hidden></section>
    <section class="surface" data-day aria-labelledby="shift-heading" hidden>
      <div class="row-title"><h2 id="shift-heading"></h2>
        <select data-method aria-label="Способ расчёта целей смены" hidden>
          <option value="hours">По часам · Excel</option><option value="personal">Личные остатки</option>
        </select>
      </div>
      <p class="hint" data-source></p>
      <p class="warning" data-stale hidden></p>
      <dl class="shift-targets" data-metrics></dl>
      <details><summary>Как рассчитаны цели</summary><div class="fold-content" data-formula></div></details>
    </section>
    <section class="surface" data-staff aria-labelledby="staff-targets" hidden>
      <div class="row-title"><h2 id="staff-targets">Цели сотрудников</h2>
        <label class="shift-filter"><input type="checkbox" data-on-shift>Только в смене</label></div>
      <div data-team></div>
      <details data-balances hidden><summary>Остатки до плана за месяц</summary><div data-balance-list></div></details>
    </section>
    <dialog class="sheet" data-person-dialog aria-label="Показатели сотрудника"></dialog>`
  const get = selector=>root.querySelector(selector)
  const filter=get('[data-on-shift]'), method=get('[data-method]'), info=get('[data-status]')
  const copy=get('[data-copy]'), team=get('[data-team]'), summary=get('[data-summary]')
  let data, timer, requestId=0, refreshing=false
  const plan=()=>method.value==='hours' ? data.daily : null

  const updateBriefing=setupBriefing(root,()=>data,plan)
  function drawTeam() {
    const focused = team.contains(document.activeElement) && document.activeElement.dataset.person
    team.innerHTML=teamTable(data,plan(),filter.checked)
    if(focused) [...team.querySelectorAll('button')].find(b=>b.dataset.person===focused)?.focus({preventScroll:true})
  }
  function drawShift() {
    const daily=plan()
    drawPulse(get('[data-pulse]'),data.pulse,!!daily)
    const values=daily?.values??data.store?.values
    if(values){
      get('#shift-heading').textContent='Цели на '+date(data.date,'long')
      get('[data-source]').textContent=daily
        ? daily.source+' · '+(daily.usedDays?'учтены продажи по '+daily.usedDays+' дек.':'начало месяца')
        : 'По данным 1С за '+date(data.reportDate)
      const stale=get('[data-stale]')
      stale.hidden=!daily || daily.usedDays>=Number(data.date.slice(-2))-1
      stale.textContent=stale.hidden?'':'Цели предварительные. Не учтены продажи за вчера.'
      get('[data-metrics]').innerHTML=Object.entries(columns).map(([k,label])=>stat(label,target(values[k]))).join('')
      get('[data-formula]').innerHTML=shiftDetails(data,daily,values)
    }
    drawTeam()
  }
  function draw() {
    get('[data-store]').textContent=data.storeName||'Магазин'
    get('[data-updated]').textContent=data.updatedAt?'Отчёт обновлён '+new Date(data.updatedAt).toLocaleString('ru-RU',
      {timeZone:'Europe/Moscow',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})+' МСК':''
    get('.sa-actions').hidden=copy.hidden=get('[data-day]').hidden=!data.store
    method.hidden=!data.daily
    if (!data.daily) method.value='hours'
    summary.hidden=!data.summary
    const open=new Set([...summary.querySelectorAll('details[open]')].map(d=>d.dataset.fold))
    const focused=summary.contains(document.activeElement) && document.activeElement.closest('details')?.dataset.fold
    summary.innerHTML=data.summary?overview(data)+storeAnalysis(data):''
    for (const fold of summary.querySelectorAll('details')) {
      fold.open=open.has(fold.dataset.fold)
      if (focused===fold.dataset.fold) fold.querySelector('summary').focus({preventScroll:true})
    }
    updateBriefing()
    get('[data-staff]').hidden=!data.reportDate
    get('[data-balances]').hidden=!data.balances
    get('[data-balance-list]').innerHTML=data.balances?balances(data.balances):''
    drawShift()
  }
  function status(html) {
    if(info.dataset.message===html) return
    info.dataset.message=html
    info.innerHTML=html
  }
  async function refresh(background=false) {
    if(background && refreshing) return
    const id=++requestId
    refreshing=true
    if(!background && !data) status('Загружаем показатели…')
    get('[data-refresh]').setAttribute('aria-busy','true')
    try {
      const result=await api('/goals',{signal:AbortSignal.timeout(15000)})
      if(id!==requestId) return
      if(JSON.stringify(data)!==JSON.stringify(result)){
        data=result
        draw()
      }
      if(!data.reportDate || !data.store) {
        const reason=data.reportDate?'В отчёте нет строки «Итого». Вставьте отчёт вместе с итогами магазина.':'За этот месяц пока нет данных. Добавьте отчёт из 1С вместе со строкой «Итого».'
        status(`<div class="empty-report"><p>${reason}</p><a class="button button-primary" href="#report">Добавить отчёт</a></div>`)
      } else {
        const warnings=[]
        if(data.summary?.stale) warnings.push('Отчёт старше одного дня. Проверьте дату показателей в разделе «План / факт».')
        if(data.dayOne) warnings.push('В первый день месяца формула Excel не рассчитывает цели продавцов.')
        status(warnings.join(' '))
      }
    } catch(error) {
      if(id===requestId) status(esc(error.message)+(data?' Показаны последние загруженные данные.':''))
    } finally {
      if(id===requestId) {
        refreshing=false
        get('[data-refresh]').removeAttribute('aria-busy')
      }
    }
  }
  method.onchange=drawShift
  filter.onchange=drawTeam
  team.onclick=e=>{
    const name=e.target.closest('[data-person]')?.dataset.person
    if(name) void person(get('[data-person-dialog]'),data,name,api)
  }
  copy.onclick=async()=>{
    const text=message(data,plan())
    try {
      await navigator.clipboard.writeText(text)
      clearTimeout(timer)
      get('[data-copied]').textContent='Цели скопированы'
      copy.querySelector('span').textContent='Скопировано'
      timer=setTimeout(()=>{
        get('[data-copied]').textContent=''
        copy.querySelector('span').textContent='Скопировать цели'
      },2500)
    } catch { prompt('Скопируйте текст целей',text) }
  }
  get('[data-refresh]').onclick=()=>void refresh()
  setInterval(()=>{if(loggedIn() && !document.hidden && !root.hidden) void refresh(true)},5000)
  return refresh
}
