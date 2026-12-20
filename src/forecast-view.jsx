import { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { buildForecast, forecastCsv } from './forecast-model.js'
import { metrics } from './forecast-summary.js'
import { formatDay, formatShort, pct, rub, signed, weekday, reportCutoff, paceLabel } from './forecast-format.js'
import { SalesChart } from './forecast-chart.jsx'
import './forecast.css'

const tone = gap => gap > 0 ? 'fc-ahead' : gap < 0 ? 'fc-behind' : ''
const delta = n => Number.isFinite(n) ? signed(n)+rub(Math.abs(n)) : '—'
const tempo = n => signed(n)+pct(Math.abs(n))

function ChangeArrow({gap}) {
  if(!gap) return null
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none"
    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d={gap>0?'M2 13l5-5 3 3 6-7m-5 0h5v5':'M2 5l5 5 3-3 6 7m-5 0h5V9'}/>
  </svg>
}

function Pace({change,onChange,inputRef}) {
  const alt=tempo(change)
  const width=Math.abs(change)*1.25
  const range={ '--start':Math.min(50,50+change*1.25)+'%', '--width':width+'%' }
  return <div className="fc-pace" style={range}>
    <div><label htmlFor="forecast-pace">Изменение темпа</label><output htmlFor="forecast-pace">{alt}</output></div>
    <div className="fc-range">
      <span aria-hidden="true" />
      <input ref={inputRef} id="forecast-pace" type="range" min="-40" max="40" step="1" value={change}
        aria-valuetext={change===0?'Текущий темп':alt+' к текущему темпу'}
        onChange={event=>onChange(Number(event.target.value))} onDoubleClick={()=>onChange(0)}/>
    </div>
    <div className="fc-ends">
      <span>−40%</span>
      <button type="button" disabled={change===0} onClick={()=>onChange(0)}>
        {change===0?'Текущий темп':'Сбросить темп'}
      </button>
      <span>+40%</span>
    </div>
  </div>
}

function ScenarioHint({model,onPace}) {
  const {goalPace,pace,base,projected,gap,dailyAverage}=model
  if (goalPace>0 && goalPace<=40 && gap<0) {
    return <div className="fc-offer">
      <span>Чтобы выполнить план</span>
      <button type="button" onClick={()=>onPace(goalPace)} aria-label={'Применить '+tempo(goalPace)+' для выполнения плана'}>
        Применить {tempo(goalPace)}
      </button>
    </div>
  }
  if (pace!==0) {
    const difference=projected-base
    return <div className="fc-offer" role="status">
      <span>К исходному прогнозу</span>
      <strong className={tone(difference)}>{delta(difference)}</strong>
    </div>
  }
  if (base==null || base<=model.fact || model.closed) return null
  return <div className="fc-offer">
    <span>{goalPace>40?'Нужный рост темпа':'В день для плана'}</span>
    <strong>{goalPace>40?tempo(goalPace):rub(dailyAverage)}</strong>
  </div>
}

function Estimate({model,onPace}) {
  const inputRef=useRef(null)
  const apply=value=>{
    onPace(value)
    inputRef.current?.focus({preventScroll:true})
  }
  const {fact,plan,projected,asOf,last,closed,gap,pace,base,rate}=model
  return <section className="fc-estimate">
    <h3>{closed?'Итог месяца':pace===0?'Прогноз на '+formatDay(last):'Сценарий на '+formatDay(last)}</h3>
    <div aria-live="polite" aria-atomic="true">
      <strong className="fc-amount" data-projected>{rub(projected)}</strong>
      {projected!=null && <p className="fc-rate">
        <b>{pct(rate)} плана</b>
        <span className={tone(gap)}><ChangeArrow gap={gap}/>{gap===0?'По плану':delta(gap)}</span>
      </p>}
    </div>
    <dl>
      <div><dt>{model.includesReceipts?'Факт с чеками на':'Факт на'} {formatDay(asOf)}</dt><dd>{rub(fact)}</dd></div>
      <div><dt>План месяца</dt><dd>{rub(plan)}</dd></div>
      <div><dt>{fact>plan?'Сверх плана':closed?'Не хватило':'Осталось'}</dt><dd>{rub(Math.abs(plan-fact))}</dd></div>
    </dl>
    {closed ? <p className="fc-help">Месяц завершён. Показаны итоговые продажи.</p>
      : base==null ? <p className="fc-help">Пока недостаточно данных о темпе продаж.</p>
      : base<=fact ? <p className="fc-help">Изменить темп можно после первых продаж.</p>
      : <Pace change={pace} onChange={onPace} inputRef={inputRef}/>}
    <ScenarioHint model={model} onPace={apply}/>
  </section>
}

function HowItWorks({model}) {
  return <details className="fc-how">
    <summary>Как рассчитан прогноз</summary>
    <div>
      <p>{model.workbook
        ? 'Прогноз учитывает выполнение дневных планов по последнюю дату с продажами.'
        : model.weighted
        ? 'Продажи с начала месяца делим на долю плана к моменту отчёта. У каждого дня свой вес.'
        : 'Продолжаем средний темп продаж с начала месяца.'}
        {model.base!=null && <> При текущем темпе ожидаем <strong>{rub(model.base)}</strong>.</>}</p>
      <p>Ползунок меняет только будущие продажи.
        {model.pace!==0 && <> По сценарию добавится ещё <strong>{rub(model.projected-model.fact)}</strong>.</>}
        {' '}Отчёт, начисления и цели смены остаются прежними.</p>
      <p>{model.planToDate!=null && <>{reportCutoff(model)} · план к отчёту <strong>{rub(model.planToDate)}</strong>. {paceLabel(model)}. </>}
        На графике показан исходный план. В таблице по дням учтены фактические продажи.</p>
    </div>
  </details>
}

function exportRows(model) {
  const blob = new Blob([forecastCsv(model)],{type:'text/csv;charset=utf-8'})
  const url = URL.createObjectURL(blob)
  const link=document.createElement('a')
  link.download=`УПРА-${metrics[model.key]}-${model.asOf}-${model.pace}проц.csv`
  link.href=url
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),2000)
}

