import { useId, useState } from 'react'
import { formatDay, rub } from './forecast-format.js'

const compact = new Intl.NumberFormat('ru-RU',{notation:'compact',maximumFractionDigits:2})
const W = 660
const H = 260

function scaleFor(values) {
  const high = Math.max(1,...values)
  const low = Math.min(0,...values)
  const rough = (high-low)/5
  const factor = 10 ** Math.floor(Math.log10(rough))
  const step = [1,1.25,1.5,2,2.5,3,4,5,6,7.5,8,10].find(n => n*factor>=rough)*factor
  const min = Math.floor(low/step)*step
  const max = Math.max(high*1.04,step)
  return {
    y: n => H - (n-min)/(max-min)*H,
    ticks: Array.from({length:Math.floor((max-min)/step)+1},(_,i)=>min+step*i),
  }
}

function segments(points, field) {
  const result = []
  let current = []
  for (const point of points) {
    if (point[field] == null) {
      current = []
    } else {
      if (!current.length) result.push(current)
      current.push(point)
    }
  }
  return result
}

function Line({points, field, y, className}) {
  return segments(points,field).map(chunk=>{
    const coords = chunk.map(p => p.x+','+y(p[field])).join(' ')
    const start = chunk[0]
    const end = chunk.at(-1)
    return <g key={start.day}>
      {field==='actual' && <polygon className="fc-wash" points={`${start.x},${y(0)} ${coords} ${end.x},${y(0)}`} />}
      <polyline vectorEffect="non-scaling-stroke" className={className} points={coords} />
      {chunk.length===1 && <circle cx={start.x} cy={y(start[field])} r="3" fill="currentColor" />}
    </g>
  })
}

function Point({x,y,kind}) {
  return <i className={'fc-dot '+kind} style={{'--x':x/W*100+'cqw','--y':y/H*100+'cqh'}} />
}

const describe = point => [
  formatDay(point.date),
  point.actual!=null && 'Факт '+rub(point.actual),
  point.missing && 'Нет данных о продажах',
  point.estimate!=null && 'Прогноз '+rub(point.estimate),
  'План '+rub(point.plan),
].filter(Boolean).join('. ')

