import { message } from './insights.js'
import { date, money, pct } from './overview.js'
import { evaluateShares } from './growth.js'
import { pulseMetrics } from './pulse.js'
import { salesKeys } from './sales-analysis.js'

function priority(totals) {
  const item=evaluateShares(totals).below.find(row=>['accessories','services'].includes(row.key))
  if (!item) return ''
  const target=item.recovery?.per100k
  const digits=pct(item.fact)===pct(item.plan)?6:2
  const share=n=>n.toLocaleString('ru-RU',{maximumFractionDigits:digits})+'%'
  return `\n\nФокус месяца · ${item.label.toLowerCase()}\nДоля ${share(item.fact)} при плане ${share(item.plan)}.`+
    (Number.isFinite(target)?` Чтобы выйти на плановую долю к цели по обороту, нужно около ${money(target)} на каждые 100 тыс. ₽ продаж.`:'')
}

export function briefing(data,daily,interim) {
  const store=data.storeName || 'Магазин'
  const note=daily && daily.usedDays<Number(data.date.slice(-2))-1
    ? 'Цели предварительные. Продажи за вчера ещё не учтены.\n'
    : data.summary?.stale ? `Последний отчёт за ${date(data.reportDate)}.\n` : ''
  const focus=priority(data.totals)
  if (!interim || data.pulse?.state!=='ready')
    return store+'\n'+note+message(data,daily)+focus

  const {store:rows,team}=pulseMetrics(data.pulse,!!daily)
  const lines=[`${store} · ${date(data.date)}`,`Смена на ${data.pulse.asOf} МСК`,note.trim()]
  const result=r=>{
    if (r.fact===null) return 'нет факта'
    if (r.goal===null) return money(r.fact)+' · нет цели'
    if (r.goal<=0) return money(r.fact)+' · '+(r.left>0?'осталось '+money(r.left):'план выполнен')
    return `${money(r.fact)} из ${money(r.goal)} (${pct(r.done)}) · `+(r.left>0?'осталось '+money(r.left):'цель взята')
  }
  for(const [key,label] of Object.entries(salesKeys)) lines.push(label+' — '+result(rows[key]))
  const t=rows.turnover
  if (t.hourly>0) lines.push('','До 21:00 нужно в среднем '+money(Math.ceil(t.hourly))+' в час.')
  if (Number.isFinite(t.forecast) && data.pulse.fraction<1)
    lines.push('При текущем темпе оборот за смену — '+money(t.forecast)+'.')
  if (team.length) {
    lines.push('','Оборот по смене')
    const names=team.map(p=>p.name.split(' ')[1]||p.name)
    team.forEach((p,i)=>lines.push((names.indexOf(names[i])===names.lastIndexOf(names[i])?names[i]:p.name)+' — '+result(p.rows.turnover)))
  }
  return lines.join('\n')+focus
}

export function setupBriefing(root,getData,getDaily) {
  const dialog=root.querySelector('[data-briefing]')
  const field=dialog.querySelector('textarea')
  const format=dialog.querySelector('select')
  const status=dialog.querySelector('[role=status]')
  const source=dialog.querySelector('[data-wait]')
  const warning=dialog.querySelector('#brief-warning')
  const copy=dialog.querySelector('[data-copy-brief]')
  let stale=false
  /** @param {boolean} outdated */
  function setOutdated(outdated) {
    if (outdated===stale) return
    stale=outdated
    source.setAttribute('aria-hidden',String(outdated))
    warning.setAttribute('aria-hidden',String(!outdated))
    for (const control of [field,copy]) {
      if (outdated) control.setAttribute('aria-describedby',warning.id)
      else control.removeAttribute('aria-describedby')
    }
  }
  function updateText(reset=false) {
    const data=getData()
    if (!data?.store) { dialog.close();return }
    const ready=data.pulse?.state==='ready'
    format.querySelector('[value=now]').hidden=!ready
    if (reset || (!ready && format.value==='now')) format.value='morning'
    source.textContent=ready && data.pulse.asOf ? `Доступен итог смены на ${data.pulse.asOf} МСК.`
      : 'Промежуточный итог появится после утреннего и дневного отчётов.'
    const text=format.value==='short' ? message(data,getDaily()) : briefing(data,getDaily(),format.value==='now')
    if (reset || text!==field.value) {
      field.value=text
      field.scrollTop=0
      status.textContent=reset?'':'Текст обновлён по данным 1С.'
    }
  }
  root.querySelector('[data-open-brief]').onclick=()=>{
    updateText(true)
    dialog.showModal()
  }
  format.onchange=()=>{updateText();status.textContent=''}
  copy.onclick=async()=>{
    const text=field.value
    try {
      await navigator.clipboard.writeText(text)
      if (text===field.value) status.textContent='Текст скопирован'
    } catch {
      field.focus()
      field.select()
      status.textContent='Скопируйте выделенный текст вручную.'
    }
  }
  return {setOutdated, update(){if(dialog.open)updateText()}}
}
