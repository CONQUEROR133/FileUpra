export const money = n => Number.isFinite(n) ? n.toLocaleString('ru-RU',{maximumFractionDigits:0}) + ' ₽' : '—'
export const pct = n => Number.isFinite(n) ? n.toLocaleString('ru-RU',{maximumFractionDigits:2}) + '%' : '—'
export const date = (d,month='short') => new Date(d).toLocaleDateString('ru-RU',{day:'numeric',month,timeZone:'UTC'})
export const stat = (title,value) => `<div><dt>${title}</dt><dd>${value}</dd></div>`
const day = d => Number(d.slice(-2))
const compact = new Intl.NumberFormat('ru-RU',{notation:'compact',maximumFractionDigits:2})

// The card uses the trajectory through the report date. Details retain the full month.
export function series({summary:s,reportDate,trend}) {
  const values = new Map(trend.map(t=>[t.date,t.fact]))
  values.set(reportDate,s.fact)
  let share = 0
  return Array.from({length:s.length},(_,i)=>{
    share += s.weights?.[i] ?? 1/s.length
    const key = reportDate.slice(0,8) + String(i+1).padStart(2,'0')
    const asOf = key === reportDate && Number.isFinite(s.fraction) ? s.share : share
    return { day:i+1, date:key, plan:s.plan>0 ? asOf*s.plan : null, fact:values.get(key) }
  })
}

function plot(rows,id) {
  const facts = rows.filter(r=>Number.isFinite(r.fact))
  if (rows.length < 2 || !facts.length) return '<p class="hint">Полный график плана доступен в деталях.</p>'
  const min = Math.min(0,...facts.map(r=>r.fact))
  const max = Math.max(1,...rows.map(r=>r.plan),...facts.map(r=>r.fact))
  const x = r => (r.day-1)*600/(rows.length-1)
  const y = n => 156-(n-min)*150/(max-min)
  const path = (points,key) => points.map(r=>x(r)+','+y(r[key])).join(' ')
  const ticks = Array.from({length:4},(_,i)=> min+(max-min)*i/3)
  const labels = rows.filter((r,i)=>i===0 || i===rows.length-1 || (i%Math.ceil(rows.length/5)===0 && i < rows.length-2))
  return `<div class="plot" aria-hidden="true">
    ${ticks.map(n=>`<span class="y-tick" style="top:${y(n)/162*100}%">${compact.format(n)}</span>`).join('')}
    <svg viewBox="0 0 600 162" preserveAspectRatio="none">
      <defs><linearGradient id="${id}" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".16"/><stop offset="1" stop-color="currentColor" stop-opacity=".01"/></linearGradient></defs>
      ${ticks.map(n=>`<path d="M0 ${y(n)}h600" stroke="var(--hairline)"/>`).join('')}
      <polygon fill="url(#${id})" points="${x(facts[0])},156 ${path(facts,'fact')} ${x(facts.at(-1))},156"/>
      <polyline fill="none" stroke="var(--muted)" stroke-width="2" stroke-dasharray="6 6" points="${path(rows,'plan')}"/>
      <polyline fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" points="${path(facts,'fact')}"/>
    </svg>
    ${facts.map(r=>`<i style="left:${x(r)/6}%;top:${y(r.fact)/162*100}%" title="${date(r.date)} · ${money(r.fact)}"></i>`).join('')}
    ${labels.map(r=>`<span class="x-tick" style="left:${x(r)/6}%">${r.day}</span>`).join('')}
  </div>`
}

function pace(row) {
  if (![row.plan,row.fact].every(Number.isFinite)) return '<p class="hint">Недостаточно данных для сравнения</p>'
  const gap = Math.round(row.fact-row.plan)
  const text = gap>0 ? 'Выше плана на ' : 'Ниже плана на '
  return `<p class="pace ${gap<0?'behind':'ahead'}">${gap===0?'По плану':text+money(Math.abs(gap))}</p>`
}

export function overview(result) {
  const {summary:s,reportDate} = result
  const rows = series(result)
  const month = new Date(reportDate).toLocaleDateString('ru-RU',{month:'long',timeZone:'UTC'})
  const done = s.plan>0 && Number.isFinite(s.fact) ? s.fact/s.plan*100 : null
  const left = done!==null ? s.plan-s.fact : null
  const toDate = rows.slice(0,day(reportDate))
  const byDate = toDate.at(-1)
  const cutoff = s.fraction === 0
    ? (day(reportDate) > 1 ? 'По '+date(rows[day(reportDate)-2].date)+' включительно' : 'Начало месяца')
    : s.fraction < 1 ? date(reportDate)+' · '+new Date(result.updatedAt).toLocaleTimeString('ru-RU',
      {timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'})+' МСК' : date(reportDate)
  const rate = s.projectedRate === undefined ? s.weighted : s.projectedRate
  return `<div class="month-grid">
    <div class="month-kpi">
      <h2>План на ${month}</h2>
      <p class="completion"><strong>${pct(done)}</strong> ${done===null?'нет расчёта':'выполнено'}</p>
      ${done!==null?`<div class="meter" aria-hidden="true"><div style="width:${Math.max(0,Math.min(done,100))}%"></div></div>`:''}
      <dl class="pair">${stat('Факт 1С',money(s.fact))}${stat('План месяца',money(s.plan))}</dl>
      ${left===null?'<p class="hint">Проверьте план и факт в строке «Итого».</p>':
        `<p class="hint">${left>0?'Осталось до плана':left<0?'Сверх плана':'План выполнен'} ${left?money(Math.abs(left)):''}</p>`}
    </div>
    <div class="month-chart">
      <div class="row-title"><h2>Оборот на ${date(reportDate,'long')}</h2>
        ${s.share===0?'':pace(byDate)}</div>
      <div class="chart-body">
        ${done===null?'':`<p class="legend"><span>Факт</span><span>План</span>С начала месяца, ₽</p>${plot(toDate,'actual-area')}`}
      </div>
      <p class="mobile-plan">План на момент отчёта · ${money(byDate.plan)}</p>
    </div>
  </div>
  <details data-fold="month"><summary>Динамика и прогноз</summary>
    <div class="fold-content">
      <dl class="pair">${stat(s.weights?'Прогноз по весам':'Прогноз по темпу',pct(rate))}${stat('Прогноз 1С',pct(s.forecast))}</dl>
      <p class="hint">${cutoff} · ${s.weights?'вес':'доля'} месяца ${pct(s.share*100)}.
        ${s.share===0?'Для прогноза нужна первая продажа или дневной отчёт.':Number.isFinite(s.projected)?'При текущем темпе оборот за месяц составит '+money(s.projected)+'.':'Недостаточно данных для прогноза.'}</p>
      ${done===null?'':`<p class="legend"><span>Факт</span><span>План</span>Весь месяц, ₽</p>${plot(rows,'month-area')}`}
      <table class="sales-table trend-list" aria-label="Оборот с начала месяца, рубли"><thead><tr><th scope="col">Дата</th><th scope="col">План</th><th scope="col">Факт</th></tr></thead>
      <tbody>${rows.map(r=>`<tr><th scope="row">${date(r.date)}</th><td>${money(r.plan)}</td><td>${money(r.fact)}</td></tr>`).join('')}</tbody></table>
    </div>
  </details>`
}
