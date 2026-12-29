import { calculator } from './insights.js'
import { reportedBonusGap } from './payroll-math.js'
import { delta } from './salary-format.js'
import { escapeHtml, refreshIcon } from './view-utils.js'
import './payroll.css'

const currency = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', trailingZeroDisplay: 'stripIfInteger' })
const wholeRubles = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 })
const percent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 2 })
const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
const reportDay = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' })
const rateKeys = ['turnover', 'accessories', 'services']
const rateHeaders = ['Оборот', 'Аксессуары', 'Сервисы']
const hourColumns = [
  ['regular', 'За часы'],
  ['overtime', 'Переработки'],
  ['holiday', 'За праздники'],
]
const payColumns = [
  ['total', 'Без премии'],
  ['bonus', 'Премия'],
  ['actual', 'Выплата'],
  ['forecastBonus', 'Прогноз премии'],
  ['forecast', 'С прогнозом премии'],
]
const format = (number, formatter) => Number.isFinite(number) ? formatter.format(number).replace(/\s+%$/, '%') : '—'
const rub = n => format(n, currency)
const nameOf = row => row.key === 'manager' ? 'Управляющий' : row.name
const reportLink = '<a href="#report">Загрузите полный отчёт 1С</a>'
const entry = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`

function forecastAmount(row, key) {
  if (row.scenario?.closed) return row.metrics?.[key]?.fact
  if (row.adjustedSales) return row.adjustedSales[key]
  const plan = row.metrics?.[key]?.plan
  const rate = row.forecast[key]
  return Number.isFinite(plan) && Number.isFinite(rate) ? plan * rate : null
}

// The API chooses the rate for the payroll policy. Charts can also show
// sales divided by plan in older reports with no KPI columns.
function progress(row, key) {
  const { plan, fact } = row.metrics?.[key] ?? {}
  return row.actual[key] ?? (plan > 0 && Number.isFinite(fact) ? fact / plan : null)
}

function plans(row) {
  const title = row.key === 'manager' ? 'План магазина' : 'Личный план'
  const hasSales = rateKeys.some(key => Number.isFinite(row.metrics?.[key]?.fact) || Number.isFinite(row.metrics?.[key]?.plan))
  if (!hasSales && !rateKeys.some(key => Number.isFinite(row.actual[key]))) {
    return '<section class="pay-plans"><h2>'+title+'</h2><p>В отчёте нет планов и продаж.</p></section>'
  }
  return `<section class="pay-plans">
    <h2>${title}</h2>
    ${rateKeys.map((key, index) => {
      const rate = progress(row, key)
      const { plan, fact } = row.metrics?.[key] ?? {}
      const forecast = forecastAmount(row, key)
      const track = Number.isFinite(rate)
        ? `<div class="pay-track" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, rate*100))}%"></i></div>` : ''
      return `<div class="pay-metric">
        <div><h3>${rateHeaders[index]}</h3><strong>${format(rate, percent)}</strong></div>
        ${track}
        <div class="pay-caption">
          <span>${Number.isFinite(fact) && Number.isFinite(plan)
            ? `${decimal.format(fact)} из ${rub(plan)}`
            : Number.isFinite(plan) ? 'План '+rub(plan) : Number.isFinite(fact) ? 'Факт '+rub(fact) : 'Нет сумм в отчёте'}</span>
          ${Number.isFinite(forecast) ? `<span>Прогноз <b>${rub(forecast)}</b></span>` : ''}
        </div>
      </div>`
    }).join('')}
  </section>`
}

function forecastSummary(row, result) {
  const { payment, monthPay, future, forecast } = row
  if (row.scenario?.closed) return '<p>Расчёт по продажам из отчёта за последний день месяца.</p>'
  if (!Number.isFinite(payment.forecast)) {
    if (!Number.isFinite(forecast.bonus) && result.dayOne && row.key === 'manager') return '<p>Прогноз для управляющего появится со второго дня месяца.</p>'
    if (!Number.isFinite(forecast.bonus) && result.needsSchedule && row.key !== 'manager' && rateKeys.every(k => row.forecast[k] == null)) {
      return '<p>Для прогноза нужна хотя бы одна отработанная смена. <a href="#schedule">Проверьте график</a>.</p>'
    }
    return Number.isFinite(payment.actual)
      ? `<p>${reportLink} с оплатой за часы и прогнозом премии.</p>` : ''
  }
  const month = Number.isFinite(monthPay)
  const title = row.sources?.[1]==='1С' ? 'С прогнозом премии из 1С' : month ? 'Прогноз за месяц' : 'С прогнозом премии'
  const note = month && future > 0
    ? `Премия ${rub(forecast.bonus)} и ещё ${decimal.format(future)}\u00a0ч по графику сверх отчёта.`
    : `Премия ${rub(forecast.bonus)}. ${month ? 'Все часы по графику учтены.' : 'Будущие часы не учтены.'}`
  return `<div class="pay-estimate">
    <div><h3>${title}</h3><strong>${rub(month ? monthPay : payment.forecast)}</strong></div>
    <p>${note}</p>
  </div>`
}

function explanation(row, result) {
  const { payment, sources, scenario, kpiSources } = row
  const manager = row.key === 'manager'
  const grade = scenario?.grade ?? row.grade
  const extra = scenario?.additions
  const breakdown = hourColumns.filter(([key]) => Number.isFinite(payment[key]))
  const origin = index => sources?.[index] === '1С' ? '1С' : 'расчёт'
  const rows = [
    ...breakdown.map(([key,label]) => entry(label, rub(payment[key]))),
    Number.isFinite(grade) && entry('Целевая премия', rub(grade)),
    Number.isFinite(row.computed?.turnoverAward) && entry('За оборот', rub(row.computed.turnoverAward)),
    Number.isFinite(row.computed?.multiplier) && entry('Множитель категорий', decimal.format(row.computed.multiplier)),
    extra && entry('Отгрузки', rub(extra.shipping)),
    extra && entry('Другие премии всего', rub(extra.other)),
    ...[['inShop',extra?.inShop],['Trade in',extra?.tradeIn],[extra?.label || 'Дополнительная премия',extra?.special]]
      .filter(([,amount])=>Number.isFinite(amount)).map(([label,amount])=>entry('в том числе '+escapeHtml(label), rub(amount))),
    Number.isFinite(row.computed?.bonus) && sources?.[0]==='1С' && entry('Премия · по формуле', rub(row.computed.bonus)),
    Number.isFinite(row.actual.bonus) && entry('Премия · '+origin(0), rub(row.actual.bonus)),
    Number.isFinite(row.forecastKpi) && entry('Прогноз KPI · 1С', rub(row.forecastKpi)),
    !scenario?.closed && Number.isFinite(row.forecast.bonus) && entry('Прогноз премии · '+origin(1), rub(row.forecast.bonus)),
    !scenario?.closed && Number.isFinite(payment.forecast) && entry('С прогнозом премии, без будущих смен', rub(payment.forecast)),
    row.future > 0 && Number.isFinite(row.monthPay) && entry('Сверх отчёта · '+decimal.format(row.future)+'\u00a0ч', rub(row.monthPay-payment.forecast)),
  ].filter(Boolean)
  const notes = [
    payment.derived && 'Оплата без премии — это итог 1С за вычетом премии.' +
      (sources?.[0] !== '1С' ? ' В отчёте премия не указана, по расчёту она равна 0\u00a0₽.' : ''),
    result.settings.region === 'Архангельск' && (manager
      ? 'Если в 1С нет премии, используем грейд Архангельска и выполнение планов по обороту, аксессуарам и сервисам.'
      : 'Если в 1С нет премии, рассчитываем её предварительно по шкале продавцов V2.'),
    Number.isFinite(row.monthPay) && row.future > 0 && (Number.isFinite(scenario?.hoursLeft)
      ? 'Из всех часов по графику вычитаем отработанные часы из 1С. Остаток оплачиваем по тарифу без будущих доплат.'
      : 'В отчёте нет числа отработанных часов. Считаем смены после даты отчёта по тарифу 1С без будущих доплат.'),
    kpiSources && 'Прогноз по категориям — '+rateKeys.map((_,i) => rateHeaders[i].toLowerCase()+' ('+escapeHtml(kpiSources[i])+')').join(', ')+'.',
    scenario?.regional ? 'Грейд продавца при отсутствии базы в 1С зависит от количества продавцов с планом и доли плановых часов с учётом коэффициента.' :
      result.settings.staffCount && 'Штат магазина — '+escapeHtml(String(result.settings.staffCount))+' чел.',
  ]
  return `<details class="pay-info">
    <summary>${Number.isFinite(payment.actual) ? 'Как рассчитана выплата' : 'Какие данные нужны для расчёта'}</summary>
    <div>${rows.length ? `<dl>${rows.join('')}</dl>` : ''}
    <div><p>${Number.isFinite(payment.actual)
      ? 'Итоговую сумму и премию берём из 1С, если они есть в отчёте.'
      : 'Проверьте строку «Итого», колонки выполнения плана, прогноза премии и оплаты за часы.'}</p>
    ${notes.filter(Boolean).map(note => `<p>${note}</p>`).join('')}</div></div>
  </details>`
}

function employeeSummary(row, result) {
  const { payment, actual } = row
  const booked = Number.isFinite(payment.actual)
  const gap = reportedBonusGap(row)
  const source = row.sources?.[2] === '1С' ? 'Выплата по отчёту' : 'Расчётная выплата'
  const parts = [
    Number.isFinite(payment.total) && entry(payment.derived ? 'Без премии' : 'Часы и доплаты', rub(payment.total)),
    Number.isFinite(actual.bonus) && entry('Премия', rub(actual.bonus)),
    !Number.isFinite(payment.forecast) && Number.isFinite(row.forecast.bonus) && entry('Прогноз премии', rub(row.forecast.bonus)),
  ].filter(Boolean)
  return `<div class="pay-grid">
    <section class="pay-earned">
      <div>${booked
        ? `<h2>${source}</h2><strong class="pay-amount">${rub(payment.actual)}</strong>`
        : `<h2>Выплата пока неизвестна</h2><p>${reportLink} с оплатой за часы и премией.</p>`}</div>
      ${parts.length ? `<dl>${parts.join('')}</dl>` : ''}
      ${gap ? `<p data-payroll-bonus-gap>Премия по формуле ${rub(row.computed.bonus)}. Разница 1С с расчётом ${delta(gap)}.</p>` : ''}
      ${forecastSummary(row, result)}
    </section>
    ${plans(row)}
  </div>${explanation(row, result)}`
}

function table(id, label, columns, rows, cells, note = '') {
  return `<section class="payroll-panel ${id === 'payroll-hours' ? 'pay-wages' : 'pay-sales'}" aria-labelledby="${id}">
    <h3 id="${id}" class="visually-hidden">${label}</h3>
    <table class="payroll-table" aria-labelledby="${id}">
      <thead><tr><th scope="col">Сотрудник</th>${columns.map(column => `<th scope="col">${column}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((row, index) => `<tr><th scope="row">
        <button type="button" data-employee="${index}" title="Открыть личный расчёт">${escapeHtml(nameOf(row))}</button>
      </th>${cells(row, index)}</tr>`).join('')}</tbody>
    </table>${note}
  </section>`
}

function emptyTable(phase, title, message) {
  return `<section class="payroll-panel" aria-labelledby="payroll-${phase}">
    <h3 id="payroll-${phase}" class="visually-hidden">${title}</h3>
    <p class="pay-note">${message}</p>
  </section>`
}

function salaryTable(rows) {
  const values = rows.map(row => ({ ...row.payment, bonus: row.actual.bonus, forecastBonus: row.forecast.bonus }))
  const columns = [...hourColumns, ...payColumns].filter(([key]) =>
    values.some(amounts => Number.isFinite(amounts[key])))
  if (!columns.length) return emptyTable('hours', 'Зарплата', `В отчёте нет начислений. ${reportLink} с оплатой за часы и премиями.`)
  const notes = []
  if (!rows.some(row => Number.isFinite(row.payment.actual))) {
    notes.push('Для расчёта выплат нужен полный <a href="#report">отчёт 1С</a> с оплатой за часы и премиями.')
  }
  if (rows.some(row => Number.isFinite(row.payment.forecast))) {
    notes.push('В прогнозе меняется только премия. Будущие часы сюда не входят.')
  }
  if (rows.some(row => row.payment.derived)) {
    notes.push('Если разбивки по часам нет, из итога 1С вычитаем премию.')
    if (rows.some(row => row.payment.derived && row.sources?.[0] !== '1С')) {
      notes.push('В строках без премии в 1С расчёт подтвердил премию 0\u00a0₽.')
    }
  }
  return table('payroll-hours', 'Зарплата', columns.map(([,label]) => label), rows, (_, index) => {
    const amounts = values[index]
    return columns.map(([key,label]) =>
      `<td class="pay-${key}" data-label="${label}">${rub(amounts[key])}</td>`).join('')
  }, notes.length ? `<p class="pay-note">${notes.join(' ')}</p>` : '')
}

function performanceTable(phase, title, rows) {
  const hasBonus = rows.some(row => Number.isFinite(row[phase].bonus))
  if (phase === 'forecast' && !hasBonus && !rows.some(row => rateKeys.some(key => Number.isFinite(row.forecast[key])))) {
    return emptyTable(phase, title, 'Пока нет прогноза продаж. Проверьте данные в <a href="#report">отчёте</a> и <a href="#schedule">графике смен</a>.')
  }
  const headers = hasBonus ? [...rateHeaders, 'Премия'] : rateHeaders
  return table(`payroll-${phase}`, title, headers, rows, row => {
    const cells = rateKeys.map((key, index) => {
      const actual = phase === 'actual'
      const amount = actual ? row.metrics?.[key]?.fact : forecastAmount(row, key)
      const rate = actual ? progress(row, key) : row.adjustedSales ? amount / row.metrics[key].plan : row.forecast[key]
      return `<td class="pay-rate" data-label="${rateHeaders[index]}">
        <span>${format(amount, wholeRubles)}</span>${Number.isFinite(rate) ? `<small>${format(rate, percent)}</small>` : ''}</td>`
    })
    if (hasBonus) cells.push(`<td class="pay-bonus" data-label="Премия">${rub(row[phase].bonus)}</td>`)
    return cells.join('')
  })
}

export function renderPayroll(container, { api, dateLabel }) {
  container.innerHTML = `
    <header class="pay-head">
      <div>
        <h1 class="section-heading" id="payroll-title">Расчёт зарплаты</h1>
        <p class="context" data-payroll-source></p>
      </div>
      <label data-payroll-picker hidden>Сотрудник</label>
      <button class="icon-button" type="button" data-payroll-refresh aria-label="Обновить расчёт" title="Обновить расчёт">
        ${refreshIcon}
      </button>
    </header>
    <p class="status" data-payroll-status role="status"></p>
    <div data-payroll-notices aria-live="polite"></div>
    <div data-payroll-results></div>`

  const source = container.querySelector('[data-payroll-source]')
  const picker = container.querySelector('[data-payroll-picker]')
  const reload = container.querySelector('[data-payroll-refresh]')
  const status = container.querySelector('[data-payroll-status]')
  const notices = container.querySelector('[data-payroll-notices]')
  const output = container.querySelector('[data-payroll-results]')
  let requestId = 0
  let phase = 'actual'
  let selectedEmployeeKey = null
  let fromGame = false
  let planner
  let mountPlanner
  const drafts = new Map()
  let draftScope

  function render(result) {
    planner?.unmount()
    planner = null
    const { rows, settings, reportDate } = result
    const stale = Date.parse(result.date)-Date.parse(reportDate)>86400000
    source.textContent = [settings.region, reportDate && (stale?'Продажи по ':'Отчёт за ')+dateLabel(reportDate, reportDay)].filter(Boolean).join(' · ')
    const messages = []
    if (result.managerCount === 0) {
      messages.push('В отчёте нет строки управляющего. Для его расчёта используются данные магазина.')
    } else if (result.managerCount > 1) {
      messages.push('В отчёте несколько управляющих. Для расчёта взята первая строка управляющего. Проверьте состав отчёта 1С.')
    }
    if (rows.some(row => row.scenario?.closed)) {
      messages.push(result.reportLoadedBeforeClose
        ? 'Отчёт загружен до 21:00 МСК последнего дня месяца. Проверьте финальную выгрузку 1С.'
        : 'Месяц завершён по календарю. Проверьте, что загружена финальная выгрузка 1С.')
    }
    notices.innerHTML = messages.length ? `<ul class="surface pay-notices">${messages.map(message => `<li>${message}</li>`).join('')}</ul>` : ''
    picker.hidden = !rows.length
    picker.querySelector('select')?.remove()
    if (!rows.length) {
      fromGame = false
      output.innerHTML = `<section class="surface pay-empty">
        <h2>Расчёта пока нет</h2>
        <p>Загрузите отчёт 1С с продажами, премиями и оплатой за часы.</p>
        <a class="button" href="#report">Перейти в «План и факт»</a>
      </section>`
      return
    }

    const scope = JSON.stringify([result.storeName ?? settings.region, reportDate, result.updatedAt,
      result.scheduleRevision, result.date, rows.at(-1)?.scenario?.calendar?.[0]?.date])
    if (draftScope !== scope) {
      drafts.clear()
      draftScope = scope
    }
    const selected = rows.findIndex(row => row.key === selectedEmployeeKey)
    if (selected < 0 && fromGame) {
      fromGame = false
      status.textContent = 'В новом отчёте нет выбранного сотрудника. Выберите другого в списке.'
    }
    const open = fromGame || (output.querySelector('.eg-box')?.open ?? true)
    const infoOpen = output.querySelector('.pay-info')?.open
    const select = document.createElement('select')
    select.dataset.payrollPerson = ''
    rows.forEach((row,index) => select.add(new Option(nameOf(row), String(index))))
    picker.append(select)
    output.innerHTML = `
      <section class="surface pay-tools" aria-label="Сценарии">
        <details class="eg-box" ${open ? 'open' : ''}>
          <summary><h2>Конструктор зарплаты</h2><span data-scenario-person></span><span data-scenario-time></span></summary>
          <div class="eg-body"></div>
        </details>
      </section>
      <div class="surface" data-salary-summary></div>
      <section class="surface pay-team" aria-labelledby="team-pay-title">
        <div class="row-title"><h2 id="team-pay-title">По сотрудникам</h2>
          <div class="phase-switch" role="group" aria-label="Показатели сотрудников">
            <button type="button" data-phase="actual">Факт</button>
            <button type="button" data-phase="forecast">Прогноз</button>
            <button type="button" data-phase="hours">Зарплата</button>
          </div>
        </div>
        ${performanceTable('actual', 'Факт', rows)}
        ${performanceTable('forecast', 'Прогноз', rows)}
        ${salaryTable(rows)}
      </section>`
    const game = output.querySelector('.eg-box')
    const summary = output.querySelector('[data-salary-summary]')
    const body = game.querySelector('.eg-body')
    function draftFor(key) {
      if (!drafts.has(key)) drafts.set(key, {})
      return drafts.get(key)
    }
    // Load React only for an open planner. A late chunk must never render
    // another employee's draft after a refresh or a quick selector change.
    async function showPlanner() {
      if (!mountPlanner && !game.open) return
      if (!mountPlanner) {
        body.textContent = 'Готовим сценарии…'
        try {
          mountPlanner = (await import('./salary-planner.jsx')).mountPlanner
          if (!body.isConnected) return
        } catch {
          body.innerHTML = '<p>Не удалось загрузить конструктор. Проверьте соединение и <button type="button" class="button">обновите страницу</button>.</p>'
          body.querySelector('button').onclick = () => location.reload()
          return
        }
      }
      planner ??= mountPlanner(body)
      const row = rows[select.selectedIndex]
      planner.render(row, result, draftFor(row.key))
    }
    game.ontoggle = () => { if (game.open) void showPlanner() }
    function choose(index) {
      const row = rows[index]
      select.selectedIndex = index
      select.title = nameOf(row)
      selectedEmployeeKey = row.key
      summary.innerHTML = employeeSummary(row, result)
      game.querySelector('[data-scenario-person]').textContent = nameOf(row)
      const last = new Date(Date.UTC(+reportDate.slice(0,4),+reportDate.slice(5,7),0))
      game.querySelector('[data-scenario-time]').textContent = (row.scenario?.closed ? 'Факт на ' : 'Прогноз на ')+reportDay.format(last)
      void showPlanner()
      for (const button of output.querySelectorAll('[data-employee]')) {
        button.setAttribute('aria-current', String(Number(button.dataset.employee) === index))
      }
    }
    function changePhase(key) {
      phase = key
      for (const button of output.querySelectorAll('[data-phase]')) {
        const active = key === button.dataset.phase
        button.setAttribute('aria-pressed', String(active))
        output.querySelector('#payroll-'+button.dataset.phase).closest('section').hidden = !active
      }
    }
    calculator(output.querySelector('.pay-tools'), result, draftFor('manager-sliders'))
    choose(Math.max(0, selected))
    if (infoOpen) summary.querySelector('.pay-info').open = true
    changePhase(phase)
    select.onchange = () => choose(select.selectedIndex)
    output.querySelector('.pay-team').onclick = event => {
      const button = event.target.closest('button')
      if (!button) return
      if (button.dataset.phase) changePhase(button.dataset.phase)
      if (button.hasAttribute('data-employee')) {
        choose(Number(button.dataset.employee))
        select.focus({ preventScroll: true })
        container.scrollIntoView({ block: 'start' })
      }
    }
    if (fromGame) {
      fromGame = false
      game.querySelector('summary').focus({ preventScroll: true })
      game.scrollIntoView({ block: 'start' })
    }
  }

  async function refresh() {
    const id = ++requestId
    reload.disabled = true
    output.setAttribute('aria-busy', 'true')
    status.removeAttribute('data-state')
    status.textContent = output.children.length ? '' : 'Загружаем расчёт…'
    try {
      const result = await api('/payroll', { signal: AbortSignal.timeout(15000) })
      if (id !== requestId) return
      status.textContent = ''
      render(result)
    } catch (error) {
      if (id !== requestId) return
      status.dataset.state = 'error'
      status.textContent = (output.children.length ? 'Показаны прежние данные. ' : '') + error.message
    } finally {
      if (id === requestId) {
        reload.disabled = false
        output.removeAttribute('aria-busy')
      }
    }
  }

  reload.addEventListener('click', () => void refresh())
  refresh.chooseSeller = key => {
    selectedEmployeeKey = 'seller:'+key
    fromGame = true
  }
  return refresh
}
