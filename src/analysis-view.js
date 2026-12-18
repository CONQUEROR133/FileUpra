import { salesChanges, monthlyPace, salesKeys } from './sales-analysis.js'
import { money, pct } from './overview.js'

const number = n=> n.toLocaleString('ru-RU',{maximumFractionDigits:2})
const signed = (n,unit)=> {
  if (!Number.isFinite(n)) return 'Нет данных'
  const value=Number(n.toFixed(2))
  const sign=value>0?'+':value<0?'−':''
  return `<span class="${value>0?'sa-up':value<0?'sa-down':''}">${sign}${number(Math.abs(value))}\u00a0${unit}</span>`
}
const stamp = v=>new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',
  day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'})
const facts = (label,value,detail)=>`<div><dt>${label}</dt><dd>${value}</dd><dd>${detail}</dd></div>`

export function changeView(r,previous) {
  const rows=salesChanges(r,previous)
  if (!rows) return '<p class="sa-note">Нет сопоставимой загрузки этого магазина за месяц.</p>'
  const decline=rows.some(x=>x.amount<0)
  return `<p class="sa-note">${stamp(previous.updatedAt??previous.updated_at)} → ${stamp(r.updatedAt??r.updated_at)} МСК</p>
    <dl class="sa-strip">${rows.map(x=>facts(x.label,signed(x.amount,'₽'),
      (x.key==='turnover'?'Прогноз месяца ':'Доля в обороте ')+signed(x.points,'п.п.'))).join('')}</dl>
    ${decline?'<p class="sa-note sa-alert">Накопленный факт снизился. Проверьте возвраты и исправления в 1С.</p>':''}`
}

function riskView(totals,summary) {
  const rows=monthlyPace(totals,summary.share)
  const count=rows.filter(x=>x.state==='behind').length
  const label=count?'Ниже темпа · '+count:rows.some(x=>x.state==='missing')?'Не все данные':'Без отставания'
  return `<details data-fold="pace"><summary>Темп до конца месяца <span class="sa-tag ${count?'sa-down':''}">${label}</span></summary>
    <div class="fold-content"><p class="sa-note">Отклонение от плана на момент отчёта. Учтено ${pct(summary.share*100)} ${summary.weights?'веса месяца':'месяца'}.</p>
    <dl class="sa-strip">${rows.map(x=>{
      if(x.state==='missing')return facts(x.label,'—','Нет данных для расчёта')
      let detail=x.state==='met'?'План месяца выполнен':'Осталось '+money(x.left)
      if (x.closed && x.left>0) detail='Не хватило '+money(x.left)
      else if (x.uplift!==null) detail+=' · нужен темп на '+pct(x.uplift)+' выше'
      return facts(x.label,signed(x.gap,'₽'),detail)
    }).join('')}</dl>
    ${rows.some(x=>x.uplift!==null)?'<p class="sa-note">Ускорение рассчитано относительно среднего темпа с начала месяца с учётом оставшейся доли плана.</p>':''}</div></details>`
}

export function qualityView(q) {
  if (!q) return ''
  if (q.mismatches?.length) {
    const names={...salesKeys,base:'Основной товар',serviceWork:'Услуги',insurance:'Страховки'}
    return `<p class="sa-note sa-alert">Чеки расходятся с итогами 1С. Проверьте полноту выгрузки.</p>
      ${q.mismatches.includes('turnover')?`<dl class="sa-strip">
        ${facts('Оборот по чекам',number(q.turnover)+' ₽','Строк чеков · '+q.lines)}
        ${facts('Итого в 1С',number(q.reported)+' ₽','Факт для расчёта плана')}
        ${facts('Расхождение',number(q.turnover-q.reported)+' ₽','Чеки минус итог 1С')}</dl>`:''}
      <p class="sa-note">Не сходятся показатели · ${q.mismatches.map(k=>names[k]).join(', ')}.
      Средний чек и доли для этой версии не рассчитаны.</p>`
  }
  if (q.state!=='ready') return `<p class="sa-note">${q.state==='missing'
    ?'Нет строк чеков. Вставьте развёрнутый отчёт 1С с чеками и итогом магазина.'
    :'Чеки не сходятся с итогами или не хватает данных. Проверьте полноту выгрузки.'}</p>`
  const row=(name,n)=>`<div class="sa-line"><dt>${name}</dt><dd>${n} из ${q.core}</dd>
    <dd><span aria-hidden="true" class="sa-track"><i style="width:${n/q.core*100}%"></i></span>${pct(n/q.core*100)}</dd></div>`
  return `<div class="sa-quality">
    <dl class="sa-strip">${facts('Средний чек',q.sales?number(q.average)+' ₽':'—','По всем покупкам')}
    ${facts('Чеки продаж',q.sales,'Все покупки')}${facts('С основным товаром',q.core,'База для расчёта долей')}</dl>
    ${q.core?`<dl class="sa-basket">${row('С аксессуарами',q.accessories)}${row('С сервисами',q.services)}
      ${row('В том числе со страховкой',q.insurance)}${row('С аксессуарами и сервисами',q.both)}
      ${row('Без дополнений',q.bare)}</dl>`:'<p class="sa-note">Нет чеков с основным товаром для расчёта долей.</p>'}
    <p class="sa-note">Каждый чек считается один раз. Доли могут пересекаться. Страховки входят в сервисы.
    ${q.merged?'Дополнительных строк в разделённых чеках · '+q.merged+'.':''}
    ${q.excluded?'Исключено чеков с возвратами или нулевой суммой · '+q.excluded+'.':''}</p>
  </div>`
}

export function storeAnalysis(data) {
  if (!data.totals) return ''
  const reading={date:data.reportDate,store:data.storeName,updatedAt:data.updatedAt,
    projectedRate:data.summary.projectedRate,totals:data.totals}
  return riskView(data.totals,data.summary)+`
    <details data-fold="changes"><summary>Что изменилось с прошлой загрузки</summary>
      <div class="fold-content">${changeView(reading,data.previous)}</div></details>
    <details data-fold="quality"><summary>Качество продаж</summary>
      <div class="fold-content">${qualityView(data.quality)}
      ${data.previousQuality && data.previous?`<h3 class="sa-previous">Сверенные чеки из предыдущей загрузки</h3>
        <p class="sa-note">${stamp(data.previous.updatedAt)} МСК · данные на момент той загрузки</p>
        ${qualityView(data.previousQuality)}`:data.quality?.state==='ready'?'':'<p class="sa-note">В <a href="#report" data-open-history>истории отчётов</a> выберите версию с пометкой «с чеками».</p>'}
      </div></details>`
}
