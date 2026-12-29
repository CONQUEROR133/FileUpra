import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { daysInMonth } from './model.js'
import { estimate, keys, targetSales } from './earnings.js'
import { analysePotential, changeTarget, plannerModel, scenarioPresets, shiftTargets } from './salary-scenarios.js'
import { formatDay } from './forecast-format.js'
import { sumMoney } from './payroll-math.js'
import { byMetric, delta, exact as rub, labels, number, objectNames, perDay, periods, rate, read, tone } from './salary-format.js'
import { SalesControls } from './salary-controls.jsx'
import { PlannerDetails, AmountField } from './salary-details.jsx'
import './earnings.css'

const amounts = fn => Object.fromEntries(keys.map(k => [k,fn(k)]))
const salesText = sales => amounts(k => number(sales[k]))
const payValue = (result,bonusOnly) => bonusOnly ? result.bonus : result.pay

function presetLabel(item, model) {
  if (item.id === 'pace') return model.forecast ? 'Текущий темп' : 'Только факт'
  if (item.id === 'overview') return 'Как в «Обзоре»'
  if (item.key === 'all') return item.percent === 100 ? 'Все от 100%' : 'Выше плана'
  return labels[item.key]+' '+item.percent+'%'
}

function Comparison({model,analysis,result,bonusOnly,active,choice,children}) {
  const current = payValue(analysis.current,bonusOnly)
  const value = payValue(result,bonusOnly)
  const gain = Number.isFinite(value) ? sumMoney(value,-current) : null
  const title = active?.key && active.key!=='all' ? labels[active.key]+' на '+active.percent+'%'
    : active?.id==='stretch' ? 'Оборот от '+active.percent+'%'
    : active?.id==='overview' ? 'Как в «Обзоре»' : choice==='goal' ? 'По вашей цели' : 'По сценарию'
  const amounts = useRef(null)
  const dock = useRef(null)
  useEffect(()=>{
    // Keep the result in view while adjusting a slider on a short laptop screen.
    // On phones the original two amounts are already sticky.
    const observer = new IntersectionObserver(([entry])=>{
      dock.current?.toggleAttribute('data-pinned',entry.boundingClientRect.top < 0 && entry.intersectionRatio < .5)
    },{threshold:.5})
    observer.observe(amounts.current)
    return ()=>observer.disconnect()
  },[])
  return <>
    <div ref={dock} className="eg-dock" aria-hidden="true">
      <div>
        <span>{bonusOnly ? 'Премия' : 'Зарплата'}</span>
        <span>{model.forecast ? 'Текущий темп' : 'По факту'} <b>{rub(current)}</b></span>
        <span>{title} <b>{rub(value)}</b></span>
        {Number.isFinite(gain) && gain!==0 && <b className={tone(gain)}>{delta(gain)}</b>}
      </div>
    </div>
    <div className="eg-comparison">
    <div ref={amounts} className="eg-pay" role="status" aria-atomic="true">
    <div>
      <span>{bonusOnly ? (model.forecast ? 'Прогноз премии' : 'Премия по факту')
        : model.forecast ? 'При текущем темпе' : 'По факту продаж'}</span>
      <strong data-current-pay="">{rub(current)}</strong>
      {!bonusOnly && <small>Премия {rub(analysis.current.bonus)}</small>}
    </div>
    <div>
      <span>{bonusOnly ? 'Премия по сценарию' : title}</span>
      <strong data-scenario-pay="">{rub(value)}</strong>
      {!bonusOnly && <small>Премия {rub(result.bonus)}</small>}
    </div>
    {Number.isFinite(value) && <div className={'eg-delta '+tone(gain)} data-pay-difference="">
      {gain === 0 ? 'Без изменений' : delta(gain)+(model.forecast ? ' к текущему темпу' : ' к факту продаж')}
    </div>}
    </div>
    {children}
    </div>
  </>
}

