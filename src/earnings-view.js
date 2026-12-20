import { earningsModel, estimate, keys, milestone, money, opportunities, targetSales } from './earnings.js'

const labels = {turnover:'Оборот',accessories:'Аксессуары',services:'Сервисы'}
const decimal = new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2})
const rub = n => Number.isFinite(n) ? decimal.format(n)+'\u00a0₽' : '—'
const value = n => Number.isFinite(n) ? decimal.format(n) : ''
const fullPercent = n => Math.floor(Number((n*100).toPrecision(15)))+'%'
function read(input) {
  const raw=input.value.replace(/\s/g,'').replace(',','.')
  return /^\d{1,12}(?:\.\d{0,2})?$/.test(raw) ? Number(raw) : null
}
const input = (key,label,placeholder='')=>`<input type="text" inputmode="decimal" autocomplete="off"
  aria-label="${label}, рубли" data-amount="${key}" placeholder="${placeholder}">`
const item = (label,amount)=>`<div><span>${label}</span><b>${rub(amount)}</b></div>`

function ladder(model,base) {
  if (base===null) return ''
  const rows=[]
  for(const step of [80,85,90,95,100,105,110,120]){
    const scenario=milestone(model,base,step)
    if(scenario.error || Math.floor(scenario.rates.turnover*100+1e-8)!==step) continue
    rows.push(`<button type="button" data-step="${step}">
      <strong>${step}%</strong><span>${rub(scenario.left.turnover)}</span><b>${rub(scenario.pay)}</b></button>`)
  }
  if(!rows.length)return ''
  return `<p>План по аксессуарам и сервисам выполнен минимум на 100%. Нажмите на строку, чтобы подставить суммы продаж.</p>
    <div class="eg-steps"><div><span>Оборот</span><span>Осталось</span><span>Зарплата</span></div>${rows.join('')}</div>`
}

function summary(model,result,goal,manual) {
  if(result.error)return `<p class="eg-alert">${result.error}</p>`
  if(result.unreachable)return `<p class="eg-alert">По этой шкале можно получить до ${rub(result.maximum)}. Уменьшите цель.</p>`
  const gap = goal===null ? null : money(goal-result.pay)
  const status=gap===null ? (manual?'Ваши суммы':'При выполнении планов')
    : gap>0 ? 'До цели '+rub(gap) : gap<=-1 ? 'Выше цели на '+rub(-gap) : 'Цель достигнута'
  const { turnover, accessories, services } = result.left
  const average = model.count>0 && turnover>0
    ? item(model.store?'В среднем за день':'В среднем за смену', Math.ceil(turnover/model.count)) : ''
  const note = goal!==null && !manual && !turnover ? 'Для этой цели достаточно текущих продаж.'
    : !model.count && turnover>0 ? model.count===0
      ? 'В этом месяце по графику не осталось '+(model.store?'дней.':'смен. Проверьте график.')
      : '<a href="#schedule">Загрузите график</a>, чтобы увидеть расчёт на смену.' : ''
  return `<div class="eg-pay"><div><span>Зарплата по сценарию</span>
      <strong>${rub(result.pay)}</strong></div><b class="${gap>0?'eg-short':''}">${status}</b></div>
    <div class="eg-parts">
      ${item('Премия',result.bonus)}
      <div><span>Выполнение плана оборота</span><b>${fullPercent(result.rates.turnover)}</b></div>
      ${item('Осталось продать',turnover)}${average}
    </div>
    ${turnover>0?`<p>До конца месяца осталось продать аксессуаров на ${rub(accessories)} и сервисов на ${rub(services)}.</p>
      ${model.todayShare>0?'<p><b>Цель на сегодня — '+rub(Math.ceil(turnover*model.todayShare))+' по обороту.</b></p>':''}`:''}
    ${note?`<p>${note}</p>`:''}`
}

