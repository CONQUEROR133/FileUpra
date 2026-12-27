import { useMemo, useState } from 'react'
import { keys, milestone } from './earnings.js'
import { bonusPath } from './salary-scenarios.js'
import { formatDay, formatShort, weekday } from './forecast-format.js'
import { sumMoney } from './payroll-math.js'
import { delta, exact, labels, number, perDay, rate, read, tone } from './salary-format.js'
const rub = exact

export function AmountField({name,label,placeholder,value,invalid,onChange,onFormat=onChange}) {
  return <label className="eg-field">{label}, ₽
    <input type="text" inputMode="decimal" autoComplete="off" data-amount={name} value={value}
      aria-invalid={Boolean(invalid)} placeholder={placeholder} onFocus={event=>event.target.select()}
      onChange={event=>onChange(event.target.value)} onBlur={()=>{
        const parsed=read(value)
        if (parsed!==null && number(parsed)!==value) onFormat(number(parsed))
      }}/>
  </label>
}

function ManualSales({model,fields,goal,manual,choose,onSelect}) {
  return <details className="eg-manual">
    <summary>Изменить продажи вручную</summary>
    <p>Введите итоги за весь месяц, включая уже проданное. Новые аксессуары и сервисы входят в новый оборот.</p>
    <div className="eg-amounts">
      {keys.map(k=><div key={k}>
        <AmountField name={k} label={labels[k]+' за месяц'} value={fields[k]}
          invalid={read(fields[k])===null || read(fields[k])<model.fact[k]} onChange={text=>manual(k,text)}/>
        <p>Факт {exact(model.fact[k])} · План {exact(model.plan[k])}</p>
      </div>)}
    </div>
    <div className="eg-actions">
      <button type="button" className="button button-primary" data-auto="" disabled={!(goal>0)} onClick={()=>choose('goal')}>Рассчитать по цели</button>
      <button type="button" className="button" data-fact="" onClick={()=>onSelect(model.fact)}>Подставить факт</button>
    </div>
  </details>
}

function PlanByDate({model, result, date, days}) {
  return <div className="eg-days">
    <p>В таблице учтены {model.store ? 'торговые дни' : 'рабочие смены по графику'}.
      {days[0].date.startsWith('2026-12') && ' В декабре 2026 года сумма зависит от веса дня.'}
      {' '}В среднем {rub(Math.ceil(result.left.turnover/model.count))} {perDay(model)} по обороту.</p>
    <table aria-label={model.store?'Цели магазина по дням':'Цели продавца по сменам'}>
      <thead><tr><th scope="col">Дата</th>{keys.map(k=><th key={k} scope="col">{labels[k]}</th>)}</tr></thead>
      <tbody>{days.map(day=><tr key={day.date}>
        <th scope="row">{day.date===date?'Сегодня':formatShort(day.date)+' · '+weekday(day.date)}</th>
        {keys.map(k=><td key={k} data-label={labels[k]}>{exact(day[k])}</td>)}
      </tr>)}</tbody>
      <tfoot><tr><th scope="row">Всего</th>{keys.map(k=><td key={k} data-label={labels[k]}>{exact(result.left[k])}</td>)}</tr></tfoot>
    </table>
  </div>
}

function message(model,analysis,result,base,days,reportDate) {
  const who = model.store ? 'План магазина' : 'Личный план'
  const value = r=>base===null ? r.bonus : r.pay
  const lines=[
    who+' по отчёту за '+formatDay(reportDate),
    (base===null?'Премия':'Зарплата')+(model.forecast?' при текущем темпе':' по факту продаж')+' — '+rub(value(analysis.current))+'.',
    'По сценарию — '+rub(value(result))+' ('+delta(sumMoney(value(result),-value(analysis.current)))+').',
  ]
  if (analysis.best) {
    const k=analysis.best.key
    lines.push(labels[k]+' — '+rate(analysis.current.rates[k])+' плана. При 100% по этому показателю можно получить '+rub(value(analysis.best.complete))+'.')
  }
  if (model.additions?.total) lines.push('В обоих вариантах учтены дополнительные премии и отгрузки на '+exact(model.additions.total)+'.')
  if (model.regional && !model.additions?.complete) lines.push('В отчёте нет полной разбивки доплат к премии.')
  lines.push('Осталось продать до конца месяца')
  for (const k of keys) lines.push(labels[k]+' ('+rate(result.rates[k])+') — '+exact(result.left[k])+
    (model.count>0?', в среднем '+rub(Math.ceil(result.left[k]/model.count))+' '+perDay(model):''))
  const next=days[0]
  if (next) lines.push('На '+formatDay(next.date)+' — '+keys.map(k=>labels[k].toLowerCase()+' '+exact(next[k])).join(', ')+'.')
  lines.push('Предварительная оценка по шкале '+(model.store?'управляющего':'продавца V2')+'.')
  return lines.join('\n')
}

