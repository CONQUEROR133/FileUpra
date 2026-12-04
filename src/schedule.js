import { cleanText, daysInMonth, employeeKey, parseShift, today, validMonth } from './model.js'
import { planScheduleImport } from './schedule-import.js'
import { escapeHtml } from './view-utils.js'

const drafts = new Map()
const weekdayFormat = new Intl.DateTimeFormat('ru-RU', { weekday: 'short', timeZone: 'UTC' })
const dateFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeZone: 'UTC' })
const monthFormat = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const hoursFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 12 })
let selectedMonth = today().slice(0, 7)

function dateColumns(month) {
  const [year, monthNumber] = month.split('-').map(Number)
  return Array.from({ length: daysInMonth(month) }, (_, index) => {
    const day = index + 1
    const date = new Date(Date.UTC(year, monthNumber - 1, day))
    const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6
    return { day, weekday: weekdayFormat.format(date), weekend }
  })
}

function shiftTotals(days) {
  let shifts = 0
  let hours = 0
  for (const day of days) {
    try {
      const value = parseShift(day)
      if (typeof value === 'number') {
        shifts += 1
        hours += value
      }
    } catch {
      return { shifts: '—', hours: '—' }
    }
  }
  return { shifts, hours: hoursFormat.format(hours) }
}

function renderTable(rows, month) {
  const columns = dateColumns(month)
  return `
    <div class="table-wrap" tabindex="0" role="region" aria-label="Таблица графика смен">
      <table class="data-table schedule-table">
        <thead>
          <tr>
            <th scope="col" class="schedule-person">Сотрудник</th>
            ${columns.map(({ day, weekday, weekend }) => `
              <th scope="col" class="schedule-day${weekend ? ' is-weekend' : ''}"><span>${day}</span><small>${weekday}</small></th>
            `).join('')}
            <th scope="col" class="schedule-total">Смен</th>
            <th scope="col" class="schedule-total">Часов</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((row, index) => {
            const total = shiftTotals(row.days)
            return `
              <tr>
                <th scope="row" class="schedule-person">
                  <div class="schedule-person-entry">
                    <span>${escapeHtml(row.name)}</span>
                    <button type="button" class="button button-quiet schedule-remove" data-remove="${index}" aria-label="Убрать ${escapeHtml(row.name)} из графика">Убрать</button>
                  </div>
                </th>
                ${columns.map(({ day, weekend }) => `
                  <td class="schedule-day${weekend ? ' is-weekend' : ''}">
                    <input class="shift-input" data-row="${index}" data-day="${day - 1}" type="text" autocomplete="off"
                      spellcheck="false" enterkeyhint="next" aria-label="${escapeHtml(row.name)}, ${day} число"
                      value="${escapeHtml(String(row.days[day - 1] ?? '').replace('.', ','))}">
                  </td>
                `).join('')}
                <td class="schedule-total" data-total="shifts">${total.shifts}</td>
                <td class="schedule-total" data-total="hours">${total.hours}</td>
              </tr>
            `
          }).join('')}
        </tbody>
      </table>
    </div>
  `
}

