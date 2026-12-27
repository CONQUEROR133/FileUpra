import { Fragment, useState } from 'react'
import { estimate, keys, money } from './earnings.js'
import { sumMoney } from './payroll-math.js'
import { changeTarget, minimumTurnover, paceChange, withPace } from './salary-scenarios.js'
import { formatShort, rub } from './forecast-format.js'
import { change, delta, exact, labels, number, perDay, rate, read, tone } from './salary-format.js'

function ExactTarget({model,metric,sales,mode,min,onChange}) {
  const [text,setText]=useState('')
  const [error,setError]=useState('')
  const relative=mode==='pace'
  const minimum=relative ? paceChange(model,metric,{[metric]:min}) : min*100/model.plan[metric]
  const value=relative ? paceChange(model,metric,sales) : sales[metric]*100/model.plan[metric]
  const submit=event=>{
    event.preventDefault()
    const raw=text.trim().replace('−','-')
    const negative=relative && raw.startsWith('-')
    const input=read(negative?raw.slice(1):raw.replace(/^\+/,''))
    if (input===null) return setError('Введите процент, например '+(relative?'10':'95')+'.')
    const n=negative ? -input : input
    if (n<minimum-1e-8) return setError('С учётом уже проданного и категорий минимум '+number(Math.ceil(minimum*100-1e-8)/100)+'%.')
    if (n>10000) return setError('Для такого процента укажите продажи в рублях вручную.')
    setText('')
    setError('')
    onChange(metric,n,mode)
  }
  return <form className="eg-exact" onSubmit={submit}>
    <label>{relative?'Изменить темп, %':'Выполнение плана, %'}
      <input type="text" inputMode={relative?'text':'decimal'} value={text} autoComplete="off"
        data-percent={metric} placeholder={number(value)} aria-invalid={Boolean(error)}
        onChange={event=>{setText(event.target.value);setError('')}}/>
    </label>
    <button className="button" type="submit">Применить</button>
    {error && <span role="alert" className="eg-down">{error}</span>}
  </form>
}

function TargetRange({model, metric, mode, sales, rangeMax, onChange}) {
  const relative = mode==='pace'
  const value = relative ? paceChange(model,metric,sales) : sales[metric]*100/model.plan[metric]
  if (value==null) return <span className="eg-no-pace">Нет темпа. Задайте цель в процентах плана.</span>
  const floor = metric==='turnover' ? minimumTurnover(model,sales) : model.fact[metric]
  const min = Math.floor(relative ? paceChange(model,metric,{[metric]:floor}) : floor*100/model.plan[metric])
  const forecast = (model.forecast?.[metric]??0)*100/model.plan[metric]
  // Use the native step for the scale too. Rounded kopecks may put 140% just above 140.
  // Keep the extended scale when dragging back from a high manual target.
  // Home must reach the left edge even if the exact sales floor is e.g. 46.7%.
  const sliderValue = sales[metric]===floor ? min : Math.round(value)
  const max = Math.max(relative ? 100 : metric==='turnover' ? 150 : 120,
    relative ? 0 : Math.ceil((forecast+15)/10)*10, min+10, Math.ceil(sliderValue/10)*10, rangeMax ?? 0)
  const marker = relative ? 0 : 100
  const position = n => Math.min(100,Math.max(0,100*(n-min)/(max-min)))
  const shown = relative ? change(value) : rate(sales[metric]/model.plan[metric])
  const id = 'salary-'+metric
  return <div className="eg-target">
    <div className="eg-rail">
      <span aria-hidden="true" className={marker>min && marker<max ? 'eg-mark' : ''}
        style={{'--progress':position(sliderValue)/100,'--mark':position(marker)+'%'}}/>
      <input id={id} type="range" min={min} max={max} step="1" value={sliderValue} data-slider={metric}
        aria-label={labels[metric]+(relative ? ', изменение темпа' : ', выполнение плана')}
        aria-valuetext={shown+(relative?' к текущему темпу':' плана')+', '+exact(sales[metric])+' за месяц'}
        onChange={event=>onChange(metric,Number(event.target.value),mode,max)}/>
    </div>
    <output htmlFor={id} aria-live="off">{shown}</output>
  </div>
}

function MetricOptions({model, metric, sales, result, onChange, mode}) {
  const relative = mode==='pace'
  const pace = paceChange(model,metric,sales)
  const actual = model.fact[metric]/model.plan[metric]*100
  const projected = model.forecast?.[metric]
  const gap = money(sales[metric]-projected)
  const min = metric==='turnover' ? minimumTurnover(model,sales) : model.fact[metric]
  const next = Math.floor(Number((sales[metric]*100/model.plan[metric]).toPrecision(15)))+1
  const levels = relative && pace!==null ? [-20,0,10,20,40]
    : metric==='turnover' && next>120 ? [100,120,next,next+5,next+10] : [80,90,100,110,120]
  const changeMode = relative && pace!==null ? 'pace':'percent'
  const options = levels.flatMap(level=>{
    if (changeMode==='percent' && level<actual) return []
    const updated = changeTarget(model,sales,metric,level,changeMode)
    if (changeMode==='percent' && updated[metric] > model.plan[metric]*level/100+.011) return []
    if (changeMode==='pace' && Math.abs(paceChange(model,metric,updated)-level)>.05) return []
    const sample = estimate(model,0,updated)
    return [{level, sample, increase: sumMoney(sample.bonus,-result.bonus)}]
  })
  return <div className="eg-options">
    <div>
      <h3>{labels[metric]} за месяц · {exact(sales[metric])}</h3>
      {Number.isFinite(gap) && <p>{gap===0 ? 'По прогнозу' : delta(gap)+' к прогнозу'}
        {pace!==null && ' · темп '+change(pace)}</p>}
      <p>{metric==='turnover' ? 'Минимум с учётом факта и выбранных категорий — '+exact(min)+'.'
        : 'При выполнении свыше 100% множитель категории остаётся равным единице.'}</p>
      <ExactTarget key={changeMode+sales[metric]} model={model} metric={metric} sales={sales} mode={changeMode} min={min} onChange={onChange}/>
    </div>
    {options.length>0 && <div>
      <p>Изменение премии к выбранному сценарию</p>
      <div className="eg-variants">
        {options.map(({level,increase,sample})=><button type="button" key={level}
          data-level={level} onClick={()=>onChange(metric,level,changeMode)}
          title={labels[metric]+', премия '+exact(sample.bonus)}>
          <b>{changeMode==='pace'?change(level):level+'%'}</b>
          <span className={tone(increase)}>{delta(increase)}</span>
          <span className="visually-hidden">{labels[metric]}, премия {exact(sample.bonus)}</span>
        </button>)}
      </div>
    </div>}
  </div>
}