function Reason({model,analysis,bonusOnly}) {
  const { current, full, best, suggestion, step, increment } = analysis
  const origin = model.forecast ? 'По прогнозу' : 'По факту'
  const what = bonusOnly ? 'премия' : 'зарплата'
  if (model.count === 0) return <>
    <h3>{model.closed ? 'Факт из отчёта 1С' : model.store ? 'Месяц завершён' : 'По графику смен больше нет'}</h3>
    <p>{model.closed ? 'Слева расчёт по продажам из отчёта. Справа можно проверить, как изменился бы доход при другом выполнении плана.'
      : model.store ? 'Торговых дней не осталось.' : <>Можно сравнить варианты за месяц. Если смены добавились, <a href="#schedule">проверьте график</a>.</>}</p>
  </>
  if (!suggestion) return <>
    <h3>Достигнут предел премии</h3>
    <p>По действующей шкале дополнительные продажи уже не увеличат премию.</p>
  </>
  if (!best) return suggestion.key === 'all' ? <>
    <h3>Важны сразу несколько показателей</h3>
    <p>Если изменить один показатель, премия останется прежней. При выполнении всех планов {what} составит <b>{rub(payValue(full,bonusOnly))}</b>.</p>
  </> : <>
    <h3>Обе категории закрыты {model.forecast ? 'по прогнозу' : 'по факту'}</h3>
    <p>Если поднять оборот с {rate(current.rates.turnover)} до {step}%, премия вырастет на <b>{rub(increment.bonus-current.bonus)}</b>. Для этого нужно ещё <b>{rub(Math.ceil(increment.sales.turnover-current.sales.turnover))}</b> {model.forecast?'сверх прогноза':'оборота'}.</p>
  </>
  const { key, complete } = best
  const needsTurnover = key !== 'turnover' && complete.sales.turnover > current.sales.turnover
  const threshold = model.bands.find(band => band.rate > 0)?.start
  const blocked = key === 'turnover' && !current.breakdown.kpi && current.rates.turnover*100 < threshold+1
  const gain = sumMoney(payValue(complete,bonusOnly),-payValue(current,bonusOnly))
  return <>
    <h3>{blocked ? 'Премия за продажи начнётся с '+(threshold+1)+'% оборота'
      : key !== 'turnover' && current.rates[key]===0 ? 'Пока нет '+(key==='services'?'сервисов':'аксессуаров')+', премия за продажи 0 ₽'
      : key === 'turnover' ? 'Премию ограничивает оборот' : labels[key]+' снижают премию'}</h3>
    <p>{origin} {rate(current.rates[key])} плана. Если закрыть {objectNames[key]} на 100%{needsTurnover ? ' и увеличить оборот' : ''}, {what} составит <b>{rub(payValue(complete,bonusOnly))}</b> <span className="eg-up">({delta(gain)})</span>.</p>
  </>
}

function GoalLine({model,result,focus}) {
  if (!result.left || model.count === 0) return null
  const key = focus === 'all' ? 'turnover' : focus
  const left = result.left[key]
  if (!left) return <p className="eg-target-line">Для этой цели {byMetric[key]} достаточно текущих продаж.</p>
  return <p className="eg-target-line" data-target-note="">
    До цели {byMetric[key]} ({rate(result.rates[key])}) ещё <b>{rub(Math.ceil(left))}</b>
    {model.count>0 && <>, в среднем <b>{rub(Math.ceil(left/model.count))} {perDay(model)}</b></>}.
  </p>
}

function ScenarioInfo({row,model,analysis,bonusOnly,custom,report}) {
  const imported = row.sources?.[1] === '1С'
  const official = row.monthPay ?? row.payment.forecast
  const pay = bonusOnly ? row.forecast.bonus : official
  const showReport = imported && Number.isFinite(pay) && !custom &&
    pay !== payValue(analysis.current,bonusOnly)
  const gap = row.sources?.[0]==='1С' && Number.isFinite(row.computed?.bonus)
    ? sumMoney(row.actual.bonus,-row.computed.bonus) : 0
  return <div className="eg-sources">
    <span>{bonusOnly ? 'Пока показана только премия. Укажите оплату за месяц ниже.'
      : custom ? 'Часы и доплаты заданы вручную для обоих вариантов.'
      : model.store ? 'Оклад и доплаты — '+rub(model.base)+'.'
      : 'Часы и доплаты — '+rub(model.base)+(model.futureHours>0 ? ', включая ещё '+number(model.futureHours)+' ч по графику.'
        : model.futureHours===0 ? ', все часы учтены.' : ', без будущих смен.')}</span>
    {Boolean(model.additions?.total) && <span>В премию включено ещё <b>{rub(model.additions.total)}</b> по отчёту.</span>}
    {gap!==0 && <span data-bonus-gap="">По факту продаж премия в 1С <b>{rub(row.actual.bonus)}</b>, по формуле <b>{rub(row.computed.bonus)}</b>. Разница 1С с расчётом {delta(gap)}.</span>}
    {model.regional && !model.additions?.complete && <span data-missing-additions="">Выгрузка неполная. Для учёта всех доплат <a href="#report">загрузите отчёт 1С</a> с двумя строками заголовков до столбца AY.</span>}
    {model.additions?.mismatch && <span>Доплаты по видам расходятся с итогом 1С. В расчёте использована сумма расшифровки AW–AY.</span>}
    {showReport && <span data-official-forecast="">{bonusOnly?'Прогноз премии 1С':'С премией из 1С'} — <b>{rub(pay)}</b>.</span>}
    {Date.parse(report.date)-Date.parse(report.reportDate)>86400000 &&
      <span>Продажи после {formatDay(report.reportDate)} пока не учтены.</span>}
  </div>
}