function template(m) {
  const source=m.store?'Продажи магазина':'Личные продажи'
  const calendar=m.count ? ` · ${m.store?'дней':'смен'} осталось\u00a0${m.count}`:''
  return `<div class="eg-head"><h3>Сколько нужно продать</h3>
    <button type="button" data-clear>Сбросить</button></div>
    <p>${source}${calendar}. Сценарий не меняет отчёт.</p>
    <div class="eg-fields">
      <label>Желаемая зарплата за месяц, ₽${input('goal','Желаемая зарплата','Например, 100 000')}</label>
      <details class="eg-base" ${m.base===null?'open':''}>
        <summary>Часы и доплаты · <span data-base-value></span></summary>
        <label>Часы и доплаты за весь месяц, ₽${input('base','Оплата за месяц без премии','Например, 35 000')}</label>
        <p>Сложите оплату смен и доплаты за месяц. Например, 160\u00a0ч × 250\u00a0₽ + 2\u00a0000\u00a0₽ = 42\u00a0000\u00a0₽.</p>
        <p data-base-hint></p>
      </details>
    </div>
    <div class="eg-result" role="status" aria-live="polite" aria-atomic="true"></div>
    <details class="eg-manual"><summary>Изменить продажи вручную</summary>
    <p>Укажите суммы за месяц с учётом уже совершённых продаж. Аксессуары и сервисы входят в оборот.</p>
    <div class="eg-goals">${keys.map(k=>`<div class="eg-goal">
      <div><strong>${labels[k]}</strong><span>План ${rub(m.plan[k])} · Факт ${rub(m.fact[k])}</span></div>
      <label>За месяц, ₽${input(k,labels[k]+' за месяц')}</label>
      <div class="eg-rest" data-rest="${k}"></div></div>`).join('')}</div>
    <div class="eg-actions">
      <button type="button" data-auto>Рассчитать по цели</button>
      <button type="button" data-fact>Подставить факт</button>
    </div>
    </details>
    <details class="eg-ladder"><summary>Потенциал заработка</summary><div data-boost></div><div data-steps></div></details>
    <details class="eg-info"><summary>Как устроен расчёт</summary>
      <p>Целевая премия ${rub(m.grade)} · ${m.importedGrade?'из 1С':'расчёт по грейду'}. ${m.store?'Шкала управляющего.':'Шкала продавцов V2.'} Учитываются полные проценты оборота. Влияние аксессуаров и сервисов ограничено 100% плана каждой категории.</p>
      <p>Подбираем оборот, при котором выплата достигает цели. Оставшиеся планы аксессуаров и сервисов закрываем в одинаковой пропорции. Это один из возможных вариантов.</p>
      <p>На смену показано среднее. Цель на сегодня учитывает оставшиеся ${m.store?'дни':'смены по графику'} и декабрьские веса только в декабре 2026 года. Суммы округлены вверх до рубля.</p>
      <p>Это оценка без дополнительных удержаний. Ввод не меняет отчёт, начисления и цели смены. После перезагрузки страницы сценарий сбросится.</p>
    </details>`
}

