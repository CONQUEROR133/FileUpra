import { renderGame } from './game-view.js'
import { renderGoals } from './dashboard.js'
import './dashboard.css'
import './sales-overview.css'
import './analysis.css'
import './report.css'
import { qualityView, receiptStatus } from './analysis-view.js'
import './growth.css'
import './game.css'
import { renderGrowth } from './growth-view.js'
import { historyPanel } from './tools.js'
import { parseReport, reconcileReport, targets, today } from './model.js'
import { renderPayroll } from './payroll-view.js'
import { renderSchedule } from './schedule.js'
import { escapeHtml } from './view-utils.js'

const detailCurrency = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', trailingZeroDisplay: 'stripIfInteger' })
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
      <div class="table-wrap" tabindex="0" role="region" aria-label="Чеки · ${escapeHtml(person.name)}"><table class="data-table">
        <thead><tr><th scope="col">Чек ККМ</th>${categories.map(({ label }) => `<th scope="col">${label}</th>`).join('')}</tr></thead>
        <tbody>${person.receipts.map(({ label, facts }) => `<tr><th scope="row">${escapeHtml(label)}</th>
          ${categories.map(({ key }) => `<td>${Number.isFinite(facts[key]) ? detailCurrency.format(facts[key]) : '—'}</td>`).join('')}</tr>`).join('')}</tbody>
      </table></div>
    </details>`).join('')
}

function dateLabel(date, format = shortDate) {
  return format.format(new Date(`${date}T00:00:00Z`))
}

function panelMessage(container, message, kind = '') {
  container.innerHTML = `<p class="status ${kind ? `status-${kind}` : ''}" role="status">${escapeHtml(message)}</p>`
}

function renderReport(container,api) {
  container.innerHTML = `
    <header class="screen-head">
      <h1 class="section-heading" id="report-section-title">План и факт</h1>
    </header>
    <div class="report-layout">
      <section class="panel" aria-labelledby="report-title">
        <form class="input-panel" data-report>
          <div class="report-source">
            <h2 id="report-title">Отчёт из 1С</h2>
            <p class="lede" id="report-help">Скопируйте сводку или отчёт с чеками. Включите заголовки и строку «Итого».</p>
            <label class="field"><span>Дата отчёта</span><input name="date" type="date" value="${today()}" required></label>
            <p class="status" role="status" data-version></p>
            <button type="button" class="button button-quiet" data-reload-version hidden>Загрузить текущую версию</button>
          </div>
          <label class="field paste-field"><span>Данные из 1С</span>
            <textarea name="report" spellcheck="false" aria-describedby="report-help report-feedback" placeholder="Вставьте строки отчёта" required></textarea>
          </label>
          <div class="form-actions"><button class="button button-primary" type="submit" disabled>Сохранить показатели</button>
            <div id="report-feedback" data-feedback aria-live="polite"></div>
          </div>
        </form>
      </section>
      <section class="panel preview-panel" aria-labelledby="preview-title" hidden>
        <header class="panel-head"><h2 id="preview-title">Проверка данных</h2><span class="person-meta" data-count></span></header>
        <div data-preview></div>
      </section>
    </div>`

  const form = container.querySelector('[data-report]')
  const reloadHistory=historyPanel(container,api,()=>void loadVersion())
  const input = form.elements.report
  const dateInput = form.elements.date
  const save = form.querySelector('button[type=submit]')
  const preview = container.querySelector('[data-preview]')
  const previewPanel = container.querySelector('.preview-panel')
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
      versionLabel.textContent = current.revision ? `Версия ${current.revision} · ${new Date(current.updatedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',day:'numeric', month:'short',hour:'2-digit',minute:'2-digit'})} МСК` : 'За эту дату отчёта ещё нет'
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
    input.removeAttribute('aria-invalid')
    previewPanel.hidden = true
    preview.replaceChildren()
    if (input.value.trim()) {
      try {
        const report = reconcileReport({...parseReport(input.value),date:dateInput.value})
        const employees = report.employees.filter(employee => !employee.manager)
        const categories = reportCategories.filter(({ key }) => key in employees[0].metrics)
        count.textContent = [report.store, `Продавцов: ${employees.length}`,receiptStatus(report.quality)].filter(Boolean).join(' · ')
        const rows = report.totals ? [...employees, { name: report.quality.daySales!=null?'Итого с продажами дня':'Итого', metrics: report.totals }] : employees
        preview.innerHTML = `<div class="table-wrap" tabindex="0" role="region" aria-label="Предпросмотр отчёта 1С"><table class="data-table report-table">
          <thead><tr><th scope="col">Сотрудник</th>${categories.map(metric => `<th scope="col">${metric.label}</th>`).join('')}</tr></thead>
          <tbody>${rows.map(row => `<tr><th scope="row">${escapeHtml(row.name)}</th>${categories.map(({ key }) => {
            const values = row.metrics[key]
            const ratio = values.plan > 0 && Number.isFinite(values.fact) ? values.fact / values.plan : null
            const track = Number.isFinite(ratio)
              ? `<span class="plan-track" aria-hidden="true"><i style="width:${Math.min(100, Math.max(0, ratio * 100))}%"></i></span>`
              : ''
            const plan = Number.isFinite(values.plan) ? detailCurrency.format(values.plan) : '—'
            const fact = Number.isFinite(values.fact) ? detailCurrency.format(values.fact) : '—'
            return `<td><span class="fact-plan"><strong>Факт ${fact}</strong><span>План ${plan}</span>${track}</span></td>`
          }).join('')}</tr>`).join('')}</tbody>
          </table></div><h3>Качество продаж</h3>${qualityView(report.quality)}${receiptDetails(report.employees, categories)}`
        if (!report.totals) panelMessage(feedback, 'Добавьте строку «Итого», если нужны цели для всего магазина.')
        previewPanel.hidden = false
        valid = true
      } catch (error) {
        input.setAttribute('aria-invalid','true')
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
      const parsed=reconcileReport({...parseReport(submitted.text),date:submitted.date})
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
      versionLabel.textContent = `Сохранена версия ${result.revision} · ${receiptStatus(parsed.quality)}.`
      panelMessage(feedback, `Показатели за ${dateLabel(result.date)} сохранены. Цели доступны в «Обзоре».`, 'success')
    } catch (error) {
      panelMessage(feedback, error.message, 'error')
      if (error.status === 409) {
        version = null
        reload.hidden = false
        versionLabel.textContent = 'Введённые данные остались в этом окне.'
      }
    } finally {
      working = false
      save.disabled = !valid || !version
      input.readOnly = false
      dateInput.disabled = false
    }
  }

  input.addEventListener('input', previewReport)
  dateInput.addEventListener('input', () => { void loadVersion(); previewReport() })
  reload.addEventListener('click', loadVersion)
  form.addEventListener('submit', event => { event.preventDefault(); void submitReport() })
  previewReport()
  return () => { if (!version && reload.hidden) void loadVersion() }
}

export function startWorkspace(api, signedIn) {
  /** @param {string} selector */
  function navigationElement(selector) {
    const element = document.querySelector(selector)
    if (!(element instanceof HTMLElement)) throw new Error('Нет элемента навигации ' + selector)
    return element
  }
  const nav = navigationElement('.rail-nav')
  const menu = navigationElement('#app-menu')
  const toggle = navigationElement('.menu-toggle')
  const mobile = matchMedia('(max-width: 850px)')
  const refresh = navigationElement('#app-menu [data-refresh]')
  function placeNavigation() {
    if (menu.matches(':popover-open')) menu.hidePopover()
    if (mobile.matches) menu.prepend(nav)
    else toggle.before(nav)
  }
  mobile.addEventListener('change', placeNavigation)
  placeNavigation()
  menu.addEventListener('click', event => {
    if (event.target instanceof Element && event.target.closest('button, a')) menu.hidePopover()
  })
  const links = nav.querySelectorAll('[data-page]')
  const sections = [...document.querySelectorAll('main > .workspace-section')].filter(el => el instanceof HTMLElement)
  /** @param {string} id */
  function sectionById(id) {
    const section = sections.find(item => item.id === id)
    if (!section) throw new Error('Нет раздела ' + id)
    return section
  }
  const goals = sectionById('goals')
  const analytics = sectionById('analytics')
  /** @param {HTMLElement} section */
  function sectionHeading(section) {
    const heading = section.querySelector('h1')
    if (!heading) throw new Error('Нет заголовка раздела ' + section.id)
    heading.tabIndex = -1
    return heading
  }
  function selectSection() {
    if (menu.matches(':popover-open')) menu.hidePopover()
    const hash = location.hash.slice(1)
    // Existing bookmarks now open the turnover detail from the overview.
    const fromForecast = hash === 'forecast'
    if (fromForecast) history.replaceState(null, '', '#goals')
    const active = sections.find(section => section.id === hash) ?? goals
    const selected = active.id
    const switching = active.hidden || fromForecast
    for (const section of sections) section.hidden = section.id !== selected
    const focusSection = () => {
      if (!active.hidden && !document.querySelector('dialog[open]')) {
        sectionHeading(active).focus({ preventScroll: true })
      }
    }
    if (switching) {
      // A hidden modal still blocks input. Keep login and editable image review independent.
      for (const dialog of document.querySelectorAll('.workspace-section dialog[open], dialog.preferences[open]')) {
        if (!(dialog instanceof HTMLDialogElement)) continue
        // WebKit can keep the document inert until the close event. Respect an intervening Tab.
        dialog.addEventListener('close', () => {
          if (document.activeElement === document.body) focusSection()
        }, { once: true })
        dialog.close('cancel')
      }
    }
    const heading = sectionHeading(active)
    document.title = 'УПРА · ' + heading.textContent
    links.forEach(link => {
      if (link.getAttribute('data-page') === selected) link.setAttribute('aria-current', 'location')
      else link.removeAttribute('aria-current')
    })
    refresh.hidden = selected !== 'goals'
    if (!signedIn()) return
    if (selected === 'schedule') void refreshRoster()
    if (selected === 'goals') void refreshGoals(false, fromForecast)
    if (selected === 'game') void refreshGame()
    if (selected === 'growth') void refreshGrowth()
    if (selected === 'analytics') void openAnalytics()
    if (selected === 'payroll') void refreshPayroll()
    if (selected === 'report') openReport()
    window.scrollTo(0, 0)
    // The shell is unhidden immediately after startWorkspace returns on sign-in.
    queueMicrotask(focusSection)
  }

  /** @type {(() => Promise<void>) | undefined} */
  let refreshAnalytics
  async function openAnalytics() {
    if (!refreshAnalytics) {
      const status = analytics.querySelector('[data-an-open]')
      panelMessage(status, 'Открываем аналитику…')
      try {
        const { renderAnalytics } = await import('./analytics-view.js')
        // The lazy view replaces its placeholder heading. Respect any intervening Tab.
        const restoreFocus = analytics.querySelector('h1') === document.activeElement
        refreshAnalytics ??= renderAnalytics(analytics, api)
        if (restoreFocus && !analytics.hidden) sectionHeading(analytics).focus({ preventScroll: true })
      } catch {
        panelMessage(status, 'Не удалось открыть аналитику. Обновите страницу.', 'error')
        return
      }
    }
    if (!analytics.hidden && signedIn()) await refreshAnalytics()
  }
  const refreshGoals = renderGoals(goals, api, signedIn)
  refresh.onclick = () => void refreshGoals()
  const refreshGrowth = renderGrowth(sectionById('growth'), api, signedIn)
  const refreshPayroll = renderPayroll(sectionById('payroll'), { api, dateLabel })
  const refreshGame = renderGame(sectionById('game'),api,key=>{
    refreshPayroll.chooseSeller(key)
    location.hash='payroll'
  })
  const refreshRoster = renderSchedule(sectionById('schedule'), { api })
  const openReport = renderReport(sectionById('report'),api)
  window.addEventListener('hashchange', selectSection)
  selectSection()
}
