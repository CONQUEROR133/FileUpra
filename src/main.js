import { insights, message, person } from './insights.js'
import { security, historyPanel } from './tools.js'
import './styles.css'
import { parseReport, targets, today } from './model.js'
import { renderPayroll } from './payroll-view.js'
import { renderSchedule } from './schedule.js'
import { escapeHtml } from './view-utils.js'

const remoteApi = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '')
const apiBase = `${remoteApi}/api`
const login = document.querySelector('#login')
const tokenKey = `fileupra-session:${apiBase}`
let token = localStorage.getItem(tokenKey)
const logout = document.querySelector('[data-logout]')
document.querySelector('[data-client-release]').textContent = __FILEUPRA_CLIENT_RELEASE__
const apiRelease = document.querySelector('[data-api-release]')

function clearSession() {
  if (localStorage.getItem(tokenKey) === token) localStorage.removeItem(tokenKey)
  token = null
  location.reload()
}

window.addEventListener('storage', event => {
  if ((event.key === tokenKey || event.key === null) && localStorage.getItem(tokenKey) !== token) location.reload()
})
const currency = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', minimumFractionDigits: 0, maximumFractionDigits: 0 })
const detailCurrency = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' })
const fullDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', weekday: 'short', timeZone: 'UTC' })
const shortDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const employeeTargets = targets.filter(({ key }) => key !== 'turnover120')
const reportCategories = [
  employeeTargets[0], { key: 'base', label: 'Основа' }, ...employeeTargets.slice(1),
  { key: 'serviceWork', label: 'Услуги' }, { key: 'insurance', label: 'Страховки' },
]

function receiptDetails(employees, categories) {
  return employees.filter(person => person.receipts?.length).map(person => `
    <details class="receipt-details">
      <summary>${escapeHtml(person.name)} · строк чеков: ${person.receipts.length}</summary>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th scope="col">Чек ККМ</th>${categories.map(({ label }) => `<th scope="col">${label}</th>`).join('')}</tr></thead>
        <tbody>${person.receipts.map(({ label, facts }) => `<tr><th scope="row">${escapeHtml(label)}</th>
          ${categories.map(({ key }) => `<td>${Number.isFinite(facts[key]) ? detailCurrency.format(facts[key]) : '—'}</td>`).join('')}</tr>`).join('')}</tbody>
      </table></div>
    </details>`).join('')
}

function dateLabel(date, format = shortDate) {
  return format.format(new Date(`${date}T00:00:00Z`))
}

async function api(path, { method = 'GET', data, signal } = {}) {
  const unavailable = 'Сервер УПРА недоступен. Проверьте подключение к интернету и повторите попытку.'
  let response
  const sentToken = token
  const headers = {}
  if (data) headers['Content-Type'] = 'application/json'
  if (sentToken && path !== '/login') headers.Authorization = `Bearer ${sentToken}`
  try {
    response = await fetch(`${apiBase}${path}`, {
      method,
      headers,
      body: data ? JSON.stringify(data) : undefined,
      cache: 'no-store',
      signal,
    })
  } catch {
    throw new Error(unavailable)
  }

  if (!response.headers.get('Content-Type')?.includes('application/json')) {
    throw new Error(unavailable)
  }
  const result = await response.json()
  if (response.ok && sentToken && path !== '/login') {
    apiRelease.textContent = response.headers.get('X-FileUpra-Release') || 'версия неизвестна'
  }
  if (!response.ok) {
    if (response.status === 401 && path !== '/login' && sentToken === token) {
      clearSession()
    }
    const error = new Error(result.error || 'Не удалось получить данные.')
    error.status = response.status
    throw error
  }
  return result
}

function panelMessage(container, message, kind = '') {
  container.innerHTML = `<p class="status ${kind ? `status-${kind}` : ''}" role="status">${escapeHtml(message)}</p>`
}

function emptyState(title, message) {
  return `<div class="empty-state"><span class="empty-mark" aria-hidden="true">—</span><div><h3>${escapeHtml(title)}</h3><p>${escapeHtml(message)}</p></div></div>`
}

function metricCards(values, fields = targets) {
  return fields.map(({ key, label, level }) => `
    <article class="metric">
      <div class="metric-label">${label}<span class="metric-level">${level}</span></div>
      <div class="metric-value">${Number.isFinite(values?.[key]) ? currency.format(values[key]) : '—'}</div>
    </article>`).join('')
}

