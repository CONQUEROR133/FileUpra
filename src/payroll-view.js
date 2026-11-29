import { escapeHtml } from './view-utils.js'

const currency = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' })
const actualPercent = new Intl.NumberFormat('ru-RU', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 })
const forecastPercent = new Intl.NumberFormat('ru-RU', { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const rateKeys = ['turnover', 'accessories', 'services']
const rateHeaders = ['Оборот', 'Аксы', 'Сервисы', 'Премия']
const payColumns = [
  ['regular', 'За часы'],
  ['overtime', 'За переработки'],
  ['holiday', 'За праздники'],
  ['total', 'Итого'],
  ['actual', 'Итого с премией факт'],
  ['forecast', 'Итого с премией прогноз'],
]

const format = (number, formatter) => Number.isFinite(number) ? formatter.format(number) : '—'

function rateCell(value, formatter) {
  let level = ''
  if (Number.isFinite(value)) {
    if (value >= 1) level = 'met'
    else if (value >= 0.9) level = 'near'
    else if (value >= 0.75) level = 'watch'
    else if (value >= 0.5) level = 'low'
    else level = 'behind'
  }
  return `<td class="payroll-rate" data-level="${level}">${format(value, formatter)}</td>`
}

function table(id, label, columns, rows, cells) {
  return `<section class="panel" aria-labelledby="${id}">
    <header class="panel-head"><h3 id="${id}">${label}</h3></header>
    <div class="table-wrap" tabindex="0" role="region" aria-labelledby="${id}">
      <table class="data-table payroll-table">
        <thead><tr><th scope="col">Сотрудник</th>${columns.map(column => `<th scope="col">${column}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(row => `<tr><th scope="row">${escapeHtml(row.name)}</th>${cells(row)}</tr>`).join('')}</tbody>
      </table>
    </div>
  </section>`
}

function performanceTable(phase, title, rows, formatter) {
  return table(`payroll-${phase}`, title, rateHeaders, rows, row => {
    const rates = row[phase]
    return `${rateKeys.map(key => rateCell(rates[key], formatter)).join('')}<td>${format(rates.bonus, currency)}</td>`
  })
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
      if (result.needsReport) notices.push('Для пустых значений проверьте строку «Итого» и колонки выполнения, прогноза и выплат за часы в полном отчёте.')
      if (result.needsSchedule) notices.push('Прогноз пятого продавца появится после первой прошедшей смены по графику.')
      status.textContent = notices.join(' ')
      output.innerHTML = `
        <div class="payroll-performance">
          ${performanceTable('actual', 'Факт', rows, actualPercent)}
          ${performanceTable('forecast', 'Прогноз', rows, forecastPercent)}
        </div>
        ${table('payroll-hours', 'Часы', payColumns.map(([, label]) => label), rows, row =>
          payColumns.map(([key]) => `<td>${format(row.payment[key], currency)}</td>`).join(''))}`
    } catch (error) {
      if (id === requestId) status.textContent = error.message
    }
  }

  container.querySelector('[data-payroll-refresh]').addEventListener('click', () => void refresh())
  return refresh
}
