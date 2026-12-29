import { escapeHtml as esc, sheetHeading } from './view-utils.js'
import { readPreference, savePreference } from './preferences.js'
import { money, pct, date } from './overview.js'

const stages=[
  [0,'Основание'],[25,'Башня'],[50,'Огни маяка'],[75,'Световой луч'],
  [100,'Северное сияние'],[110,'Золотой маяк'],[120,'Праздничный маяк'],
]
const names={turnover:'Оборот',accessories:'Аксессуары',services:'Сервисы'}
const valid=Number.isFinite
const time=at=>new Date(at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})
const value=(n,unit)=>!valid(n)?'—':unit==='₽'?money(n):unit==='%'?pct(n):String(n)
const plus=n=>(n>0?'+':'')+money(n)
const bar=(n,max)=>`<div class="gm-meter" aria-hidden="true"><i style="--fill:${valid(n)&&max>0?Math.max(0,Math.min(100,n*100/max)):0}%"></i></div>`
const earned=p=>p.badges.filter(b=>b.earned)
const awardIcons=(p)=>p.badges.map((b,i)=>`<button type="button" class="gm-badge" data-badge="${i}">
  <canvas width="160" height="160" aria-hidden="true"></canvas>
  <span>${b.title}</span><small>${b.earned?'Получено':'Закрыто'}</small></button>`).join('')

function progress(row,event=false){
  const {title,goal,unit,xp}=row
  const n=row.value
  const done=event?valid(n)&&goal>0&&n>=goal:row.done
  const measured=valid(n)&&goal>0
  const unitTitle=['₽','%'].includes(unit)?'':' '+unit
  return `<div class="gm-task ${done?'gm-done':''}">
    <div><b>${title}</b>${event?'':`<strong>${done?'+':''}${xp} XP</strong>`}</div>
    ${event?`<small>${row.hint}</small>`:''}
    ${measured?bar(n,goal):''}
    <span>${measured?`${value(n,unit)} из ${value(goal,unit)}${unitTitle}`:goal>0?
      `Цель ${value(goal,unit)}${unitTitle} · нет данных о факте`:'Недостаточно данных'}${done?' · выполнено':''}</span>
    ${row.steps?`<dl>${row.steps.map(s=>`<div><dt>${names[s.key]}</dt><dd>${money(s.value)} / ${s.goal<=0 && valid(s.goal)?'план закрыт':money(s.goal)}</dd></div>`).join('')}</dl>`:''}
  </div>`
}

function shift(p,data) {
  const subtitle=!p.scheduled?'Нет графика для продавца.':!p.hours?'Сегодня выходной. Серия сохраняется.':
    data.state==='ready'?'':data.state==='opening'?'Цели готовы. Ждём следующую загрузку за смену.':
      'Для факта нужны утренний и дневной отчёты за сегодня.'
  return `<article class="gm-card gm-tasks">
    <div class="row-title"><h2>Задания смены</h2>${p.hours?`<span>${p.hours} ч · ${p.tasks.filter(t=>t.done).length} из ${p.tasks.length} выполнено</span>`:''}</div>
    ${subtitle?`<p>${subtitle}</p>`:''}
    ${p.tasks.map(t=>progress(t)).join('')}
    ${p.hours?`<p>Цели ${data.byHours?'по часам смены':'по личным остаткам'}. Для заданий по чекам нужны две полные выгрузки за день.</p>`:''}
    <details class="gm-log"><summary>Опыт по сменам · ${p.xp-earned(p).length*200} XP</summary>
      ${p.log.length?p.log.map(row=>`<div><b>${date(row.date)} · ${row.xp} XP</b>
      ${row.wins.length?row.wins.map(t=>`<small>${t.title} · +${t.xp} XP</small>`).join(''):'<small>Нет подтверждённых заданий</small>'}</div>`).join(''):'<small>Пока нет смен с утренней и дневной загрузкой.</small>'}
      <small>Дополнительно за медали · ${earned(p).length*200} XP</small>
    </details>
  </article>`
}