function targetAmount(value) {
  if (!Number.isFinite(value)) return '<span class="amount-missing">—</span>'
  if (value < 0) return `<span class="amount exceeded">${currency.format(value)}</span>`
  return `<span class="amount">${currency.format(value)}</span>`
}

const goalPercent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 4 })

function teamRows(people, daily) {
  return people.map(employee => {
    const { name, remaining, status, values } = employee
    const assignment = daily?.team.find(e=>e.name===name)
    if (assignment) return `<tr>
      <th scope="row"><button class="person-link" data-person="${escapeHtml(name)}">${escapeHtml(name)}</button></th>
      <td data-label="Часы">${assignment.hours ?? '—'}</td>
      <td data-label="План на час">${assignment.hours && Number.isFinite(daily.hourly) ? detailCurrency.format(daily.hourly) : '—'}</td>
      <td data-label="Оборот"><strong>${Number.isFinite(assignment.target) ? detailCurrency.format(assignment.target) : assignment.hours===0 ? 'Выходной' : '—'}</strong></td></tr>`
    const note = status === 'no-shifts' ? 'Нет смен' : remaining ?? '—'
    return `<tr>
      <th scope="row"><button class="person-link" data-person="${escapeHtml(name)}">${escapeHtml(name)}</button>${employee.share != null
        ? `<span class="person-meta">${employee.shiftToday ? goalPercent.format(employee.share) + ' остатка' : 'Сегодня выходной'}</span>` : ''}</th>
      <td data-label="Осталось смен"><span class="shift-count">${note}</span></td>
      ${employeeTargets.map(({ key, label, level }) => `<td data-label="${label} ${level}">${targetAmount(values?.[key])}</td>`).join('')}
    </tr>`
  }).join('')
}

function balanceTable(balances) {
  const { employees, store } = balances
  const shortNames = employees.map(({ name }) => name.split(' ')[1] || name)
  function row(name, values) {
    return `<tr><th scope="row">${escapeHtml(name)}</th>${targets.map(({ key }) => {
      const value = values?.[key]
      return `<td>${targetAmount(value)}</td>`
    }).join('')}</tr>`
  }
  return `<header class="panel-head"><h2>Осталось закрыть за месяц · 1С</h2></header>
    <div class="table-wrap" tabindex="0" role="region" aria-label="Осталось закрыть за месяц">
    <table class="data-table balance-table" aria-label="Осталось закрыть за месяц">
      <thead><tr><th rowspan="2" scope="col">Сотрудник</th><th colspan="3" scope="colgroup">До 100% плана</th><th rowspan="2" scope="col">Оборот до 120%</th></tr>
      <tr><th scope="col">Оборот</th><th scope="col">Аксессуары</th><th scope="col">Сервисы</th></tr></thead>
      <tbody>${employees.map(({ name, values }, index) => row(
        shortNames.indexOf(shortNames[index]) === shortNames.lastIndexOf(shortNames[index]) ? shortNames[index] : name, values
      )).join('')}</tbody>
      <tfoot>${row('Магазин', store)}</tfoot>
    </table></div>`
}

