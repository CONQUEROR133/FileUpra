export const money = n => Number.isFinite(n) ? n.toLocaleString('ru-RU',{maximumFractionDigits:0}) + ' ₽' : '—'
export const pct = n => Number.isFinite(n) ? n.toLocaleString('ru-RU',{maximumFractionDigits:2}) + '%' : '—'
export const date = (d,month='short') => new Date(d).toLocaleDateString('ru-RU',{day:'numeric',month,timeZone:'UTC'})
export const stat = (title,value) => `<div><dt>${title}</dt><dd>${value}</dd></div>`
const day = d => Number(d.slice(-2))
const compact = new Intl.NumberFormat('ru-RU',{notation:'compact',maximumFractionDigits:2})

// The card uses the trajectory through the report date.
export function series({summary:s,reportDate,trend}) {
  const values = new Map(trend.map(t=>[t.date,t.fact]))
  values.set(reportDate,s.fact)
  let share = 0
  return Array.from({length:s.length},(_,i)=>{
    share += s.weights?.[i] ?? 1/s.length
    const key = reportDate.slice(0,8) + String(i+1).padStart(2,'0')
    const point=s.workbook?.trend[i]
    if(point) return { day:i+1,date:key,...point }
    const asOf = key === reportDate && Number.isFinite(s.fraction) ? s.share : share
    return { day:i+1, date:key, plan:s.plan>0 ? asOf*s.plan : null, fact:values.get(key) }
  })
}

function plot(rows,id) {
  const facts = rows.filter(r=>Number.isFinite(r.fact))
  if (rows.length < 2 || !facts.length) return '<p class="hint">График появится со второго дня месяца.</p>'
  const min = Math.min(0,...facts.map(r=>r.fact))
  const peak = Math.max(1,...rows.map(r=>r.plan),...facts.map(r=>r.fact))
  const step = 10 ** Math.floor(Math.log10(peak))
  const max = Math.ceil(peak / step) * step
  const x = r => (r.day-1)*600/(rows.length-1)
  const y = n => 156-(n-min)*150/(max-min)
  const path = (points,key) => points.map(r=>x(r)+','+y(r[key])).join(' ')
  const ticks = Array.from({length:5},(_,i)=> min+(max-min)*i/4)
  const labels = rows.filter((r,i)=>i===0 || i===rows.length-1 || (i%Math.ceil(rows.length/5)===0 && i < rows.length-2))
  return `<div class="plot" role="slider" aria-label="Оборот по дням" tabindex="0"
      aria-valuemin="1" aria-valuemax="${rows.length}" aria-valuenow="${rows.length}"
      aria-valuetext="${reading(rows.at(-1))}" data-readings="${rows.map(reading).join('|')}">
    ${ticks.map(n=>`<span class="y-tick" style="top:${y(n)/162*100}%">${compact.format(n)}</span>`).join('')}
    <svg viewBox="0 0 600 162" preserveAspectRatio="none">
      <defs><linearGradient id="${id}" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".11"/><stop offset="1" stop-color="currentColor" stop-opacity=".01"/></linearGradient></defs>
      ${ticks.map(n=>`<path d="M0 ${y(n)}h600" stroke="var(--hairline)" stroke-dasharray="3 4"/>`).join('')}
      <polygon fill="url(#${id})" points="${x(facts[0])},156 ${path(facts,'fact')} ${x(facts.at(-1))},156"/>
      <polyline fill="none" stroke="var(--muted)" stroke-width="1.5" stroke-dasharray="5 5" vector-effect="non-scaling-stroke" points="${path(rows,'plan')}"/>
      <polyline fill="none" stroke="currentColor" stroke-width="2.5" vector-effect="non-scaling-stroke" stroke-linejoin="round" points="${path(facts,'fact')}"/>
    </svg>
    <i style="left:${x(facts.at(-1))/6}%;top:${y(facts.at(-1).fact)/162*100}%"></i>
    <div class="chart-cursor" hidden><div class="chart-tip" aria-hidden="true"></div></div>
    ${labels.map(r=>`<span class="x-tick" style="left:${x(r)/6}%">${r.day}</span>`).join('')}
  </div>`
}

function reading(row) {
  return `${date(row.date)} · Факт ${money(row.fact)} · План ${money(row.plan)}`
}

