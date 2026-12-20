import { forecastSummary, metrics } from './forecast-summary.js'
import { formatDay, formatShort, pct as rate, signed, reportCutoff, paceLabel } from './forecast-format.js'

export const money = n => Number.isFinite(n) ? n.toLocaleString('ru-RU',{maximumFractionDigits:0}) + ' ₽' : '—'
export const pct = n => Number.isFinite(n) ? n.toLocaleString('ru-RU',{maximumFractionDigits:2}) + '%' : '—'
export const date = (d,month='short') => new Date(d).toLocaleDateString('ru-RU',{day:'numeric',month,timeZone:'UTC'})
export const stat = (title,value) => `<div><dt>${title}</dt><dd>${value}</dd></div>`

const monthName = new Intl.DateTimeFormat('ru-RU',{month:'long',timeZone:'UTC'})

function monthProgress(m,metric) {
  if (!m) return `<span class="sales-unavailable">Недостаточно данных · ${money(metric?.fact)} из ${money(metric?.plan)}</span>`
  const width = Math.min(100, Math.max(0, m.done))
  const source=m.includesReceipts?'Факт с чеками':'Факт 1С'
  const detail=source+' · '+reportCutoff(m)+' · '+paceLabel(m)
  return `<div class="sales-progress" title="${detail}">
    <div><span>${money(m.fact)} <span class="sales-muted">из ${money(m.plan)}</span></span><b>${pct(m.done)}</b></div>
    <div class="sales-track" role="progressbar" aria-label="${metrics[m.key]}, план месяца" aria-valuenow="${width}" aria-valuetext="${pct(m.done)}. ${detail}"><i style="width:${width}%"></i></div>
  </div>`
}

function forecastCell(m) {
  if (m?.rate==null) return '<span class="sales-unavailable">—</span>'
  return `<span class="sales-expected${m.gap<0?' sales-behind':''}">
    <b>${rate(m.rate)}</b>
    <small>${m.gap===0?'По плану':signed(m.gap)+money(Math.abs(m.gap))}</small>
  </span>`
}

function metricRow(data,values,key,label) {
  const m = forecastSummary(data,key)
  const daily = values?.[key]
  const target = daily < 0 ? '<span class="over">Выполнено</span>' : money(daily)
  const trigger = m ? `<button type="button" class="sales-trigger" data-forecast="${key}" aria-haspopup="dialog"
    aria-label="${label}, открыть расчёт">${label}</button>` : label
  return `<tr${m?' class="sales-link"':''}>
    <th scope="row">${trigger}${m?`<span class="sales-mobile">${pct(m.done)} плана</span>`:''}</th>
    <td class="sales-target">${target}</td>
    <td class="sales-month">${monthProgress(m,data.totals?.[key])}</td>
    <td class="sales-outlook">${forecastCell(m)}</td>
    <td class="sales-more" aria-hidden="true">${m?'<i></i>':''}</td>
  </tr>`
}

export function overview(data, values) {
  const {date:shift,reportDate,summary} = data
  const month = monthName.format(new Date(reportDate))
  const last = reportDate.slice(0,8)+String(summary.length).padStart(2,'0')
  const complete = last===reportDate && (summary.fraction??1)===1 && (!summary.workbook || summary.workbook.day===summary.length)
  return `<table class="sales-plan" aria-label="Цели магазина и выполнение плана">
    <thead><tr>
      <th scope="col">Показатель</th>
      <th scope="col"><span class="sales-wide">Цель на ${formatDay(shift??reportDate)}</span><span class="sales-mobile">Цель · ${formatShort(shift??reportDate)}</span></th>
      <th scope="col" class="sales-month">Выполнено за ${month}</th>
      <th scope="col">${complete?'Итог':`Прогноз<span class="sales-wide"> на ${formatShort(last)}</span>`}</th>
      <th class="sales-more" aria-hidden="true"></th>
    </tr></thead>
    <tbody>${Object.entries(metrics).map(([key,label])=>metricRow(data,values,key,label)).join('')}</tbody>
  </table>`
}