function Calendar({model}) {
  const [expanded,setExpanded]=useState(false)
  if (!model.future.length) return null
  const max=Math.max(1,...model.future.flatMap(d=>[d.sales,d.need]))
  const total=model.projected==null ? null : model.projected-model.fact
  return <details className="fc-days" onToggle={event=>setExpanded(event.currentTarget.open)}>
    <summary id="fc-days-title">План по дням</summary>
    {expanded && <>
    <header>
      <div>
        <p>{model.remaining>0 ? <>До плана осталось <b>{rub(model.remaining)}</b>, в среднем <b>{rub(model.dailyAverage)}</b> в день.</>
          : <>План выполнен. Дальнейшие продажи увеличат итог месяца.</>}</p>
      </div>
      <button type="button" className="fc-export" onClick={()=>exportRows(model)} title="Скачать прогноз по дням в CSV" aria-label="Скачать прогноз по дням в CSV">
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="M10 2v10m-4-4 4 4 4-4M3 13v4h14v-4"/>
        </svg>CSV
      </button>
    </header>
    <table aria-labelledby="fc-days-title">
      <thead><tr><th scope="col">Дата</th><th scope="col">Для плана</th>
        <th className="fc-strip-cell" scope="col"><span>Нужно</span> и <span>ожидается</span></th>
        <th scope="col">Прогноз</th><th scope="col">Разница</th></tr></thead>
      <tbody>{model.future.map(d=><tr key={d.date}>
        <th scope="row"><time dateTime={d.date}>{formatShort(d.date)}</time> <span>{weekday(d.date)}{d.partial?' · остаток дня':''}</span></th>
        <td>{rub(d.need)}</td>
        <td className="fc-strip-cell">
          <div className="fc-strip" aria-hidden="true">
            <i style={{width:Math.max(0,d.sales??0)/max*100+'%'}}/>
            <b style={{left:d.need/max*100+'%'}}/>
          </div>
        </td>
        <td className="fc-number">{rub(d.sales)}</td>
        <td className={tone(d.gap)}>{delta(d.gap)}</td>
      </tr>)}</tbody>
      <tfoot><tr><th scope="row">Итого</th><td>{rub(model.remaining)}</td><td className="fc-strip-cell"/>
        <td>{rub(total)}</td><td className={tone(model.gap)}>{delta(total==null?null:total-model.remaining)}</td></tr></tfoot>
    </table>
    </>}
  </details>
}

function Forecast({data,metric}) {
  const [mode,setMode]=useState('total')
  const [scenarios,setScenarios]=useState({})
  const model=buildForecast(data,metric,scenarios[metric]??0)
  if (!model) return <p className="fc-empty">Для прогноза нужны план и фактические продажи.</p>
  const onPace=value=>setScenarios(previous=>({...previous,[metric]:value}))
  return <div key={metric} className="fc-overview">
    <div className="fc-panels">
      <Estimate model={model} onPace={onPace}/>
      <SalesChart model={model} mode={mode} setMode={setMode}/>
    </div>
    <Calendar model={model}/>
    {!model.closed && <HowItWorks model={model}/>}
  </div>
}

export function mountForecast(container) {
  const root=createRoot(container)
  return (data,metric)=>{
    const reportKey=JSON.stringify([data.storeName,data.reportDate])
    root.render(<Forecast key={reportKey} data={data} metric={metric}/>)
  }
}