export function renderSchedule(screen, { api, onSave }) {
  screen.innerHTML = `
    <header class="screen-head">
      <div>
        <h2 class="section-heading" id="schedule-section-title">График смен</h2>
      </div>
      <div class="head-controls">
        <label class="field">
          <span>Месяц</span>
          <input type="month" value="${selectedMonth}" placeholder="ГГГГ-ММ" data-month>
        </label>
      </div>
    </header>
    <section class="panel" aria-labelledby="schedule-title">
      <div class="panel-head">
        <h3 id="schedule-title">Сотрудники и смены</h3>
        <p>Введите часы работы или отметку О, Б, !. Выходные оставьте пустыми.</p>
      </div>
      <div class="schedule-editor" data-editor></div>
    </section>
    <dialog class="reset-dialog" aria-labelledby="reset-title" aria-describedby="reset-description">
      <form method="dialog">
        <h3 id="reset-title">Сбросить график?</h3>
        <p id="reset-description" data-reset-description></p>
        <div class="reset-actions">
          <button class="button" value="cancel" autofocus>Отмена</button>
          <button class="button button-danger" value="reset">Сбросить</button>
        </div>
      </form>
    </dialog>
  `

  const monthField = screen.querySelector('[data-month]')
  const editor = screen.querySelector('[data-editor]')
  const resetDialog = screen.querySelector('dialog')
  const pendingWrites = new Map()
  let requestId = 0
  let schedule
  let scheduleToReset

  function setStatus(message, state = '') {
    const line = editor.querySelector('[data-status]')
    if (!line) return
    line.textContent = message
    line.dataset.state = state
  }

  function markDraft() {
    drafts.set(schedule.month, schedule)
    editor.querySelector('[data-save]').disabled = false
    setStatus('Есть несохранённые изменения.')
  }

  function renderEditor(message = '', variant = '') {
    const scrollLeft = editor.querySelector('.table-wrap')?.scrollLeft ?? 0
    const keys = new Set(schedule.rows.map(row => row.key))
    const available = schedule.roster.filter(row => !keys.has(row.key))
    const reportDate = schedule.reportDate ? dateFormat.format(new Date(schedule.reportDate)) : ''
    const hasDraft = drafts.has(schedule.month)
    editor.innerHTML = `
      <div class="schedule-toolbar">
        <form class="inline-form schedule-add" data-add>
          <label class="field">
            <span>ФИО сотрудника</span>
            <input name="name" type="text" autocomplete="off" required>
          </label>
          <button type="submit" class="button">Добавить</button>
        </form>
        <button type="button" class="button" data-roster${available.length ? '' : ' disabled'}>
          Добавить из отчёта${available.length ? ` (${available.length})` : ''}
        </button>
        <button type="button" class="button button-danger schedule-reset" data-reset${schedule.rows.length || hasDraft ? '' : ' disabled'}>Сбросить график</button>
      </div>
      <div class="schedule-import">
        <label class="field">
          <span>Заполнить по скриншоту</span>
          <input type="file" data-import-image accept="image/png,image/jpeg,image/webp">
        </label>
        <p class="schedule-help">Выберите нужный месяц. На скриншоте должны быть ФИО и все числа месяца. Изображение остаётся в браузере.</p>
        <p class="status" role="status" data-import-status></p>
        <div data-import-preview></div>
      </div>
      <p class="schedule-help">${reportDate ? `Список сотрудников из отчёта за ${reportDate}.` : 'Список сотрудников можно заполнить вручную или взять из отчёта за этот месяц.'}</p>
      ${schedule.rows.length ? renderTable(schedule.rows, schedule.month) : `
        <div class="empty-state">
          <h3>График пока пуст</h3>
          <p>Добавьте сотрудников, чтобы заполнить смены.</p>
        </div>
      `}
      <div class="schedule-footer">
        <button type="button" class="button button-primary" data-save${hasDraft ? '' : ' disabled'}>Сохранить график</button>
        <button type="button" class="button" data-reload hidden>Отбросить черновик и загрузить график</button>
        <p class="status" role="status" data-status></p>
      </div>
    `
    const table = editor.querySelector('.table-wrap')
    if (table) table.scrollLeft = scrollLeft
    setStatus(message || (hasDraft ? 'Есть несохранённые изменения.' : ''), variant)

    editor.querySelector('[data-add]').addEventListener('submit', event => {
      event.preventDefault()
      const name = cleanText(event.currentTarget.elements.name.value)
      if (!name) {
        setStatus('Укажите ФИО сотрудника.', 'error')
        return
      }
      const key = employeeKey(name)
      if (schedule.rows.some(row => row.key === key)) {
        setStatus('Этот сотрудник уже есть в графике.', 'error')
        return
      }
      addRows([{ key, name }])
    })

    editor.querySelector('[data-import-image]').addEventListener('change', event => {
      void readScreenshot(event.currentTarget, schedule)
    })
    editor.querySelector('[data-roster]').addEventListener('click', () => addRows(available))
    editor.querySelector('[data-save]').addEventListener('click', saveSchedule)
    editor.querySelector('[data-reset]').addEventListener('click', () => {
      scheduleToReset = schedule
      const month = monthFormat.format(new Date(`${schedule.month}-01T00:00:00Z`))
      resetDialog.querySelector('[data-reset-description]').textContent = `Все сотрудники и смены за ${month} будут удалены из графика.`
      resetDialog.returnValue = 'cancel'
      resetDialog.showModal()
    })
    editor.querySelector('[data-reload]').addEventListener('click', () => {
      drafts.delete(schedule.month)
      return loadMonth(schedule.month)
    })

    for (const button of editor.querySelectorAll('[data-remove]')) {
      button.addEventListener('click', () => {
        const index = Number(button.dataset.remove)
        schedule.rows.splice(index, 1)
        markDraft()
        renderEditor('Строка убрана. Нажмите «Сохранить график», чтобы применить изменение.')
        const next = editor.querySelector(`[data-remove="${Math.min(index, schedule.rows.length - 1)}"]`) || editor.querySelector('[data-save]')
        next.focus({ preventScroll: true })
      })
    }
  }

  resetDialog.addEventListener('close', () => {
    const state = scheduleToReset
    scheduleToReset = undefined
    if (resetDialog.returnValue !== 'reset') return
    if (schedule !== state) {
      setStatus('График обновился. Проверьте его перед сбросом.', 'error')
      return
    }
    void persistSchedule(state, [], true)
  })

  async function readScreenshot(input, state) {
    const file = input.files[0]
    if (!file) return
    const status = editor.querySelector('[data-import-status]')
    const preview = editor.querySelector('[data-import-preview]')
    preview.replaceChildren()
    const active = () => schedule === state && editor.contains(input)
    input.disabled = true
    status.dataset.state = ''
    status.textContent = 'Готовлю распознавание…'
    try {
      const { recognizeSchedule } = await import('./schedule-import-ocr.js')
      const result = await recognizeSchedule(file, state.month, message => {
        if (active()) status.textContent = message
      })
      if (!active()) return
      status.textContent = 'Проверьте ФИО, числа и часы. Незамеченные и пустые клетки не изменятся.'
      renderImportPreview(preview, status, state, result)
    } catch (error) {
      if (!active()) return
      status.dataset.state = 'error'
      status.textContent = error.message || 'Не удалось прочитать скриншот.'
    } finally {
      if (active()) {
        input.disabled = false
        input.value = ''
      }
    }
  }

  function renderImportPreview(preview, status, state, { candidates, skipped }) {
    preview.innerHTML = `
      <form data-import-form>
        <h4>Распознанные смены</h4>
        ${skipped ? `<p>Пропущено неразборчивых ячеек: ${skipped}. Их можно заполнить вручную.</p>` : ''}
        ${candidates.map(({ name, shifts }, index) => `
          <fieldset>
            <legend>Строка ${index + 1}</legend>
            <label><input type="checkbox" name="include-${index}" checked> Импортировать строку</label>
            <label class="field"><span>ФИО сотрудника</span>
              <input name="name-${index}" type="text" maxlength="100" value="${escapeHtml(name)}">
            </label>
            <p>${shifts.map(({ day, value }) => `${day + 1}: ${escapeHtml(String(value).replace('.', ','))}`).join(' · ')}</p>
          </fieldset>
        `).join('')}
        <p><label><input type="checkbox" name="overwrite"> Заменить уже заполненные смены</label></p>
        <button type="submit" class="button button-primary">Перенести в черновик</button>
        <button type="button" class="button" data-import-cancel>Отменить импорт</button>
      </form>
    `
    preview.querySelector('[data-import-cancel]').addEventListener('click', () => {
      preview.replaceChildren()
      status.textContent = 'Импорт отменён. График не изменился.'
    })
    preview.querySelector('form').addEventListener('submit', event => {
      event.preventDefault()
      if (schedule !== state || state.saving) return
      const form = event.currentTarget
      const picked = candidates.flatMap((candidate, i) => form.elements[`include-${i}`].checked
        ? [{ ...candidate, name: cleanText(form.elements[`name-${i}`].value) }] : [])
      const keys = new Set(picked.map(row => employeeKey(row.name)))
      if (!picked.length || keys.has('') || keys.size !== picked.length) {
        status.dataset.state = 'error'
        status.textContent = 'Выберите хотя бы одну строку и укажите разные ФИО.'
        return
      }
      const overwrite = form.elements.overwrite.checked
      const { rows, applied, conflicts } = planScheduleImport(state.rows, picked, state.month, overwrite)
      if (!applied) {
        status.dataset.state = ''
        status.textContent = conflicts ? 'Новые смены не найдены. Заполненные клетки оставлены без изменений.' : 'Эти смены уже есть в графике.'
        return
      }
      state.rows = rows
      markDraft()
      renderEditor(`В черновик перенесено смен: ${applied}.${conflicts ? (
        overwrite ? ` Заменено заполненных клеток: ${conflicts}.` : ` Заполненных клеток оставлено без изменений: ${conflicts}.`
      ) : ''} Проверьте таблицу и нажмите «Сохранить график».`)
      editor.querySelector('[data-save]').focus()
    })
  }

  function addRows(rows) {
    const length = daysInMonth(schedule.month)
    schedule.rows.push(...rows.map(({ key, name }) => ({ key, name, days: Array(length).fill('') })))
    markDraft()
    renderEditor()
    editor.querySelector('[data-add] input').focus()
  }

  editor.addEventListener('input', event => {
    const input = event.target
    if (!input.matches('.shift-input')) return
    const row = schedule.rows[Number(input.dataset.row)]
    row.days[Number(input.dataset.day)] = input.value

    try {
      parseShift(input.value)
      input.removeAttribute('aria-invalid')
    } catch {
      input.setAttribute('aria-invalid', 'true')
    }

    const total = shiftTotals(row.days)
    const rowElement = input.closest('tr')
    rowElement.querySelector('[data-total="shifts"]').textContent = total.shifts
    rowElement.querySelector('[data-total="hours"]').textContent = total.hours
    markDraft()
  })

  editor.addEventListener('keydown', event => {
    const input = event.target
    if (event.key !== 'Enter' || !input.matches('.shift-input')) return
    event.preventDefault()
    const nextRow = Number(input.dataset.row) + (event.shiftKey ? -1 : 1)
    editor.querySelector(`.shift-input[data-row="${nextRow}"][data-day="${input.dataset.day}"]`)?.focus()
  })

  function saveSchedule() {
    const state = schedule
    if (state.saving) return
    const rows = []
    for (const [index, row] of state.rows.entries()) {
      const days = []
      for (const [day, value] of row.days.entries()) {
        try {
          days.push(parseShift(value))
        } catch (error) {
          setStatus(`${row.name}, ${day + 1} число. ${error.message}`, 'error')
          const input = editor.querySelector(`.shift-input[data-row="${index}"][data-day="${day}"]`)
          input.setAttribute('aria-invalid', 'true')
          input.focus()
          return
        }
      }
      rows.push({ name: row.name, days })
    }
    void persistSchedule(state, rows)
  }

  async function persistSchedule(state, rows, resetting = false) {
    if (state.saving) return
    state.saving = true
    const controls = [monthField, ...editor.querySelectorAll('button:not([disabled]), input:not([disabled])')]
    controls.forEach(control => { control.disabled = true })
    setStatus(resetting ? 'Сбрасываю график…' : 'Сохраняю график…')
    try {
      const write = api('/schedule', {
        method: 'PUT',
        data: { month: state.month, revision: state.revision, rows },
      })
      pendingWrites.set(state.month, write)
      const saved = await write
      state.revision = saved.revision
      state.rows = saved.rows
      drafts.delete(state.month)
      if (schedule === state) renderEditor(resetting ? 'График сброшен.' : 'График сохранён.', 'success')
      onSave()
    } catch (error) {
      if (schedule !== state) return
      setStatus(error.message, 'error')
      if (error.status === 409) editor.querySelector('[data-reload]').hidden = false
    } finally {
      state.saving = false
      pendingWrites.delete(state.month)
      controls.forEach(control => { control.disabled = false })
    }
  }

  async function loadMonth(month) {
    const request = ++requestId
    schedule = null
    editor.innerHTML = '<p class="status" role="status">Загружаю график…</p>'
    try {
      const pendingWrite = pendingWrites.get(month)
      if (pendingWrite) await pendingWrite.catch(() => {})
      if (request !== requestId) return
      const data = await api(`/manage?month=${month}`)
      if (request !== requestId) return
      const draft = drafts.get(month)
      schedule = draft
        ? Object.assign(draft, { roster: data.roster, reportDate: data.reportDate })
        : { month, rows: data.schedule.rows, revision: data.schedule.revision, roster: data.roster, reportDate: data.reportDate }
      renderEditor()
      if (draft && draft.revision !== data.schedule.revision) {
        setStatus('График обновлён в другом окне. Загрузите версию с сервера перед сохранением.', 'error')
        editor.querySelector('[data-reload]').hidden = false
      }
    } catch (error) {
      if (request !== requestId) return
      editor.innerHTML = `
        <div class="empty-state">
          <p class="status" role="status" data-state="error">${escapeHtml(error.message)}</p>
          <button type="button" class="button" data-retry>Повторить</button>
        </div>
      `
      editor.querySelector('[data-retry]').addEventListener('click', () => loadMonth(month))
    }
  }

  monthField.addEventListener('change', () => {
    if (!validMonth(monthField.value)) {
      monthField.value = selectedMonth
      return
    }
    selectedMonth = monthField.value
    void loadMonth(selectedMonth)
  })

  void loadMonth(selectedMonth)
  return () => loadMonth(selectedMonth)
}