export function bindChart(root) {
  function show(plot,day) {
    const index=Math.max(1,Math.min(Number(plot.ariaValueMax),day))
    const cursor=plot.querySelector('.chart-cursor')
    if(!cursor.hidden && Number(plot.ariaValueNow)===index)return
    const value=plot.dataset.readings.split('|')[index-1]
    const tip=cursor.firstElementChild
    plot.ariaValueNow=String(index)
    plot.ariaValueText=value
    cursor.hidden=false
    cursor.style.left=(index-1)*100/(plot.ariaValueMax-1)+'%'
    tip.textContent=value.split(' · ').join('\n')
    const w=tip.offsetWidth
    tip.style.left=Math.max(-cursor.offsetLeft,Math.min(-w/2,plot.clientWidth-cursor.offsetLeft-w))+'px'
  }
  function point(event) {
    const plot=event.target.closest('.plot')
    if(!plot)return
    if(event.pointerType==='touch' && event.type==='pointerdown')plot.focus({preventScroll:true})
    const box=plot.getBoundingClientRect()
    show(plot,1+Math.round((event.clientX-box.left)/box.width*(plot.ariaValueMax-1)))
  }
  root.addEventListener('pointermove',point)
  root.addEventListener('pointerdown',point)
  root.addEventListener('focusin',e=>{
    if(e.target.matches('.plot:focus-visible'))show(e.target,Number(e.target.ariaValueNow))
  })
  root.addEventListener('keydown',e=>{
    const plot=e.target
    if(!plot.matches('.plot'))return
    const day=Number(plot.ariaValueNow)
    const keys={ArrowLeft:day-1,ArrowDown:day-1,ArrowRight:day+1,ArrowUp:day+1,Home:1,End:Number(plot.ariaValueMax)}
    if(e.key==='Escape')plot.querySelector('.chart-cursor').hidden=true
    if(!Object.hasOwn(keys,e.key))return
    e.preventDefault()
    show(plot,keys[e.key])
  })
  root.addEventListener('focusout',e=>{
    if(e.target.matches('.plot'))e.target.querySelector('.chart-cursor').hidden=true
  })
  root.addEventListener('pointerout',e=>{
    const plot=e.target.closest('.plot')
    if(plot && e.pointerType!=='touch' && !plot.contains(e.relatedTarget))plot.querySelector('.chart-cursor').hidden=true
  })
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
  const toDate = rows.slice(0,s.workbook?.day ?? day(reportDate))
  const byDate = toDate.at(-1)
  const cutoff = s.workbook ? 'по '+date(byDate.date)+' · полный план дня' : s.fraction===0
    ? (day(reportDate)>1?'По '+date(rows[day(reportDate)-2].date)+' включительно':'Начало месяца')
    : date(reportDate)+(s.fraction<1 && result.updatedAt?' · '+new Date(result.updatedAt).toLocaleTimeString('ru-RU',
      {timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'})+' МСК':'')
  return `<div class="month-grid">
    <div class="month-kpi">
      <h2>План на ${month}</h2>
      <p class="completion"><strong>${pct(done)}</strong> ${done===null?'нет расчёта':'выполнено'}</p>
      ${done!==null?`<div class="meter" aria-hidden="true"><div style="width:${Math.max(0,Math.min(done,100))}%"></div></div>`:''}
      <dl class="month-figures">
        ${stat(result.quality?.daySales!=null?'Факт с чеками':'Факт 1С',money(s.fact))}${stat('План месяца',money(s.plan))}
        ${left===null?'':stat(left<0?'Сверх плана':'Осталось',money(Math.abs(left)))}
      </dl>
      ${left===null?'<p class="hint">Проверьте план и факт в строке «Итого».</p>':''}
      ${s.weights && Number.isFinite(s.projected)?`<p class="hint">${s.workbook?'Прогноз по дневным планам':'Оценка по весам без сверки по дням'} · ${money(s.projected)} (${pct(s.projectedRate)})</p>`:''}
    </div>
    <div class="month-chart">
      <div class="row-title"><h2>Оборот <span class="chart-date">${cutoff}</span></h2>
        ${s.share===0?'':pace(byDate)}</div>
      <div class="chart-body">
        ${done===null?'':`<p class="legend"><span>Факт</span><span>План</span>С начала месяца, ₽</p>${plot(toDate,'actual-area')}`}
      </div>
      <p class="mobile-plan">План на момент отчёта · ${money(byDate.plan)}</p>
    </div>
  </div>`
}
