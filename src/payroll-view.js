import { calculator } from './insights.js'
import { escapeHtml } from './view-utils.js'
import { renderEarnings } from './earnings-view.js'
import './earnings.css'

const currency = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' })
const wholeRubles = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 })
const percent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 2 })
const rateKeys = ['turnover', 'accessories', 'services']
const rateHeaders = ['Оборот', 'Аксессуары', 'Сервисы', 'Премия']
const hourColumns = [
  ['regular', 'За часы'],
  ['overtime', 'За переработки'],
  ['holiday', 'За праздники'],
]
const payColumns = [
  ['total', 'Без премии'],
  ['bonus', 'Премия по факту'],
  ['forecastBonus', 'Прогноз премии'],
  ['actual', 'Итого по факту'],
  ['forecast', 'Итого с прогнозом премии'],
]

const format = (number, formatter) => Number.isFinite(number) ? formatter.format(number) : '—'

function planTrack(value) {
  return Number.isFinite(value)
    ? `<span class="plan-track" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, value * 100))}%"></i></span>`
    : ''
}

function rateCell(value, amount, label) {
  let level = ''
  if (Number.isFinite(value)) {
    if (value >= 1) level = 'met'
    else if (value >= 0.9) level = 'near'
    else if (value >= 0.75) level = 'watch'
    else if (value >= 0.5) level = 'low'
    else level = 'behind'
  }
  return `<td class="payroll-rate" data-label="${label}" data-level="${level}">
    <span class="rate-percent">${format(value, percent)}</span>
    <span>${format(amount, wholeRubles)}</span>${planTrack(value)}</td>`
}