function calculate(model, draft, base, presets, goal) {
  if (draft.choice === 'goal') {
    if (!(goal>0)) return {error:'Введите желаемую зарплату больше нуля.'}
    if (base===null) return {error:'Для подбора зарплаты укажите оплату за месяц без премии.'}
    const floor = draft.fromFact ? model.fact : model.forecast ?? model.fact
    const selection = targetSales(model,base,goal,floor)
    return selection.unreachable ? {error:'По этой шкале можно получить до '+rub(selection.maximum)+'. Уменьшите цель.'} : selection
  }
  const sales = draft.choice === 'manual' ? amounts(k => read(draft.fields[k]))
    : draft.choice === 'custom' ? draft.sales
    : presets.find(p=>p.id===draft.choice)?.sales ?? presets[0].sales
  return estimate(model,base??0,sales)
}

function Planner({row,model,report,draft}) {
  const [state,setState] = useState(() => draft.state ?? {
    choice:model.count === 0 ? 'pace' : 'suggestion', mode:'percent',
  })
  const update = patch => {
    const next = {...state,rangeMax:undefined,...patch}
    draft.state = next
    setState(next)
  }
  const baseText = state.base ?? number(model.base)
  const base = read(baseText)
  const goal = read(state.goal)
  const bonusOnly = base===null
  const analysis = useMemo(()=>analysePotential(model,base??0),[model,base])
  const presets = useMemo(()=>scenarioPresets(model,analysis),[model,analysis])
  const active = presets.find(p=>p.id===state.choice)
  const result = calculate(model,state,base,presets,goal)
  const days = shiftTargets(model,result)
  const sales = result.sales ?? analysis.current.sales
  const priority=analysis.best?.key
  const focus = state.choice==='goal' && result.sales && model.forecast && !state.fromFact
    ? [priority,...keys].find(k=>k && result.sales[k]>model.forecast[k]) ?? 'turnover'
    : active?.id==='plan' && priority ? priority
    : state.focus ?? active?.key ?? analysis.suggestion?.key ?? 'turnover'
  const month = report.reportDate.slice(0,7)
  const last = formatDay(month+'-'+daysInMonth(month))
  const choose = id => update({choice:id,focus:undefined,adjusted:false})
  const change = (key,n,mode,rangeMax) => {
    const next = changeTarget(model,sales,key,n,mode)
    update({choice:'custom', sales:next, focus:key, rangeMax, adjusted:key!=='turnover' && next.turnover>sales.turnover})
  }
  const reset = () => update({ choice:'pace',mode:'percent',base:undefined,goal:'',fields:undefined,fromFact:false,
    sales:undefined,focus:undefined,adjusted:false })
  const fields = state.choice==='manual' ? state.fields : salesText(sales)
  const manual = (key,text) => update({ choice:'manual',focus:key,fields:{ ...fields,[key]:text },adjusted:false })
  const target = text => update({goal:text,choice:text.trim()?'goal':'pace',focus:'turnover',adjusted:false})
  const difference = result.pay-goal
  return <>
    <Comparison model={model} analysis={analysis} result={result} bonusOnly={bonusOnly} active={active} choice={state.choice}>
      <div className="eg-coach">
        <Reason model={model} analysis={analysis} bonusOnly={bonusOnly}/>
        <GoalLine model={model} result={result} focus={focus}/>
      </div>
    </Comparison>
    <ScenarioInfo row={row} model={model} analysis={analysis} bonusOnly={bonusOnly} custom={state.base!==undefined} report={report}/>
    {!model.forecast && !model.closed && <p className="eg-notice">Не хватает прогноза продаж. Сравниваем с фактом из отчёта. <a href="#report">Проверьте данные 1С</a> и <a href="#schedule">график</a>.</p>}
    {model.adjusted && <p className="eg-notice">Прогноз скорректирован с учётом уже проданного и суммы категорий в обороте.</p>}
    {model.count==null && <p className="eg-notice"><a href="#schedule">Заполните график</a>, чтобы рассчитать продажи на смену.</p>}
    <div className="eg-presets">
      <div role="group" aria-label="Быстрые сценарии">
        {presets.map(item=><button type="button" key={item.id} data-preset={item.id} aria-pressed={item===active || (!active && state.choice==='suggestion' && item.id==='pace')}
          onClick={()=>choose(item.id)}>{presetLabel(item,model)}</button>)}
      </div>
      <button type="button" className="eg-reset" data-reset-plan="" onClick={reset}>Сбросить</button>
    </div>
    <SalesControls model={model} sales={sales} result={result} mode={state.mode} last={last} nextDay={days[0]} today={report.date}
      onPace={sales=>update({choice:'custom',sales,focus:'turnover',adjusted:false})}
      focus={focus} rangeMax={state.rangeMax} setMode={mode=>update({mode})} onChange={change}/>
    <div className="eg-caption">
      {state.adjusted ? <p role="status">Оборот увеличен до {rub(sales.turnover)}, чтобы в него вошли новые продажи категорий.</p>
        : state.mode==='pace' ? <p>Меняется только остаток продаж из прогноза. 0% сохраняет текущий темп.</p>
        : active?.id==='stretch' ? <p>Оборот от {active.percent}%, аксессуары и сервисы от 100%. Более высокие прогнозы сохранены.</p>
        : active?.id==='overview' ? <p>В этом варианте продажи магазина рассчитаны по темпу из «Обзора».</p>
        : <p>Аксессуары и сервисы входят в оборот. Сценарий не меняет отчёт и выплаты.</p>}
      {model.count>0 && <span>{periods(model)} до конца месяца</span>}
    </div>
    <div className="eg-fields">
      <div>
        <AmountField name="goal" label="Желаемая зарплата" placeholder="Например, 100 000" value={state.goal??''}
          invalid={!!state.goal?.trim() && !(goal>0)} onChange={target} onFormat={goal=>update({goal})}/>
        {goal>0 && Number.isFinite(result.pay) && !bonusOnly && <p className={tone(difference)} data-goal-status="">
          {difference<0 ? 'До цели '+rub(-difference)
            : state.choice==='goal' && model.forecast && !state.fromFact && analysis.current.pay>=goal ? 'При текущем темпе вы уже выходите на эту сумму.'
            : difference>=1 ? 'Выше цели на '+rub(difference) : 'Цель достигнута'}</p>}
        {goal>0 && model.forecast && <div role="group" className="eg-floor" aria-label="Подбор продаж для зарплаты">
          <button type="button" aria-pressed={state.choice==='goal' && !state.fromFact}
            onClick={()=>update({choice:'goal',fromFact:false,adjusted:false})}>Сохранить темп</button>
          <button type="button" aria-pressed={state.choice==='goal' && !!state.fromFact}
            onClick={()=>update({choice:'goal',fromFact:true,adjusted:false})}>Считать от факта</button>
        </div>}
      </div>
      <details className="eg-base" open={model.base===null || undefined}>
        <summary>{model.store?'Оклад и доплаты':'Часы и доплаты'} <b>{base===null?'Указать сумму':rub(base)}</b></summary>
        <AmountField name="base" label="Оплата за месяц без премии" value={baseText} placeholder="Сумма за весь месяц"
          invalid={state.base!==undefined && base===null} onChange={base=>update({base})}/>
        <p>Укажите оплату за месяц с переработками и праздниками. Отгрузки и дополнительные премии сюда не входят. Сумма применяется в обоих вариантах.</p>
        {state.base!==undefined && <button type="button" onClick={()=>update({base:undefined})}>Вернуть сумму из отчёта</button>}
      </details>
    </div>
    {(result.error || (state.base!==undefined && bonusOnly)) && <p role="alert" className="eg-alert">
      {result.error ?? 'Введите оплату без премии в рублях. Пока показана только премия.'}</p>}
    <PlannerDetails model={model} analysis={analysis} result={result} base={base} goal={goal} days={days}
      fields={fields} manual={manual} choose={choose} date={report.date} reportDate={report.reportDate}
      onSelect={sales=>update({choice:'custom',sales,focus:'turnover',adjusted:false})}/>
  </>
}

export function mountPlanner(container) {
  const root = createRoot(container)
  return {
    render(row,report,draft) {
      const model = plannerModel(row,report.settings)
      root.render(model.error ? <p className="eg-notice">{model.error} <a href="#report">Проверить отчёт</a></p>
        : <Planner key={row.key} row={row} model={model} report={report} draft={draft}/>)
    },
    unmount:()=>root.unmount(),
  }
}