function CopyPlan({text}) {
  const [status,setStatus] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setStatus('Расчёт скопирован')
    } catch { setStatus('Выделите и скопируйте текст вручную.') }
  }
  return <div className="eg-copy">
    <textarea readOnly value={text} aria-label="Текст расчёта для сотрудника" onFocus={event=>event.target.select()}/>
    <div className="eg-actions">
      <button type="button" className="button" onClick={copy}>Скопировать расчёт</button>
      <span role="status">{status}</span>
    </div>
  </div>
}

function ladderSteps(model,analysis,base) {
  const steps=[80,85,90,95,100,105,110,120]
  const top = model.bands.at(-1)
  if (analysis.current.rates.turnover>1.2) {
    const next = analysis.next
    for (const step of [next-10,next,next+10]) {
      if (step>120 && (top.rate>0 || step<=top.start)) steps.push(step)
    }
  }
  return steps.flatMap(step=>{
    const result=milestone(model,base??0,step)
    if (!result.sales || Math.floor(result.rates.turnover*100+1e-8)!==step) return []
    return [{step,result}]
  })
}

function Ladder({model,analysis,base,onSelect}) {
  const lines=useMemo(()=>ladderSteps(model,analysis,base),[model,analysis,base])
  if (!lines.length) return null
  return <details className="eg-ladder">
    <summary>Потенциал заработка</summary>
    <p>Аксессуары и сервисы выполнены минимум на 100%. Выберите строку, чтобы увидеть нужные продажи по каждому плану.</p>
    <div className="eg-steps">
      <div><span>Оборот</span><span>Ещё продать</span><span>{base===null?'Премия':'Зарплата'}</span></div>
      {lines.map(({step,result})=><button type="button" key={step} data-step={step} onClick={event=>{
        onSelect(result.sales)
        event.currentTarget.closest('.eg-body').scrollIntoView({block:'start'})
      }}>
        <b>{step}%</b><span>{rub(Math.ceil(result.left.turnover))}</span><b>{rub(base===null?result.bonus:result.pay)}</b>
      </button>)}
    </div>
  </details>
}

const kpiRub = new Intl.NumberFormat('ru-RU',{maximumFractionDigits:4})

function BonusSteps({model,values}) {
  const {additions} = model
  const rows = [
    ['За оборот', r => <><b>{exact(r.breakdown.turnoverAward)}</b><small>× {rate(r.breakdown.factor)}</small></>],
    ['Аксессуары', r => rate(Math.min(1,r.rates.accessories))],
    ['Сервисы', r => rate(Math.min(1,r.rates.services))],
    ['Множитель', r => '× '+number(r.breakdown.multiplier)],
    ['За продажи', r => kpiRub.format(r.breakdown.kpi)+'\u00a0₽'],
  ]
  if (additions) {
    rows.push(['Отгрузки', () => exact(additions.shipping)], ['Другие премии', () => exact(additions.other)])
  }
  rows.push(['Премия', r => <b data-bonus-total="">{exact(r.bonus)}</b>])
  return rows.map(([name,render])=><tr key={name}>
    <th scope="row">{name}</th>
    {values.map((r,j)=><td key={j}>{render(r)}</td>)}
  </tr>)
}

function Calculation({model,current,result,base}) {
  const paths=model.regional ? null : [bonusPath(model,current),bonusPath(model,result)]
  return <div>
    <p>Целевая премия {model.importedGrade?'из 1С':'по грейду'} — <b>{exact(model.grade)}</b>.</p>
    <table className="eg-formula" aria-label="Как каждый показатель меняет премию">
      <thead><tr><th scope="col">Расчёт</th><th scope="col">{model.forecast?'Текущий темп':'По факту'}</th><th scope="col">Сценарий</th></tr></thead>
      <tbody>
        {model.regional ? <BonusSteps model={model} values={[current,result]}/> :
          ['За оборот','После аксессуаров','После сервисов'].map((name,i)=><tr key={name}>
          <th scope="row">{name}</th>
          {paths.map((path,j)=>{
            const {factor,amount,loss}=path[i]
            return <td key={j} data-part={keys[i]}>
              <b>{rub(amount)}</b>
              <small>× {rate(factor)}{loss>=.5 && <span className="eg-down"> · −{rub(loss)}</span>}</small>
            </td>
          })}
        </tr>)}
        {!model.regional && model.additions && <tr><th scope="row">Доплаты к премии</th>{paths.map((_,j)=><td key={j}>{exact(model.additions.total)}</td>)}</tr>}
        {base!==null && <tr><th scope="row">{model.store?'Оклад и доплаты':'Часы и доплаты'}</th><td>{rub(base)}</td><td>{rub(base)}</td></tr>}
      </tbody>
      <tfoot><tr><th scope="row">{base===null?'Премия':'Зарплата'}</th>
        {[current,result].map((r,i)=><td key={i}>{exact(base===null?r.bonus:r.pay)}</td>)}
      </tr></tfoot>
    </table>
  </div>
}