function renderGoals(container) {
  container.innerHTML = `
    <header class="screen-head">
      <div class="screen-title">
        <p class="eyebrow">План магазина</p>
        <h1 id="goals-title">Цели на смену</h1>
        <p class="lede" data-day-label>${dateLabel(today(), fullDate)}</p>
      </div>
      <div class="head-controls">
        <button class="button button-quiet" type="button" data-refresh>Обновить</button>
      </div>
    </header>
    <p class="status" data-status role="status"></p>
    <section class="panel" aria-labelledby="store-targets">
      <header class="panel-head"><h2 id="store-targets">Цели магазина на день</h2><span data-source class="person-meta"></span></header>
      <div class="phase-switch" data-method hidden><button data-excel>По часам · Excel</button><button data-individual>Личные остатки</button></div>
      <div class="metrics-grid" data-metrics>${metricCards(null)}</div>
      <p class="table-note" data-weight hidden></p>
    </section>
    <section class="extra" data-summary hidden></section>
    <dialog class="sheet" data-person-dialog></dialog>
    <section class="panel" aria-labelledby="staff-targets">
      <header class="panel-head">
        <h2 id="staff-targets">Цели сотрудников</h2>
        <label class="team-filter"><input type="checkbox" data-on-shift> Только в смене</label>
      </header>
      <button class="button button-quiet" data-copy disabled>Скопировать цели в Telegram</button> <span data-copied role="status"></span>
      <div data-team>${emptyState('Загрузка целей', 'Получаем показатели магазина.')}</div>
    </section>
    <section class="panel" data-balances aria-label="Осталось закрыть за месяц" hidden></section>`

  const dayLabel = container.querySelector('[data-day-label]')
  const filter = container.querySelector('[data-on-shift]')
  const info = container.querySelector('[data-status]')
  const team = container.querySelector('[data-team]')
  let requestId = 0
  let refreshing = false
  let payload = null
  let personal = false
  const switcher = container.querySelector('[data-method]')
  const currentPlan = () => !personal && payload?.daily
  function drawPlan() {
    const daily = currentPlan()
    const result = payload
    switcher.hidden = !result.daily
    switcher.querySelector('[data-excel]').setAttribute('aria-pressed',String(!personal))
    switcher.querySelector('[data-individual]').setAttribute('aria-pressed',String(personal))
    const weight = container.querySelector('[data-weight]')
    weight.hidden = !result.dayWeight
    const source = container.querySelector('[data-source]')
    if(daily) {
      source.textContent = result.storeName+' · '+daily.source+' · '+(daily.usedDays?'по '+daily.usedDays+' дек.':'начало месяца')
      container.querySelector('[data-metrics]').innerHTML = metricCards(daily.values,
        [['turnover','Оборот'],['base','Основа'],['accessories','Аксессуары'],['serviceWork','Услуги'],['insurance','Страховки'],['services','Сервисы всего']].map(([key,label])=>({key,label,level:''})))
      weight.textContent = 'Вес дня '+goalPercent.format(daily.weight)+' × остаток плана. Факт оборота '+(Number.isFinite(daily.fact)?currency.format(daily.fact):'—')+'. Часов продавцов '+daily.totalHours+'. Сервисы всего = услуги + страховки.'+
        (daily.usedDays < Number(result.date.slice(-2))-1 ? ' Нет свежего факта за вчера. Цели предварительные.' : '')
    } else {
      source.textContent = [result.storeName, result.reportDate && `Показатели от ${dateLabel(result.reportDate)}`].filter(Boolean).join(' · ')
      weight.textContent = result.dayWeight ? 'Вес дня '+goalPercent.format(result.dayWeight)+' месяца. Доля оставшегося плана '+goalPercent.format(result.dayWeight/result.remainingWeight)+'. У продавцов учитываются оставшиеся смены.' : ''
      container.querySelector('[data-metrics]').innerHTML = metricCards(result.store?.values)
    }
    const summary=container.querySelector('[data-summary]')
    const open=summary.querySelector('details')?.open
    summary.innerHTML=insights(result,daily)
    summary.hidden=!result.summary
    if(open && summary.querySelector('details')) summary.querySelector('details').open=true
    drawTeam()
  }
  switcher.onclick = event => {
    if(!event.target.matches('button')) return
    personal=event.target.hasAttribute('data-individual')
    drawPlan()
  }

  const copy=container.querySelector('[data-copy]')
  const copied=container.querySelector('[data-copied]')
  copy.onclick=async()=>{
    const text=message(payload,currentPlan())
    try { await navigator.clipboard.writeText(text); copied.textContent='Скопировано' }
    catch { prompt('Скопируйте текст целей',text) }
    setTimeout(()=>{copied.textContent=''},4000)
  }
  team.onclick=e=>{
    const name=e.target.closest('[data-person]')?.dataset.person
    if(name) void person(container.querySelector('[data-person-dialog]'),payload,name,api)
  }
  function drawTeam() {
    if (!payload) return
    const employees = filter.checked ? payload.employees.filter(person => person.shiftToday) : payload.employees
    if (!employees.length) {
      if (!payload.reportDate) {
        team.innerHTML = emptyState('Показателей пока нет', 'Когда управляющий сохранит план и факт, здесь появятся цели на смену.')
      } else if (!payload.employees.length) {
        team.innerHTML = emptyState('В графике нет продавцов с показателями', 'Добавьте сотрудников из отчёта в график и сохраните его.')
      } else {
        team.innerHTML = emptyState('Сегодня нет сотрудников в смене', 'Снимите фильтр, чтобы увидеть всех сотрудников.')
      }
      return
    }

    const daily = currentPlan()
    if (daily) {
      team.innerHTML = `<div class="table-wrap"><table class="data-table goals-table"><thead><tr><th>Сотрудник</th><th>Часы</th><th>План на час</th><th>Оборот</th></tr></thead>
      <tbody>${teamRows(employees,daily)}</tbody></table></div><p class="table-note">Оборот распределён по часам продавцов без управляющего. Смена 10М — 10 часов.</p>`
      return
    }
    team.innerHTML = `<div class="table-wrap"><table class="data-table goals-table">
      <thead><tr><th scope="col">Сотрудник</th><th scope="col">Осталось смен</th>
      ${employeeTargets.map(({ label, level }) => `<th scope="col">${label} <span>${level}</span></th>`).join('')}
      </tr></thead><tbody>${teamRows(employees)}</tbody>
    </table></div><p class="table-note">Сумма со знаком минус показывает, на сколько перевыполнен план.</p>`
  }

  async function refresh(background = false) {
    if (background && refreshing) return
    const id = ++requestId
    refreshing = true
    if (!background) info.textContent = 'Загружаем цели…'
    try {
      const result = await api('/goals', { signal: AbortSignal.timeout(15000) })
      if (id !== requestId) return
      const unchanged = payload && JSON.stringify(payload)===JSON.stringify(result)
      payload = result
      copy.disabled=!payload.store
      const currentDay = dateLabel(result.date, fullDate)
      dayLabel.textContent = currentDay + (result.updatedAt ? ' · отчёт обновлён '+new Date(result.updatedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})+' МСК':'')
      const balancePanel = container.querySelector('[data-balances]')
      balancePanel.hidden = !result.balances
      balancePanel.innerHTML = result.balances ? balanceTable(result.balances) : ''
      info.textContent = result.dayOne
        ? 'В первый день месяца формула Excel не рассчитывает цели продавцов.'
        : result.reportDate && !result.store ? 'Во вставке нет строки «Итого». Цели магазина появятся после её загрузки.' : ''
      if(result.summary?.stale) info.textContent+=' Данные старше вчерашнего дня. Проверьте дату отчёта.'
      if(!unchanged) drawPlan()
    } catch (error) {
      if (id !== requestId) return
      info.textContent = error.message
      if (!payload) team.innerHTML = emptyState('Цели недоступны', 'Нажмите «Обновить», чтобы попробовать снова.')
    } finally {
      if (id === requestId) refreshing = false
    }
  }

  filter.addEventListener('change', drawTeam)
  container.querySelector('[data-refresh]').addEventListener('click', () => void refresh())
  setInterval(() => {
    if (token && !document.hidden && !container.hidden) void refresh(true)
  }, 5000)

  return refresh
}