function impact(p,data) {
  const r=p.impact
  return `<article class="gm-card gm-impact">
    <h2>${r?.single?'Последняя продажа':'Изменения премии'}</h2>
    ${valid(r?.change)?`<p>${time(data.priorAt)} → ${time(data.updatedAt)} МСК</p>
      <dl class="gm-diff"><div><dt>Прирост оборота</dt><dd>${plus(r.sales)}</dd></div>
      <div><dt>Изменение премии</dt><dd>${plus(r.change)}</dd></div></dl>`:'<p>Для сравнения нужны две загрузки с одинаковыми планами и данными о премии.</p>'}
    ${valid(p.earned)?`<p>За задания с предыдущей загрузки · ${p.earned>0?'+':''}${p.earned} XP</p>`:''}
    ${r?`<div class="gm-next"><b>Расчётная премия · ${money(r.bonus)}</b>
      ${r.next?`<p>Ещё ${money(r.next.left)} оборота до ${pct(r.next.rate)} плана. При тех же суммах аксессуаров и сервисов прибавка составит ${money(r.next.gain)}.</p>`:''}
      ${r.addition?`<p>${names[r.addition.key]} · до плана ${money(r.addition.add)}. Если продать их на эту сумму, прибавка к премии составит ${money(r.addition.gain)}.</p>`:''}
      <small>Оценки по формуле V2. Каждый сценарий считается отдельно. Итоговая выплата — по 1С.</small></div>`:''}
    <button class="button button-quiet" data-scenario>Открыть конструктор зарплаты</button>
  </article>`
}

function gameBody(p,data) {
  const level=1+Math.floor(p.xp/500)
  return `<div class="gm-score">
    <div><small>Уровень ${level}</small><b>${p.xp} XP за месяц</b>${bar(p.xp%500,500)}<small>До уровня ${level+1} · ${500-p.xp%500} XP</small></div>
    <div><small>Успешные смены подряд</small><b>${p.streak}</b><small>Лучшая серия · ${p.best}</small></div>
    <div><small>Награды месяца</small><b>${earned(p).length} из ${p.badges.length}</b><small>По 200 XP за награду</small></div>
  </div>
  ${p.unknown?`<p class="gm-missing">Смен без результата · ${p.unknown}. Для продолжения серии нужны отчёты за эти смены.</p>`:''}
  <div class="gm-grid">${shift(p,data)}${impact(p,data)}</div>
  <article class="gm-card"><div class="row-title"><h2>Витрина наград</h2><span>Нажмите на медаль, чтобы рассмотреть её</span></div>
    <div class="gm-badges">${awardIcons(p)}</div></article>`
}

function team(data,level){
  const next=stages[level+1]
  return `<div class="gm-hero">
    <div class="gm-copy">
      <span class="gm-eyebrow">Маяк Архангельска</span>
      <div class="gm-total">${valid(data.rate)?pct(Math.min(data.rate,120)):'—'}</div>
      <span class="gm-scale">от плана магазина · шкала до 120%</span>
      ${bar(data.rate,120)}
      <div class="gm-amount">Продано на ${money(data.fact)}${data.rate>120?' ('+pct(data.rate)+')':''} · план ${money(data.plan)}</div>
      <div class="gm-unlock">${!valid(data.rate)?'Для расчёта нужен оборот магазина':next?`До этапа «${next[1]}» · ${money(Math.ceil(data.plan*next[0]/100-data.fact))}`:'Открыты все этапы'}</div>
    </div>
    <div class="gm-island"><canvas tabindex="0" aria-label="Маяк. Поворачивайте пальцем или стрелками влево и вправо"></canvas>
      <span data-stage-label></span></div>
  </div>
  <div class="gm-path" role="group" aria-label="Посмотреть этапы маяка">
    ${stages.map(([rate,title],i)=>`<button type="button" data-stage="${i}" aria-pressed="${level===i}" ${level===i?'aria-current="step"':''}>
      <b>${rate}%</b><span>${title}</span></button>`).join('')}
  </div>
  <details data-gm-events><summary>Командные события · ${data.events.length}</summary>
    <div class="gm-events">${data.events.map(e=>progress(e,true)).join('')}</div>
    <p>Для событий за день, неделю и выходные нужны отчёты с начала периода. Возвраты могут изменить результат.</p>
  </details>`
}