export function renderEarnings(root,row,settings,draft) {
  const m=earningsModel(row,settings)
  if (m.error) {
    root.oninput=root.onfocusin=root.onfocusout=root.onclick=null
    const hint=document.createElement('p')
    hint.textContent=m.error
    root.replaceChildren(hint)
    return
  }
  root.innerHTML=template(m)
  const find=s=>root.querySelector(s)
  const inputs=Object.fromEntries([...root.querySelectorAll('[data-amount]')].map(e=>[e.dataset.amount,e]))
  const goal=inputs.goal, base=inputs.base
  const amount=()=>Object.fromEntries(keys.map(k=>[k,read(inputs[k])]))
  const fill=sales=>{for(const k of keys)inputs[k].value=value(sales?.[k])}
  let manual=!!draft.sales
  let custom=draft.base!==undefined
  goal.value=draft.goal ?? ''
  base.value=draft.base ?? value(m.base)
  if(manual)fill(draft.sales)
  function update(){
    const fixed=read(base), target=read(goal)
    const result=goal.value.trim() && (target===null || target===0) ? {error:'Введите сумму больше нуля, например 100\u00a0000.'}
      : manual ? estimate(m,fixed,amount())
      : target!==null ? targetSales(m,fixed,target) : milestone(m,fixed,100)
    if(!manual)fill(result.sales??m.fact)
    draft.goal=goal.value
    draft.base=custom?base.value:undefined
    draft.sales=manual?amount():null
    find('[data-base-value]').textContent=fixed===null?'укажите сумму':rub(fixed)
    find('[data-base-hint]').textContent=custom ? 'Оплата без премии задана вручную для этого сценария.'
      : m.base===null ? 'В отчёте нет оплаты без премии. Введите сумму вручную.'
      : m.extra!=null ? m.hoursLeft>0 ? 'В сумму входят начисления и ещё '+value(m.hoursLeft)+'\u00a0ч по тарифу 1С без будущих доплат.' : 'Учтены все часы по графику.'
      : 'Учтены только начисления без премии. Можно указать сумму с будущими сменами.'
    const waiting=m.base===null && !custom && !goal.value.trim() && !manual
    goal.setAttribute('aria-invalid',String(!!goal.value.trim() && !(target>0)))
    base.setAttribute('aria-invalid',String(!waiting && fixed===null))
    find('[data-clear]').hidden=!goal.value && !custom && !manual
    find('.eg-result').hidden=waiting
    find('.eg-result').innerHTML=waiting?'':summary(m,result,target,manual)
    if(!manual && result.sales && fixed!==null && !custom && m.extra==null)
      find('.eg-result').insertAdjacentHTML('beforeend','<p>Учтены только начисленные часы. Чтобы добавить будущие смены, уточните оплату за часы выше.</p>')
    for(const k of keys){
      const left=result.left?.[k]
      find(`[data-rest="${k}"]`).innerHTML=left===undefined?'':item('Осталось',left)
        +(m.count?item(m.store?'В день':'В смену',Math.ceil(left/m.count)):'')
        +(m.todayShare>0?item('Сегодня',Math.ceil(left*m.todayShare)):'')
    }
    const boosts=opportunities(m,result)
    find('[data-boost]').innerHTML=boosts.length?`<h3>Как увеличить премию</h3>
      <p>Если сверх сценария закрыть остаток плана одной категории, её продажи войдут в оборот. Варианты рассчитаны отдельно.</p>
      ${boosts.map(b=>`<p><b>${labels[b.key]}</b> · продать ещё ${rub(b.add)} → премия +${rub(b.gain)}</p>`).join('')}`:''
    const steps=ladder(m,fixed)
    if (find('[data-steps]').dataset.base!==String(fixed)){
      find('[data-steps]').innerHTML=steps
      find('[data-steps]').dataset.base=String(fixed)
    }
    find('.eg-ladder').hidden=!steps && !boosts.length
    find('[data-auto]').disabled=target===null || target<=0
  }
  root.oninput=e=>{
    if(e.target===base)custom=true
    else manual=e.target!==goal
    update()
  }
  root.onfocusout=e=>{
    if(e.target.matches('[data-amount]') && read(e.target)!==null)e.target.value=value(read(e.target))
  }
  root.onfocusin=e=>{
    if(e.target.matches('[data-amount]'))e.target.select()
  }
  root.onclick=e=>{
    const button=e.target.closest('button')
    if(!button)return
    if(button.hasAttribute('data-clear')){
      goal.value=''
      base.value=value(m.base)
      manual=custom=false
      find('.eg-base').open=m.base===null
      find('.eg-manual').open=false
      find('.eg-ladder').open=false
      goal.focus({preventScroll:true})
    }else if(button.hasAttribute('data-auto'))manual=false
    else{
      manual=true
      fill(button.dataset.step?milestone(m,read(base),Number(button.dataset.step)).sales:m.fact)
    }
    update()
    if(button.dataset.step || button.hasAttribute('data-auto') || button.hasAttribute('data-fact')){
      find('.eg-result').scrollIntoView({block:'nearest'})
    }
  }
  update()
}