function table(id, label, columns, rows, cells, note = '') {
  return `<section class="panel payroll-panel" aria-labelledby="${id}">
    <header class="panel-head"><h3 id="${id}">${label}</h3></header>
    ${note}
    <div class="table-wrap" tabindex="0" role="region" aria-labelledby="${id}">
      <table class="data-table payroll-table">
        <thead><tr><th scope="col">Сотрудник</th>${columns.map(column => `<th scope="col">${column}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(row => `<tr><th scope="row">${escapeHtml(row.name)}</th>${cells(row)}</tr>`).join('')}</tbody>
      </table>
    </div>
  </section>`
}

function salaryTable(rows) {
  const detail = hourColumns.filter(([key])=>rows.some(row=>Number.isFinite(row.payment[key])))
  const columns = [...detail,...payColumns]
  const notes = []
  if (rows.some(row=>row.payment.derived)) {
    notes.push('Без премии — итог 1С за вычетом фактической премии. Для разбивки по часам и доплатам нужен полный отчёт 1С.')
    if (rows.some(row=>row.payment.derived && row.sources[0] !== '1С')) {
      notes.push('Для строк без премии в 1С использована расчётная премия 0 ₽.')
    }
  }
  notes.push('В прогнозе меняется только премия. Будущие часы сюда не входят.')
  return table('payroll-hours','Зарплата',columns.map(([,label])=>label),rows,row=>{
    const values = {...row.payment, bonus:row.actual.bonus, forecastBonus:row.forecast.bonus}
    return columns.map(([key,label])=>
      `<td class="pay-${key}" data-label="${label}">${format(values[key],currency)}</td>`).join('')
  },`<p class="pay-note">${notes.join(' ')}</p>`)
}

function forecastAmount(row, key) {
  const plan = row.metrics?.[key]?.plan
  const rate = row.forecast[key]
  return Number.isFinite(plan) && Number.isFinite(rate) ? plan * rate : null
}

function performanceTable(phase, title, rows) {
  return table(`payroll-${phase}`, title, rateHeaders, rows, row => {
    const rates = row[phase]
    return `${rateKeys.map((key, i) => rateCell(rates[key], phase === 'actual' ? row.metrics?.[key]?.fact : forecastAmount(row, key), rateHeaders[i])).join('')}<td data-label="Премия"><strong class="bonus-amount">${format(rates.bonus, currency)}</strong></td>`
  })
}

function employeeSummary(row) {
  const measures = [
    ...(Number.isFinite(row.grade) ? [['Целевая премия', row.grade]] : []),
    [row.payment.derived ? 'Без премии · расчёт' : 'Часы и доплаты', row.payment.total],
    ['Премия по факту', row.actual.bonus],
    ['Итого с прогнозом премии', row.payment.forecast],
    ...(Number.isFinite(row.monthPay) ? [['Оценка за месяц с учётом ещё '+row.future+' ч',row.monthPay]] : []),
  ]
  return `<strong class="salary-amount">${format(row.payment.actual, currency)}</strong>
    <dl class="salary-details">${measures.map(([label, value]) =>
      `<div><dt>${label}</dt><dd>${format(value, currency)}</dd></div>`).join('')}</dl>
    <p class="table-note">Факт премии · ${row.sources?.[0]??'—'} / прогноз · ${row.sources?.[1]??'—'} / итог · ${row.sources?.[2]??'—'}</p>
    ${row.kpiSources ? '<p class="table-note">Прогноз оборота, аксессуаров и сервисов · '+row.kpiSources.join(' / ')+'</p>' : ''}
    ${Number.isFinite(row.monthPay)?'<p class="table-note">Будущие часы по графику умножены на тариф 1С без будущих доплат.</p>':''}
    <div class="salary-plans">${rateKeys.map((key, index) => {
      const actual = row.actual[key]
      return `<article class="salary-plan"><header><h4>${rateHeaders[index]}</h4>
        <span class="plan-percent">План ${format(row.metrics?.[key]?.plan, currency)}</span></header>${planTrack(actual)}
        <p>Факт <strong>${format(row.metrics?.[key]?.fact, currency)}</strong></p><p>Прогноз <strong>${format(forecastAmount(row, key), currency)}</strong></p></article>`
    }).join('')}</div>`
}

export function renderPayroll(container, { api, dateLabel }) {
  container.innerHTML = `
    <header class="screen-head">
      <div class="screen-title">
        <h2 class="section-heading" id="payroll-title">Расчёт выплат</h2>
        <p class="lede" data-payroll-source></p>
      </div>
      <div class="head-controls"><button class="button button-quiet" type="button" data-payroll-refresh>Обновить</button></div>
    </header>
    <p class="status" data-payroll-status role="status"></p>
    <div class="payroll-results" data-payroll-results></div>`

  const source = container.querySelector('[data-payroll-source]')
  const status = container.querySelector('[data-payroll-status]')
  const output = container.querySelector('[data-payroll-results]')
  let requestId = 0
  let phase='actual'
  let selectedEmployeeKey = null
  const drafts = new Map()
  let gameOpen = false

  async function refresh() {
    const id = ++requestId
    status.textContent = 'Загружаем расчёт…'
    try {
      const result = await api('/payroll', { signal: AbortSignal.timeout(15000) })
      if (id !== requestId) return
      source.textContent = [result.reportDate && `Отчёт от ${dateLabel(result.reportDate)}`, result.settings.region, `Штатка ${result.settings.staffCount}`].filter(Boolean).join(' · ')
      const rows = result.rows
      if (!rows.length) {
        status.textContent = ''
        output.innerHTML = `<section class="panel"><div class="empty-state"><div>
          <h3>Расчёт появится после загрузки отчёта</h3>
          <p>Вставьте полный отчёт с выполнением, прогнозом и выплатами за часы во вкладке <a href="#report">«План / факт»</a>.</p>
        </div></div></section>`
        return
      }

      const notices = []
      if (result.settings.region === 'Архангельск') {
        notices.push('Приоритет у сумм 1С. Без них для управляющего используются грейд Архангельска, аксессуары и сервисы, для продавцов — предварительный расчёт V2.')
      }
      if (result.dayOne) notices.push('Прогноз управляющего появится со второго дня месяца при наличии данных.')
      if (result.needsReport) notices.push('Для пустых значений проверьте строку «Итого» и колонки выполнения, прогноза и выплат за часы в полном отчёте.')
      if (result.needsSchedule) notices.push('Для прогноза по сменам нужен график с отработанной сменой до даты отчёта.')
      status.textContent = notices.join(' ')
      const selectedIndex = Math.max(0, rows.findIndex(row => row.key === selectedEmployeeKey))
      selectedEmployeeKey = rows[selectedIndex].key ?? null
      output.innerHTML = `
        <section class="salary-overview" aria-labelledby="salary-summary-title">
          <header><h3 id="salary-summary-title">Личный расчёт</h3>
            <label>Сотрудник <select data-payroll-person>${rows.map((row, index) =>
              `<option value="${index}" ${index === selectedIndex ? 'selected' : ''}>${escapeHtml(row.name)}</option>`).join('')}</select></label>
          </header>
          <details class="eg-box" ${gameOpen?'open':''}>
            <summary><span>Большая игра</span><span>Конструктор зарплаты</span></summary>
            <div class="eg-body"></div>
          </details>
          <div class="eg-actual">Выплата с премией по факту</div>
          <div data-salary-summary>${employeeSummary(rows[selectedIndex])}</div>
        </section>
        <div class="phase-switch"><button data-phase="actual">Факт</button><button data-phase="forecast">Прогноз</button><button data-phase="hours">Зарплата</button></div>
        <div class="payroll-performance">
          ${performanceTable('actual', 'Факт', rows)}
          ${performanceTable('forecast', 'Прогноз', rows)}
        </div>
        ${salaryTable(rows)}`
      calculator(output,result)
      const game = output.querySelector('.eg-box')
      game.ontoggle = () => { if(game.isConnected)gameOpen=game.open }
      function showScenario(row){
        const key = JSON.stringify([result.reportDate?.slice(0,7),result.settings.region,row.key])
        if(!drafts.has(key)) drafts.set(key,{})
        renderEarnings(game.querySelector('.eg-body'),row,result.settings,drafts.get(key))
      }
      showScenario(rows[selectedIndex])
      function changePhase(key){
        phase=key
        output.querySelector('.payroll-performance').hidden=key==='hours'
        for(const button of output.querySelectorAll('[data-phase]')){
          const active=key===button.dataset.phase
          button.setAttribute('aria-pressed',String(active))
          output.querySelector('#payroll-'+button.dataset.phase).closest('section').hidden=!active
          button.onclick=()=>changePhase(button.dataset.phase)
        }
      }
      changePhase(phase)
      output.querySelector('[data-payroll-person]').addEventListener('change', event => {
        const row = rows[Number(event.currentTarget.value)]
        selectedEmployeeKey = row.key ?? null
        showScenario(row)
        output.querySelector('[data-salary-summary]').innerHTML = employeeSummary(row)
      })
    } catch (error) {
      if (id === requestId) status.textContent = error.message
    }
  }

  container.querySelector('[data-payroll-refresh]').addEventListener('click', () => void refresh())
  refresh.chooseSeller=key=>{
    selectedEmployeeKey='seller:'+key
    gameOpen=true
  }
  return refresh
}