function renderReport(container) {
  container.innerHTML = `
    <header class="screen-head">
      <div class="screen-title">
        <h2 class="section-heading" id="report-section-title">План и факт</h2>
        <p class="lede">Скопируйте отчёт из 1С вместе с заголовками и строкой «Итого». Можно вставить сводку или полный отчёт с чеками.</p>
      </div>
    </header>
    <div class="report-layout">
      <section class="panel" aria-labelledby="report-title">
        <header class="panel-head"><h3 id="report-title">Вставка отчёта магазина</h3></header>
        <form class="input-panel" data-report>
          <label class="field"><span>Дата показателей</span><input name="date" type="date" value="${today()}" required></label>
          <label class="field paste-field"><span>Отчёт из программы</span><textarea name="report" spellcheck="false" placeholder="Вставьте весь отчёт с помощью Ctrl+V" required></textarea></label>
          <div class="form-actions"><button class="button button-primary" type="submit" disabled>Сохранить показатели</button></div>
          <p role="status" data-version></p>
          <button type="button" class="button button-quiet" data-reload-version hidden>Загрузить текущую версию</button>
          <div data-feedback aria-live="polite"></div>
        </form>
      </section>
      <section class="panel preview-panel" aria-labelledby="preview-title">
        <header class="panel-head"><h3 id="preview-title">Проверка вставки</h3><span class="person-meta" data-count></span></header>
        <div data-preview>${emptyState('Ожидаем показатели', 'После вставки здесь будут план и факт по каждому продавцу.')}</div>
      </section>
    </div>`

  const form = container.querySelector('[data-report]')
  const reloadHistory=historyPanel(container,api,()=>void loadVersion())
  const input = form.elements.report
  const dateInput = form.elements.date
  const save = form.querySelector('button[type=submit]')
  const preview = container.querySelector('[data-preview]')
  const count = container.querySelector('[data-count]')
  const feedback = form.querySelector('[data-feedback]')
  let working = false
  let valid = false
  let version = null
  let versionRequest = 0
  const versionLabel = form.querySelector('[data-version]')
  const reload = form.querySelector('[data-reload-version]')

  async function loadVersion() {
    const request = ++versionRequest
    version = null
    save.disabled = true
    reload.hidden = true
    if (!dateInput.validity.valid) { versionLabel.textContent = ''; return }
    versionLabel.textContent = 'Проверяем версию отчёта…'
    try {
      const current = await api(`/report?date=${encodeURIComponent(dateInput.value)}`)
      if (request !== versionRequest || current.date !== dateInput.value) return
      version = current
      versionLabel.textContent = current.revision ? `Сохранена версия ${current.revision}. Изменена ${new Date(current.updatedAt).toLocaleString('ru-RU')}.` : 'Первый отчёт за эту дату.'
      save.disabled = !valid || working
    } catch (error) {
      if (request !== versionRequest) return
      versionLabel.textContent = error.message
      reload.hidden = false
    }
  }

  function previewReport() {
    valid = false
    count.textContent = ''
    feedback.replaceChildren()
    if (!input.value.trim()) {
      preview.innerHTML = emptyState('Ожидаем показатели', 'После вставки здесь будут план и факт по каждому продавцу.')
    } else {
      try {
        const report = parseReport(input.value)
        const employees = report.employees.filter(employee => !employee.manager)
        const categories = reportCategories.filter(({ key }) => key in employees[0].metrics)
        count.textContent = [report.store, `Продавцов: ${employees.length}`].filter(Boolean).join(' · ')
        const rows = report.totals ? [...employees, { name: 'Итого', metrics: report.totals }] : employees
        preview.innerHTML = `<div class="table-wrap"><table class="data-table report-table">
          <thead><tr><th scope="col">Сотрудник</th>${categories.map(metric => `<th scope="col">${metric.label}</th>`).join('')}</tr></thead>
          <tbody>${rows.map(row => `<tr><th scope="row">${escapeHtml(row.name)}</th>${categories.map(({ key }) => {
            const values = row.metrics[key]
            const ratio = values.plan > 0 && Number.isFinite(values.fact) ? values.fact / values.plan : null
            const track = Number.isFinite(ratio)
              ? `<span class="plan-track" aria-hidden="true"><i style="width:${Math.min(100, Math.max(0, ratio * 100))}%"></i></span>`
              : ''
            const plan = Number.isFinite(values.plan) ? detailCurrency.format(values.plan) : '—'
            const fact = Number.isFinite(values.fact) ? detailCurrency.format(values.fact) : '—'
            return `<td><span class="fact-plan"><span>План ${plan}</span><strong>Факт ${fact}</strong>${track}</span></td>`
          }).join('')}</tr>`).join('')}</tbody>
          </table></div>${receiptDetails(report.employees, categories)}`
        if (!report.totals) panelMessage(feedback, 'Добавьте строку «Итого», если нужны цели для всего магазина.')
        valid = true
      } catch (error) {
        preview.innerHTML = emptyState('Проверьте скопированные строки', error.message)
        panelMessage(feedback, error.message, 'error')
      }
    }
    save.disabled = !valid || working || version?.date !== dateInput.value
  }

  async function submitReport() {
    if (working || !valid || version?.date !== dateInput.value || !form.reportValidity()) return
    const submitted = { date: dateInput.value, text: input.value, revision: version.revision }
    working = true
    save.disabled = true
    input.readOnly = true
    dateInput.disabled = true
    panelMessage(feedback, 'Сохраняем показатели…')
    try {
      const parsed=parseReport(submitted.text)
      if(parsed.totals){
        const {list}=await api('/history?month='+submitted.date.slice(0,7))
        const before=list.find(r=>r.date<=submitted.date && r.store===parsed.store && r.totals)
        const decreased=before && ['turnover','accessories','services'].filter(k=>Number.isFinite(parsed.totals[k]?.fact) && parsed.totals[k].fact<before.totals[k]?.fact)
        if(decreased?.length && !confirm('Накопленный факт снизился относительно '+before.date+'. Сохранить отчёт?')){
          panelMessage(feedback,'Сохранение отменено. Проверьте показатели.')
          return
        }
      }
      const result = await api('/report', { method: 'PUT', data: submitted })
      reloadHistory()
      version = result
      versionLabel.textContent = `Сохранена версия ${result.revision}.`
      panelMessage(feedback, `Показатели за ${dateLabel(result.date)} сохранены. Цели доступны в разделе «Цели».`, 'success')
    } catch (error) {
      panelMessage(feedback, error.message, 'error')
      if (error.status === 409) {
        version = null
        reload.hidden = false
        versionLabel.textContent = 'Ваша вставка сохранена в этом окне.'
      }
    } finally {
      working = false
      save.disabled = !valid || !version
      input.readOnly = false
      dateInput.disabled = false
    }
  }

  input.addEventListener('input', previewReport)
  dateInput.addEventListener('input', loadVersion)
  reload.addEventListener('click', loadVersion)
  form.addEventListener('submit', event => { event.preventDefault(); void submitReport() })
  previewReport()
  return () => { if (!version && reload.hidden) void loadVersion() }
}