export function SalesControls({model, sales, result, mode, last, focus, rangeMax, setMode, onChange, onPace, nextDay, today}) {
  const [detail,setDetail] = useState(null)
  const relative = mode==='pace'
  const average = model.count>0
  return <>
    <div className="eg-plan-head">
      <h3>{model.store?'План магазина':'Личный план'} на {last}</h3>
      {model.canChangePace && <div role="group" aria-label="Настройка продаж" className="phase-switch">
        <button type="button" data-mode="percent" aria-pressed={!relative} onClick={()=>setMode('percent')}>Выполнение плана</button>
        <button type="button" data-mode="pace" aria-pressed={relative} onClick={()=>setMode('pace')}>Темп продаж</button>
      </div>}
    </div>
    {relative && <div className="eg-pace-all">
      <span>Темп всех продаж от прогноза</span>
      <div role="group" aria-label="Изменить темп всех продаж">
        {[-20,-10,0,10,20].map(n=>{
          const target=withPace(model,n)
          return <button type="button" key={n} data-all-pace={n}
            aria-pressed={keys.every(k=>target[k]===sales[k])} onClick={()=>onPace(target)}>
            {change(n)}
          </button>
        })}
      </div>
    </div>}
    <table className="eg-table" aria-label="План продаж и влияние на зарплату">
      <thead><tr>
        <th scope="col">Показатель</th><th scope="col" className="eg-fact">Факт за месяц</th>
        {model.forecast && <th scope="col" className="eg-outlook">Прогноз</th>}
        <th scope="col" className="eg-control">{relative?'Изменение темпа':'Цель по плану'}</th>
        <th scope="col">Ещё продать</th>
        {average && <th scope="col">{model.store?'В день':'В смену'}</th>}
      </tr></thead>
      <tbody>{keys.map(metric=>{
        const plan = model.plan[metric]
        const fact = model.fact[metric]
        const done = fact/plan
        const outlook = model.forecast?.[metric]
        const left = result.left?.[metric]
        const extra = Math.ceil(money(sales[metric]-outlook))
        const open = metric===detail
        const id = 'eg-options-'+metric
        const toggle = () => setDetail(open?null:metric)
        return <Fragment key={metric}>
          <tr data-metric={metric} data-focus={metric===focus && !!result.sales} className={open?'eg-expanded':''}
            onClick={event=>{ if (!event.target.closest('button,input,output,.eg-target')) toggle() }}>
            <th scope="row"><button type="button" aria-expanded={open} aria-controls={id} onClick={toggle}>
              {labels[metric]}<i aria-hidden="true"/></button></th>
            <td className="eg-fact">
              <div><span title={exact(fact)+' из '+exact(plan)}>{rub(fact)} <span>из {rub(plan)}</span></span><b>{rate(done)}</b></div>
              <div className="sales-track" role="progressbar" aria-label={labels[metric]+', фактическое выполнение'}
                aria-valuenow={Math.min(done*100,100)} aria-valuetext={rate(done)}><i style={{width:Math.min(done*100,100)+'%'}}/></div>
            </td>
            {model.forecast && <td className={'eg-outlook '+(outlook<plan?'eg-down':'')}>
              <span className="eg-mobile">Прогноз </span><b>{rate(outlook/plan)}</b>
              <small>{rub(outlook)}</small>
            </td>}
            <td className="eg-control">
              <span className="eg-mobile">{relative?'Темп':'Цель'}</span>
              <TargetRange model={model} metric={metric} sales={sales} onChange={onChange} mode={mode}
                rangeMax={focus===metric ? rangeMax : undefined}/>
            </td>
            <td className="eg-left" title={exact(left)}>
              <span className="eg-mobile">Ещё продать</span>
              {left===0 ? <span className="eg-up">Выполнено</span> : rub(Math.ceil(left))}
              {model.forecast && <small data-above="">{extra>0 && result.sales ? delta(extra)+' к прогнозу' : ''}</small>}
            </td>
            {average && <td className="eg-average"><span className="eg-mobile">В среднем {perDay(model)}</span>
              {rub(Math.ceil(left/model.count))}
              {nextDay && <small>{left>0 && <>{nextDay.date===today ? 'Сегодня' : formatShort(nextDay.date)} · {rub(nextDay[metric])}</>}</small>}</td>}
          </tr>
          <tr id={id} hidden={!open} className="eg-expanded"><td colSpan={4+Number(average)+Number(!!model.forecast)}>
            {open && result.sales && <MetricOptions model={model} metric={metric} sales={sales} result={result} onChange={onChange} mode={mode}/>}
          </td></tr>
        </Fragment>
      })}</tbody>
    </table>
  </>
}