const rules=`<details class="gm-card gm-rules"><summary>Как устроена игра</summary>
  <p>Один сезон длится месяц. Задания и медали дают опыт, каждые 500 XP открывают уровень. Опыт не влияет на деньги. При исправлении отчёта или графика прогресс пересчитывается.</p>
  <p>На 10 часов смены цель — 3 чека с основным товаром и аксессуаром, 2 чека со страховкой. Для других смен число чеков пересчитывается по часам с округлением вверх. Учитываются только позиции этого продавца.</p>
  <p>«Прорыв» появляется для самой отстающей утром доли аксессуаров или сервисов. Чтобы получить опыт, нужно продать эту категорию и восстановить долю. «Идеальная смена» требует всех положительных целей дня.</p>
  <p>Серия растёт при выполнении цели по обороту. Выходные пропускаются. Текущая смена не прерывает серию до следующего дня. Учитываются сохранённые загрузки, без предположений о продажах после них.</p>
  <p>Маяк строится по строке «Итого». Кнопки этапов дают посмотреть будущий вид, не меняя результат команды. События общие, без сравнения продавцов.</p></details>`

export function renderGame(root,api,scenario) {
  const reduced=matchMedia('(prefers-reduced-motion: reduce)')
  let motion=readPreference('game-motion')!=='off'&&!reduced.matches
  let data,chosen,id=0,scene,stop,stage,preview,toastTimer,spinning
  root.innerHTML=`<header class="row-title"><div><h1 class="section-heading" id="game-title">Большая игра</h1>
    <p data-game-date></p></div><button type="button" class="preference" role="switch" data-motion>Анимация</button></header>
    <div class="status" role="status" data-motion-status></div>
    <p data-game-status role="status"></p><div data-game-content hidden>
      <section class="gm-team gm-card" aria-label="Команда магазина"></section>
      <div class="gm-choose row-title"><label>Продавец <select data-player></select></label>
        <span>Общая игра · без рейтинга</span></div>
      <div data-player-card></div>${rules}</div>
    <div role="status" class="gm-toast" hidden></div>
    <dialog class="sheet gm-prize" aria-labelledby="award-name">
      ${sheetHeading('Награда','award-name')}
      <canvas tabindex="0" aria-label="Медаль. Поворачивайте пальцем или стрелками" width="480" height="480"></canvas>
      <strong></strong><p></p><small>Проведите пальцем или нажмите ← →</small>
    </dialog>`
  const get=s=>root.querySelector(s)
  const select=get('[data-player]'),status=get('[data-game-status]'),dialog=get('dialog')
  const current=()=>data.members.find(p=>p.key===chosen)
  function applyMotion() {
    root.classList.toggle('gm-still',!motion)
    get('[data-motion]').setAttribute('aria-checked',String(motion))
  }
  applyMotion()
  function showStage(n) {
    preview=n
    stop?.()
    for(const button of root.querySelectorAll('[data-stage]'))button.setAttribute('aria-pressed',String(+button.dataset.stage===n))
    get('[data-stage-label]').textContent=(n===stage?'Сейчас · ':'Просмотр · ')+stages[n][1]
    if(scene)stop=scene.watchScene(get('.gm-island canvas'),n,motion)
  }
  get('[data-motion]').onclick=()=>{
    motion=!motion
    get('[data-motion-status]').textContent=savePreference('game-motion',motion?'on':'off')
    applyMotion()
    if(data&&!data.empty)showStage(preview)
  }
  reduced.onchange=()=>{if(reduced.matches && motion){motion=false;applyMotion();if(data&&!data.empty)showStage(preview)}}
  function showMember(){
    const p=current()
    const logOpen=get('.gm-log')?.open
    get('[data-player-card]').innerHTML=gameBody(p,data)
    get('.gm-log').open=!!logOpen
    select.value=p.key
    if(scene)root.querySelectorAll('.gm-badge canvas').forEach((canvas,i)=>{
      const b=p.badges[i]
      scene.paintMedal(canvas,b.id,b.earned)
    })
  }
  select.onchange=()=>{chosen=select.value;showMember()}
  function prize(b) {
    const canvas=dialog.querySelector('canvas')
    dialog.querySelector('h2').textContent=b.title
    dialog.querySelector('strong').textContent=b.earned?'Получено · +200 XP':'Награда · 200 XP'
    dialog.querySelector('p').textContent=b.rule
    dialog.showModal()
    let angle=-.2,x,start=performance.now()
    const draw=()=>scene?.paintMedal(canvas,b.id,b.earned,angle)
    const rotate=d=>{cancelAnimationFrame(spinning);angle+=d;draw()}
    canvas.onpointerdown=e=>{x=e.clientX;canvas.setPointerCapture(e.pointerId)}
    canvas.onpointermove=e=>{if(canvas.hasPointerCapture(e.pointerId)){rotate((e.clientX-x)*.021);x=e.clientX}}
    canvas.onkeydown=e=>{
      if(['ArrowRight','ArrowLeft'].includes(e.key)){e.preventDefault();rotate(e.key==='ArrowRight'?.2:-.2)}
    }
    function spin(time){
      const f=Math.min(1,(time-start)/950)
      angle=-.2+Math.PI*2*(1-(1-f)**3)
      draw()
      if(f<1)spinning=requestAnimationFrame(spin)
    }
    draw()
    if(motion)spinning=requestAnimationFrame(spin)
  }
  dialog.onclose=()=>cancelAnimationFrame(spinning)
  root.addEventListener('click',e=>{
    const button=e.target.closest('button')
    if(!button)return
    if(button.hasAttribute('data-badge'))prize(current().badges[+button.dataset.badge])
    if(button.hasAttribute('data-stage'))showStage(+button.dataset.stage)
    if(button.hasAttribute('data-scenario'))scenario(chosen)
  })
  function draw(result) {
    const prior=data?.members?.find(p=>p.key===chosen)
    const previousMonth=data?.date.slice(0,7)
    const active=document.activeElement
    const focused=active?.closest('[data-badge],[data-stage],summary')
    const logFocused=focused?.closest('.gm-log')
    const open=get('[data-gm-events]')?.open
    data=result
    if(!current())chosen=(data.members.find(p=>p.hours>0)??data.members[0]).key
    const p=current()
    get('[data-game-content]').hidden=false
    get('[data-game-date]').textContent=data.store+' · '+time(data.updatedAt)+' МСК'
    stage=stages.findLastIndex(([rate])=>rate<=(data.rate??0))
    stage=Math.max(0,stage)
    get('.gm-team').innerHTML=team(data,stage)
    get('[data-gm-events]').open=!!open
    showStage(stage)
    select.innerHTML=data.members.map(m=>`<option value="${esc(m.key)}">${esc(m.name)}${m.hours?' · в смене':''}</option>`).join('')
    showMember()
    if(focused && !focused.isConnected) {
      const field=focused.hasAttribute('data-badge')?'data-badge':'data-stage'
      const match=focused.tagName==='SUMMARY'?get(logFocused?'.gm-log summary':'[data-gm-events] summary'):get('['+field+'="'+focused.getAttribute(field)+'"]')
      match?.focus({preventScroll:true})
    }
    if(prior?.key===p.key && previousMonth===data.date.slice(0,7) && p.xp>prior.xp) {
      const toast=get('.gm-toast')
      const badge=earned(p).find(b=>!earned(prior).some(a=>a.id===b.id))
      toast.textContent=(badge?'Новая награда · '+badge.title:'Задание выполнено')+' · +'+(p.xp-prior.xp)+' XP'
      toast.hidden=false
      clearTimeout(toastTimer)
      toastTimer=setTimeout(()=>{toast.hidden=true},4500)
    }
  }
  async function refresh(){
    const request=++id
    if(!data)status.textContent='Загружаем результаты…'
    try {
      const [result,art]=await Promise.all([api('/game',{signal:AbortSignal.timeout(15000)}),import('./game-scene.js')])
      if(id!==request)return
      scene=art
      if(result.empty || !result.members.length){
        status.classList.remove('gm-stale')
        stop?.();data=null
        get('[data-game-content]').hidden=true
        get('[data-game-date]').textContent=''
        status.innerHTML='Для игры нужен <a href="#report">отчёт Архангельска за текущий месяц</a>.'
        return
      }
      status.classList.toggle('gm-stale',result.reportDate!==result.date&&!result.discrepancy)
      status.textContent=[result.reportDate!==result.date?'Сегодня отчёта ещё нет. Показаны последние данные.':'',
        result.discrepancy?'Чеки не прошли сверку. Маяк показывает «Итого» 1С. Проверьте раздел «Качество продаж» в обзоре.':''].filter(Boolean).join(' ')
      if(JSON.stringify(data)!==JSON.stringify(result)) {
        if(dialog.open)dialog.close()
        draw(result)
      }
    } catch(e){if(id===request){status.classList.remove('gm-stale');status.textContent=e.message+(data?' Показаны последние загруженные данные.':'')}}
  }
  setInterval(()=>{if(!root.hidden&&!document.hidden&&document.querySelector('[data-logout]').hidden===false)void refresh()},20000)
  return refresh
}
