import { renderGame } from './game-view.js'
import { renderGoals } from './dashboard.js'
import './dashboard.css'
import './analysis.css'
import { qualityView, receiptStatus } from './analysis-view.js'
import './growth.css'
import './game.css'
import { renderGrowth } from './growth-view.js'
import { historyPanel } from './tools.js'
import { parseReport, reconcileReport, targets, today } from './model.js'
import { renderPayroll } from './payroll-view.js'
import { renderSchedule } from './schedule.js'
import { escapeHtml } from './view-utils.js'

const detailCurrency = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' })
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

function emptyState(title, message) {
  return `<div class="empty-state"><span class="empty-mark" aria-hidden="true">—</span><div><h3>${escapeHtml(title)}</h3><p>${escapeHtml(message)}</p></div></div>`
}

function renderReport(container,api) {
  container.innerHTML = `
    <header class="screen-head">
      <div class="screen-title">
        <h1 class="section-heading" id="report-section-title">План и факт</h1>
        <p class="lede">Скопируйте отчёт из 1С вместе с заголовками и строкой «Итого». Можно вставить сводку или полный отчёт с чеками.</p>
      </div>
    </header>
    <div class="report-layout">
      <section class="panel" aria-labelledby="report-title">
        <header class="panel-head"><h2 id="report-title">Вставка отчёта магазина</h2></header>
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
        <header class="panel-head"><h2 id="preview-title">Проверка вставки</h2><span class="person-meta" data-count></span></header>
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
            return `<td><span class="fact-plan"><span>План ${plan}</span><strong>Факт ${fact}</strong>${track}</span></td>`
          }).join('')}</tr>`).join('')}</tbody>
          </table></div><h3>Качество продаж</h3>${qualityView(report.quality)}${receiptDetails(report.employees, categories)}`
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
  dateInput.addEventListener('input', () => { void loadVersion(); previewReport() })
  reload.addEventListener('click', loadVersion)
  form.addEventListener('submit', event => { event.preventDefault(); void submitReport() })
  previewReport()
  return () => { if (!version && reload.hidden) void loadVersion() }
}

export function startWorkspace(api, signedIn) {
  const nav = document.querySelector('.rail-nav')
  const menu = document.querySelector('#app-menu')
  const toggle = document.querySelector('.menu-toggle')
  const mobile = matchMedia('(max-width: 860px)')
  const refresh = menu.querySelector('[data-refresh]')
  function placeNavigation() {
    if (menu.matches(':popover-open')) menu.hidePopover()
    if (mobile.matches) menu.prepend(nav)
    else toggle.before(nav)
  }
  mobile.addEventListener('change', placeNavigation)
  placeNavigation()
  menu.addEventListener('click', event => {
    if (event.target.closest('button, a')) menu.hidePopover()
  })
  const links = nav.querySelectorAll('[data-page]')
  const sections = [...document.querySelectorAll('main > .workspace-section')]
  function selectSection() {
    if (menu.matches(':popover-open')) menu.hidePopover()
    const hash = location.hash.slice(1)
    const selected = sections.some(section => section.id === hash) ? hash : 'goals'
    for (const section of sections) section.hidden = section.id !== selected
    links.forEach(link => {
      if (link.dataset.page === selected) link.setAttribute('aria-current', 'location')
      else link.removeAttribute('aria-current')
    })
    refresh.hidden = selected !== 'goals'
    if (!signedIn()) return
    if (selected === 'schedule') void refreshRoster()
    if (selected === 'goals') void refreshGoals()
    if (selected === 'game') void refreshGame()
    if (selected === 'growth') void refreshGrowth()
    if (selected === 'payroll') void refreshPayroll()
    if (selected === 'report') openReport()
    window.scrollTo(0, 0)
  }

  const refreshGoals = renderGoals(document.querySelector('#goals'), api, signedIn)
  refresh.onclick = () => void refreshGoals()
  const refreshGrowth = renderGrowth(document.querySelector('#growth'), api, signedIn)
  const refreshPayroll = renderPayroll(document.querySelector('#payroll'), { api, dateLabel })
  const refreshGame = renderGame(document.querySelector('#game'),api,key=>{
    refreshPayroll.chooseSeller(key)
    location.hash='payroll'
  })
  const refreshRoster = renderSchedule(document.querySelector('#schedule'), { api })
  const openReport = renderReport(document.querySelector('#report'),api)
  window.addEventListener('hashchange', selectSection)
  selectSection()
}