export function SalesChart({model,mode,setMode}) {
  const [hover,setHover] = useState(null)
  const descriptionId = useId()
  const bars = mode === 'days'
  const {day, length} = model
  const width = W/length
  const points = model.points.map((d,i)=>({
    ...d,
    x: bars ? (i+.5)*width : (length>1 ? i*W/(length-1) : W/2),
    actual: bars ? d.dailyActual : d.actual,
    missing: d.day <= day && (bars ? d.dailyActual : d.actual) == null,
    estimate: bars ? d.dailyEstimate : d.estimate,
    plan: bars ? d.dailyPlan : d.plan,
  }))
  const bounds = points.flatMap(p=>[p.plan,p.actual,bars ? p.maxDaily : model.maxTotal])
  const {y,ticks}=scaleFor(bounds.filter(Number.isFinite))
  const cutoff=points[day-1]
  const last=points.at(-1)
  const active=points[(hover??day)-1] ?? cutoff
  // For a partial shift, join sales so far to the forecast for the close of that day.
  const actualX=bars || day===1 ? cutoff.x : cutoff.x - (1-model.fraction)*W/(length-1)
  const observed=points.slice(0,day)
  const missing=observed.filter(p=>p.missing).length
  observed[day-1]={...cutoff,x:actualX}
  const withAnchor=[{...cutoff,x:actualX,estimate:cutoff.actual},
    ...points.slice(cutoff.estimate===null ? day : day-1)]
  const labels=points.filter(p=>p.day===day || (p.day===1 && day>3) || (p.day===length && day<length-2) ||
    (p.day%5===0 && p.day<length-2 && Math.abs(p.day-day)>=3))
  const selectAt=event=>{
    const box=event.currentTarget.getBoundingClientRect()
    const position=(event.clientX-box.left)/box.width
    const index=bars?Math.floor(position*length):Math.round(position*(length-1))
    const selected=1+Math.min(length-1,Math.max(0,index))
    if(selected!==hover) setHover(selected)
  }
  function keyboard(event) {
    const next={ArrowLeft:active.day-1,ArrowDown:active.day-1,ArrowRight:active.day+1,
      ArrowUp:active.day+1,Home:1,End:length,PageUp:active.day+5,PageDown:active.day-5}
    if(event.key==='Escape' && hover!==null){
      event.preventDefault()
      setHover(null)
    }
    if(Object.hasOwn(next,event.key)){
      event.preventDefault()
      setHover(Math.max(1,Math.min(length,next[event.key])))
    }
  }
  return <section className="fc-graph" aria-label="График продаж">
    <div className="fc-graph-head">
      <div className="fc-legend" aria-hidden="true">
        <span>Факт</span>{!model.closed && <span className="fc-key-estimate">Прогноз</span>}
        <span className="fc-key-plan">План</span>
      </div>
      <label className="fc-kind">
        <select aria-label="Вид графика" value={mode} onChange={event=>setMode(event.target.value)}>
          <option value="total">Накопительно</option>
          <option value="days">По дням</option>
        </select>
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16"><path d="m3.5 6 4.5 4.5L12.5 6" fill="none" stroke="currentColor" strokeWidth="1.7"/></svg>
      </label>
    </div>
    <p id={descriptionId} className="visually-hidden">Стрелки переключают дни. Факт показан до даты отчёта, дальше идёт прогноз. План учитывает вес дня.</p>
    <div className="fc-plot" role="slider" aria-label={bars?'Продажи по дням':'Продажи с начала месяца'}
      aria-valuenow={active.day} aria-valuemin={1} aria-valuemax={length} aria-valuetext={describe(active)}
      aria-describedby={descriptionId} tabIndex={0} data-chart={mode}
      onFocus={e=>{if(e.currentTarget.matches(':focus-visible'))setHover(day)}} onBlur={()=>setHover(null)}
      onKeyDown={keyboard} onPointerDown={selectAt}
      onPointerMove={event=>{if(event.pointerType==='mouse' || event.buttons)selectAt(event)}}
      onPointerCancel={()=>setHover(null)} onPointerLeave={event=>{if(event.pointerType!=='touch')setHover(null)}}>
      <div className="fc-canvas" aria-hidden="true">
        {ticks.map(tick=><span key={tick} className="fc-tick" style={{top:y(tick)/H*100+'%'}}>{compact.format(tick)}</span>)}
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
          {ticks.map(tick=><path key={tick} vectorEffect="non-scaling-stroke" className="fc-gridline" d={`M0,${y(tick)}h${W}`}/>)}
          {bars ? points.map(p=><g key={p.day}>
            {p.estimate!=null && <rect className="fc-estimate-bar" x={p.x-width*.33} width={width*.66} y={Math.min(y(p.estimate),y(0))} height={Math.abs(y(p.estimate)-y(0))} rx="2" />}
            {p.actual!=null && <rect className="fc-actual-bar" x={p.x-width*.33} width={width*.66} y={Math.min(y(p.actual),y(0))} height={Math.abs(y(p.actual)-y(0))} rx="2" />}
          </g>) : <>
            <Line points={observed} field="actual" y={y} className="fc-line"/>
            {model.projected!=null && !model.closed && <Line points={withAnchor} field="estimate" y={y} className="fc-line fc-dashed"/>}
          </>}
          <Line points={points} field="plan" y={y} className="fc-plan-line"/>
        </svg>
        <span className="fc-divider" style={{left:actualX/W*100+'%'}}/>
        {!bars && <>
          <Point x={actualX} y={y(cutoff.actual)} kind="fc-current"/>
          {last.estimate!=null && <Point x={last.x} y={y(last.estimate)} kind="fc-end"/>}
        </>}
        {labels.map(p=><span key={p.day} className={'fc-label'+(p.day===day?' fc-now':'')}
          style={{left:p.x/W*100+'%'}}>{p.day}</span>)}
        {hover!==null && <>
          <span className="fc-crosshair" style={{transform:'translateX('+active.x/W*100+'cqw)'}}/>
          {(active.estimate!=null || active.actual!=null) &&
            <Point x={active.x} y={y(active.estimate??active.actual)} kind="fc-current"/>}
          <div className="fc-tooltip" style={{'--pointer':active.x/W*100+'cqw', '--offset':active.x>W/2?'calc(-1 * var(--tip) - 10px)':'10px'}}>
            <b>{formatDay(active.date)}</b>
            {active.actual!=null && <div>Факт <strong>{rub(active.actual)}</strong></div>}
            {active.missing && <div>Нет данных о продажах</div>}
            {active.estimate!=null && <div>Прогноз <strong>{rub(active.estimate)}</strong></div>}
            <div>План <strong>{rub(active.plan)}</strong></div>
          </div>
        </>}
      </div>
    </div>
    {missing>0 && <p className="fc-gaps">{missing===day || (!bars && missing===day-1)
      ? 'Есть только итог. Продажи по дням недоступны.'
      : 'Пропуски на графике означают, что за эти дни нет данных.'}</p>}
  </section>
}