function Explanation({model,analysis,result,base}) {
  const source = model.store ? 'Для управляющего берём показатели магазина из 1С или расчёт по дням.'
    : model.byShifts ? 'Личный прогноз рассчитан по отработанным сменам.' : 'Личный прогноз берём из показателей 1С.'
  return <details className="eg-info">
    <summary>Как меняется премия</summary>
    <div className="eg-info-grid">
    {result.rates && <Calculation model={model} current={analysis.current} result={result} base={base}/>}
    <div>
      {model.forecast && <p>{source} В «Обзоре» темп магазина считается по календарю продаж.</p>}
      {model.regional ? <>
        <p>За оборот учитываем полные проценты плана. {model.store ? 'Первые 80% не оплачиваются. С 81-го по 90-й процент каждый даёт 3% базы, с 91-го по 100-й — 7%, дальше — 1%.' : 'Каждый процент до 80% даёт 0,63% базы, с 81-го по 90-й — 2%, с 91-го по 100-й — 3%, дальше до 500% — 1%.'} Сумму округляем до копейки.</p>
        <p>Выполнение аксессуаров и сервисов ограничиваем по отдельности 100%. Перемножаем доли и округляем общий множитель до сотых. Умножаем на сумму за оборот, добавляем отгрузки и другие премии. Округляем итог до 10 копеек.</p>
      </> : <p>За оборот учитываем полные проценты плана. Затем умножаем премию сначала на долю выполнения плана аксессуаров, потом на долю сервисов. Каждую долю ограничиваем 100%.</p>}
      {model.additions && <p>Другие премии учитываем один раз. Их состав виден в разделе «Как рассчитана выплата».</p>}
      <p>Оба варианта считаем по одной шкале. {model.closed?'Исходное начисление 1С остаётся в блоке выплаты.':'Прогноз с готовой премией из 1С может отличаться.'}</p>
      {analysis.options.length>1 && <p>Если отдельно закрыть каждый план до 100%, премия изменится так.</p>}
      {analysis.options.length>1 && <ul>
        {analysis.options.map(o=><li key={o.key}>{labels[o.key]} <b className={tone(o.gain)}>{delta(o.gain)}</b></li>)}
        <li>Все планы вместе <b className="eg-up">{delta(analysis.full.bonus-analysis.current.bonus)}</b></li>
      </ul>}
      <p>Для желаемой зарплаты подбираем один вариант продаж. В режиме «Сохранить темп» ни один показатель не опускается ниже прогноза. Режим «Считать от факта» учитывает только уже проданное. Остатки планов категорий закрываем в одинаковой пропорции.</p>
      <p>До цели и в среднем за смену или день округляем вверх до рубля. В разбивке по датам учитываем копейки.</p>
      <p>Сценарий не меняет начисления, график и цели магазина. Перезагрузка страницы сбрасывает изменения.</p>
    </div>
    </div>
  </details>
}

export function PlannerDetails(props) {
  const {model,analysis,result,base,date,reportDate,days}=props
  const [calendar,setCalendar]=useState(false)
  const [sharing,setSharing]=useState(false)
  const canShare=result.sales && model.count!==0
  const text = sharing && canShare ? message(model,analysis,result,base,days,reportDate) : null
  return <div className="eg-details">
    {days.length>0 && <details className="eg-calendar" onToggle={e=>setCalendar(e.currentTarget.open)}>
      <summary>План по {model.store?'дням':'сменам'}
        <span>{days[0].date===date ? 'Сегодня' : formatShort(days[0].date)} · {exact(days[0].turnover)} оборота</span>
      </summary>
      {calendar && <PlanByDate model={model} days={days} result={result} date={date}/>}
    </details>}
    <ManualSales {...props}/>
    <Ladder {...props}/>
    <Explanation {...props}/>
    {canShare && <details className="eg-share" onToggle={e=>setSharing(e.currentTarget.open)}>
      <summary>Расчёт для сотрудника</summary>
      {text && <CopyPlan key={text} text={text}/>}
    </details>}
  </div>
}