const links = document.querySelectorAll('[data-page]')
const sections = [...document.querySelectorAll('main > .workspace-section')]
function selectSection() {
  const hash = location.hash.slice(1)
  const selected = sections.some(section => section.id === hash) ? hash : 'goals'
  for (const section of sections) section.hidden = section.id !== selected
  links.forEach(link => {
    if (link.dataset.page === selected) link.setAttribute('aria-current', 'location')
    else link.removeAttribute('aria-current')
  })
  logout.hidden = !token
  document.querySelector('[data-settings]').hidden=!token
  if (!token) return
  if (selected === 'schedule') void refreshRoster()
  if (selected === 'goals') void refreshGoals()
  if (selected === 'payroll') void refreshPayroll()
  if (selected === 'report') openReport()
  window.scrollTo(0, 0)
}


const refreshGoals = renderGoals(document.querySelector('#goals'))
const refreshPayroll = renderPayroll(document.querySelector('#payroll'), { api, dateLabel })
const refreshRoster = renderSchedule(document.querySelector('#schedule'), { api })
const openReport = renderReport(document.querySelector('#report'))
logout.addEventListener('click', async () => {
  logout.disabled = true
  try {
    await api('/logout', { method: 'POST', signal: AbortSignal.timeout(7000) })
  } catch (error) {
    if (error.status !== 401) sessionStorage.setItem('fileupra-logout-notice', 'Вы вышли на этом устройстве. Сервер не подтвердил отзыв сеанса.')
  } finally {
    clearSession()
  }
})
window.addEventListener('hashchange', selectSection)
security(api,clearSession,session=>{
  localStorage.setItem(tokenKey,session.token)
  token=session.token
  login.querySelector('form').reset()
  login.close()
  selectSection()
})
login.addEventListener('cancel', event => event.preventDefault())
login.querySelector('form').addEventListener('submit', async event => {
  event.preventDefault()
  const form = event.currentTarget
  const button = form.querySelector('button')
  const status = form.querySelector('[data-login-status]')
  button.disabled = true
  try {
    const session = await api('/login', { method: 'POST', data: { password: form.elements.password.value } })
    localStorage.setItem(tokenKey, session.token)
    token = session.token
    form.reset()
    status.textContent = ''
    login.close()
    selectSection()
  } catch (error) {
    status.textContent = error.message
  } finally { button.disabled = false }
})
if (!token) {
  login.querySelector('[data-login-status]').textContent = sessionStorage.getItem('fileupra-logout-notice') || ''
  sessionStorage.removeItem('fileupra-logout-notice')
  login.showModal()
}
selectSection()
