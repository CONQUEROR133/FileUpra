import { cleanText, daysInMonth, employeeKey, parseShift, shiftHours, today, validMonth } from './model.js'
import { reviewScheduleImage } from './schedule-image-review.js'
import { validSchedule } from './schedule-response.js'
import { escapeHtml, closeIcon } from './view-utils.js'
import './schedule.css'

/** @typedef {{key: string, name: string}} Employee */
/** @typedef {Employee & {days: (string|number|null)[]}} ShiftRow */
/** @typedef {{month: string, revision: number, rows: ShiftRow[], roster: Employee[], reportDate: string|null,
 * conflict?: boolean, readFailed?: boolean, saving?: boolean}} Schedule */
/** @type {Map<string, Schedule>} */
const drafts = new Map()
const weekdayFormat = new Intl.DateTimeFormat('ru-RU', { weekday: 'short', timeZone: 'UTC' })
const dateFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeZone: 'UTC' })
const monthFormat = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const hoursFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 12 })
let selectedMonth = today().slice(0, 7)

/** @param {string} month */
function dateColumns(month) {
  const [year, monthNumber] = month.split('-').map(Number)
  return Array.from({ length: daysInMonth(month) }, (_, index) => {
    const day = index + 1
    const date = new Date(Date.UTC(year, monthNumber - 1, day))
    const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6
    return { day, weekday: weekdayFormat.format(date), weekend }
  })
}

/** @param {ShiftRow['days']} days */
function shiftTotals(days) {
  let shifts = 0
  let hours = 0
  for (const day of days) {
    try {
      const value = shiftHours(parseShift(day))
      if (value > 0) {
        shifts += 1
        hours += value
      }
    } catch {
      return { shifts: '—', hours: '—' }
    }
  }
  return { shifts, hours: hoursFormat.format(hours) }
}

/** @param {ShiftRow[]} rows @param {string} month */
function renderTable(rows, month) {
  const columns = dateColumns(month)
  const date = today()
  const current = month === date.slice(0,7) ? Number(date.slice(-2)) : null
  return `
    <div class="table-wrap" tabindex="0" role="region" aria-label="Таблица графика смен">
      <table class="data-table schedule-table" style="--days:${columns.length}">
        <thead>
          <tr>
            <th scope="col" class="schedule-person">Сотрудник</th>
            ${columns.map(({ day, weekday, weekend }) => `
              <th scope="col"${day===current?' aria-current="date"':''} class="schedule-day${day === current ? ' current-day' : ''}${weekend ? ' is-weekend' : ''}"><span>${day}</span><small>${weekday}</small></th>
            `).join('')}
          </tr>
        </thead>
        <tbody>
          ${rows.map((row, index) => {
            const total = shiftTotals(row.days)
            return `
              <tr>
                <th scope="row" class="schedule-person">
                  <div class="schedule-person-entry">
                    <div><span>${escapeHtml(row.name)}</span>
                      <small>Смен\u00a0<span data-total="shifts">${total.shifts}</span> · <span data-total="hours">${total.hours}</span>\u00a0ч</small>
                    </div>
                    <button type="button" class="icon-button schedule-remove" data-remove="${index}" title="Убрать из графика" aria-label="Убрать ${escapeHtml(row.name)} из графика">${closeIcon}</button>
                  </div>
                </th>
                ${columns.map(({ day, weekend }) => `
                  <td class="schedule-day${day === current ? ' current-day' : ''}${weekend ? ' is-weekend' : ''}">
                    <input class="shift-input" data-row="${index}" data-day="${day - 1}" type="text" autocomplete="off"
                      spellcheck="false" enterkeyhint="next" aria-label="${escapeHtml(row.name)}, ${day} число"
                      value="${escapeHtml(String(row.days[day - 1] ?? '').replace('.', ','))}">
                  </td>
                `).join('')}
              </tr>
            `
          }).join('')}
        </tbody>
      </table>
    </div>
  `
}

export function renderSchedule(screen, { api }) {
  screen.innerHTML = `
    <header class="screen-head">
      <h1 class="section-heading" id="schedule-section-title">График смен</h1>
      <label class="month-picker field">
        <span class="visually-hidden">Месяц</span>
        <input type="month" value="${selectedMonth}" placeholder="ГГГГ-ММ" data-month>
      </label>
    </header>
    <p id="schedule-month-note" class="status status-error" role="status" aria-atomic="true"></p>
    <section class="panel" aria-label="Сотрудники и смены">
      <div class="schedule-editor" data-editor></div>
    </section>
    <dialog class="reset-dialog" aria-labelledby="reset-title" aria-describedby="reset-description">
      <form method="dialog">
        <h2 id="reset-title">Сбросить график?</h2>
        <p id="reset-description" data-reset-description></p>
        <div class="reset-actions">
          <button class="button" value="cancel" autofocus>Отмена</button>
          <button class="button button-danger" value="reset">Сбросить</button>
        </div>
      </form>
    </dialog>
  `

  const monthField = screen.querySelector('[data-month]')
  const monthNote = screen.querySelector('#schedule-month-note')
  const editor = screen.querySelector('[data-editor]')
  const resetDialog = screen.querySelector('dialog')
  const pendingWrites = new Map()
  const conflictMessage = 'График изменён в другом окне. Перед сохранением загрузите версию с сервера.'
  const discardLabel = 'Отбросить черновик и загрузить график'
  let requestId = 0
  /** @type {Schedule|null} */
  let schedule = null
  /** @type {Schedule|undefined} */
  let scheduleToReset

  // Keep the focused day visible when the name column sticks or the viewport narrows.
  function centerDay(table, cell) {
    if (!cell || table.scrollWidth <= table.clientWidth) return
    const name = table.querySelector('thead .schedule-person')
    const days = Math.floor((table.clientWidth - name.offsetWidth) / cell.offsetWidth)
    table.scrollLeft = cell.offsetLeft - name.offsetWidth - Math.floor(days / 2) * cell.offsetWidth
  }
  let lastWidth = 0
  const resize = new ResizeObserver(([entry]) => {
    const table = entry.target
    const width = entry.contentRect.width
    if (width && lastWidth && width !== lastWidth) {
      const active = table.querySelector('.shift-input:focus')?.parentElement
      centerDay(table, active ?? table.querySelector('thead .current-day'))
    }
    lastWidth = width
  })

  /** @param {string} message */
  function setStatus(message, state = '') {
    const line = editor.querySelector('[data-status]')
    if (!line) return
    line.textContent = message
    line.dataset.state = state
  }

  function markDraft() {
    if (!schedule) return
    drafts.set(schedule.month, schedule)
    if (schedule.conflict) {
      editor.querySelector('[data-reload]').textContent = discardLabel
      setStatus(conflictMessage, 'error')
      return
    }
    editor.querySelector('[data-save]').disabled = false
    setStatus('Есть несохранённые изменения.')
  }

  function renderEditor(message = '', variant = '') {
    if (!schedule) return
    const month = schedule.month
    resize.disconnect()
    const scrollLeft = editor.querySelector('.table-wrap')?.scrollLeft
    const showTools = editor.querySelector('[data-schedule-tools]')?.open || !schedule.rows.length
    const keys = new Set(schedule.rows.map(row => row.key))
    const available = schedule.roster.filter(row => !keys.has(row.key))
    const reportDate = schedule.reportDate ? dateFormat.format(new Date(schedule.reportDate)) : ''
    const hasDraft = drafts.get(schedule.month) === schedule
    const conflict = schedule.conflict
    editor.innerHTML = `
      <details class="extra" data-schedule-tools ${showTools ? 'open' : ''}>
        <summary>Сотрудники и импорт<span>В графике · ${schedule.rows.length}</span></summary>
        <div class="schedule-toolbar">
          <form class="schedule-add" data-add>
            <label class="field"><span class="visually-hidden">ФИО сотрудника</span>
              <input name="name" type="text" autocomplete="off" placeholder="ФИО сотрудника" required>
            </label>
            <button type="submit" class="button">Добавить</button>
          </form>
          <button type="button" class="button" data-roster${available.length ? '' : ' disabled'}>
            Добавить из отчёта${available.length ? ` (${available.length})` : ''}
          </button>
          <button type="button" class="button" data-import-image>Загрузить скриншот</button>
          <input type="file" accept="image/png,image/jpeg,image/webp" data-image-file hidden>
          <button type="button" class="button button-danger schedule-reset" data-reset${!conflict && (schedule.rows.length || hasDraft) ? '' : ' disabled'}>Сбросить график</button>
        </div>
        <p class="schedule-help">${reportDate ? `Список из отчёта за ${reportDate}. ` : ''}Скриншот можно вставить через Ctrl+V.</p>
      </details>
      ${schedule.rows.length ? renderTable(schedule.rows, schedule.month) : `
        <div class="empty-state">
          <h2>График пока пуст</h2>
          <p>Добавьте сотрудников, чтобы заполнить смены.</p>
        </div>
      `}
      <div class="schedule-footer">
        <p class="schedule-help">Укажите часы. Для выходного оставьте поле пустым или введите «О».</p>
        <button type="button" class="button button-primary" data-save${hasDraft && !conflict ? '' : ' disabled'}>Сохранить график</button>
        ${schedule.readFailed && !conflict ? '<button type="button" class="button" data-retry>Повторить загрузку</button>' : ''}
        <button type="button" class="button" data-reload${conflict ? '' : ' hidden'}>${hasDraft ? discardLabel : 'Загрузить график с сервера'}</button>
        <p class="status" role="status" data-status></p>
      </div>
    `
    const table = editor.querySelector('.table-wrap')
    if (table) {
      if (scrollLeft != null) table.scrollLeft = scrollLeft
      else centerDay(table, table.querySelector('thead .current-day'))
      lastWidth = table.clientWidth
      resize.observe(table)
    }
    if (conflict && variant !== 'error') setStatus(conflictMessage, 'error')
    else setStatus(message || (hasDraft ? 'Есть несохранённые изменения.' : ''), variant)

    editor.querySelector('[data-add]').addEventListener('submit', event => {
      event.preventDefault()
      const name = cleanText(event.currentTarget.elements.name.value)
      if (!name) {
        setStatus('Укажите ФИО сотрудника.', 'error')
        return
      }
      const key = employeeKey(name)
      if (!schedule) return
      if (schedule.rows.some(row => row.key === key)) {
        setStatus('Этот сотрудник уже есть в графике.', 'error')
        return
      }
      addRows([{ key, name }])
    })

    editor.querySelector('[data-roster]').addEventListener('click', () => addRows(available))
    const fileInput = editor.querySelector('[data-image-file]')
    editor.querySelector('[data-import-image]').addEventListener('click', () => fileInput.click())
    fileInput.addEventListener('change', () => {
      const file = fileInput.files[0]
      fileInput.value = ''
      if (file) void importImage(file)
    })
    editor.querySelector('[data-save]').addEventListener('click', saveSchedule)
    editor.querySelector('[data-retry]')?.addEventListener('click', () => loadMonth(month))
    editor.querySelector('[data-reset]').addEventListener('click', () => {
      if (!schedule) return
      scheduleToReset = schedule
      const month = monthFormat.format(new Date(`${schedule.month}-01T00:00:00Z`))
      resetDialog.querySelector('[data-reset-description]').textContent = `Все сотрудники и смены за ${month} будут удалены из графика.`
      resetDialog.returnValue = 'cancel'
      resetDialog.showModal()
    })
    editor.querySelector('[data-reload]').addEventListener('click', () => {
      void loadMonth(month, { replaceDraft: true })
    })

    for (const button of editor.querySelectorAll('[data-remove]')) {
      button.addEventListener('click', () => {
        if (!schedule) return
        const index = Number(button.dataset.remove)
        schedule.rows.splice(index, 1)
        markDraft()
        renderEditor('Строка убрана. Нажмите «Сохранить график», чтобы применить изменение.')
        const next = editor.querySelector(`[data-remove="${Math.min(index, schedule.rows.length - 1)}"]`) || editor.querySelector('[data-save]')
        next.focus({ preventScroll: true })
      })
    }
  }

  let importing = false
  async function importImage(file) {
    if (importing || !schedule || schedule.saving) return
    const state = schedule
    importing = true
    try {
      const names = [...new Set([...state.rows, ...state.roster].map(row => row.name))]
      const rows = await reviewScheduleImage(file, state.month, names)
      if (!rows || state !== schedule || state.saving) return
      const imported = new Map(rows.map(row => [employeeKey(row.name), row]))
      state.rows = state.rows.map(row => {
        const update = imported.get(row.key)
        if (!update) return row
        imported.delete(row.key)
        return { ...row, days: update.days }
      })
      for (const [key, row] of imported) state.rows.push({ ...row, key })
      markDraft()
      renderEditor(`Из скриншота перенесено строк: ${rows.length}. Нажмите «Сохранить график», чтобы применить изменения.`)
    } finally { importing = false }
  }

  document.addEventListener('paste', event => {
    if (screen.hidden || document.querySelector('dialog[open]') || !schedule || schedule.saving) return
    const item = Array.from(event.clipboardData?.items ?? []).find(item => item.type.startsWith('image/'))
    const file = item?.getAsFile()
    if (file) {
      event.preventDefault()
      void importImage(file)
    }
  })

  resetDialog.addEventListener('close', () => {
    const state = scheduleToReset
    scheduleToReset = undefined
    if (resetDialog.returnValue !== 'reset') return
    if (!state || schedule !== state) {
      setStatus('График обновился. Проверьте его перед сбросом.', 'error')
      return
    }
    void persistSchedule(state, [], true)
  })

  /** @param {Employee[]} rows */
  function addRows(rows) {
    if (!schedule) return
    const length = daysInMonth(schedule.month)
    schedule.rows.push(...rows.map(({ key, name }) => ({ key, name, days: Array(length).fill('') })))
    markDraft()
    renderEditor()
    editor.querySelector('[data-add] input').focus()
  }

  editor.addEventListener('input', event => {
    const input = event.target
    if (!schedule || !input.matches('.shift-input')) return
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
    if (!state || state.saving || state.conflict) return
    const rows = []
    for (const [index, row] of state.rows.entries()) {
      const days = []
      for (const [day, value] of row.days.entries()) {
        try {
          days.push(parseShift(value))
        } catch (error) {
          const reason = error instanceof Error ? error.message : 'Проверьте смену.'
          setStatus(`${row.name}, ${day + 1} число. ${reason}`, 'error')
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

  /** @param {Schedule} state @param {Pick<ShiftRow, 'name'|'days'>[]} rows */
  async function persistSchedule(state, rows, resetting = false) {
    if (state.saving || state.conflict) return
    state.saving = true
    const controls = [monthField, ...editor.querySelectorAll('button:not([disabled]), input:not([disabled])')]
    controls.forEach(control => { control.disabled = true })
    setStatus(resetting ? 'Сбрасываем график…' : 'Сохраняем график…')
    try {
      const write = api('/schedule', {
        method: 'PUT',
        data: { month: state.month, revision: state.revision, rows },
      })
      pendingWrites.set(state.month, write)
      const saved = await write
      if (!validSchedule(saved, daysInMonth(state.month)) || saved.revision !== state.revision + 1) {
        throw new Error('Сервер не подтвердил версию графика. Откройте месяц заново и проверьте данные.')
      }
      state.revision = saved.revision
      state.rows = saved.rows
      state.readFailed = false
      drafts.delete(state.month)
      if (schedule === state) renderEditor(resetting ? 'График сброшен.' : 'График сохранён.', 'success')
    } catch (error) {
      if (error instanceof Error && 'status' in error && error.status === 409) state.conflict = true
      if (schedule !== state) return
      if (state.conflict) renderEditor()
      else setStatus(error instanceof Error ? error.message : 'Не удалось сохранить график.', 'error')
    } finally {
      state.saving = false
      pendingWrites.delete(state.month)
      controls.forEach(control => { control.disabled = false })
    }
  }

  /** @param {string} month */
  async function loadMonth(month, { replaceDraft = false } = {}) {
    const request = ++requestId
    schedule = null
    resize.disconnect()
    editor.innerHTML = '<p class="status" role="status">Загружаем график…</p>'
    try {
      const pendingWrite = pendingWrites.get(month)
      if (pendingWrite) await pendingWrite.catch(() => {})
      if (request !== requestId) return
      const data = await api(`/manage?month=${month}`)
      if (request !== requestId) return
      if (!Array.isArray(data?.roster) || !validSchedule(data.schedule, daysInMonth(month))) {
        throw new Error('Не удалось прочитать график. Повторите загрузку.')
      }
      const draft = replaceDraft ? null : drafts.get(month)
      schedule = draft
        ? Object.assign(draft, {
            roster: data.roster, reportDate: data.reportDate, readFailed: false,
            conflict: draft.revision !== data.schedule.revision,
          })
        : { month, rows: data.schedule.rows, revision: data.schedule.revision, roster: data.roster, reportDate: data.reportDate }
      renderEditor()
      // Discard only after the current request has actually replaced the editor.
      if (replaceDraft) drafts.delete(month)
    } catch (error) {
      if (request !== requestId) return
      const message = error instanceof Error ? error.message : 'Не удалось получить график.'
      const draft = drafts.get(month)
      if (draft) {
        schedule = draft
        draft.readFailed = true
        renderEditor(`${message} Черновик остался в этой вкладке.`, 'error')
        return
      }
      editor.innerHTML = `
        <div class="empty-state">
          <p class="status" role="status" data-state="error">${escapeHtml(message)}</p>
          <button type="button" class="button" data-retry>Повторить</button>
        </div>
      `
      editor.querySelector('[data-retry]').addEventListener('click', () => loadMonth(month))
    }
  }

  function clearMonthNote() {
    monthField.removeAttribute('aria-describedby')
    monthNote.textContent = ''
  }

  monthField.addEventListener('input', clearMonthNote)
  monthField.addEventListener('change', () => {
    if (!validMonth(monthField.value)) {
      monthField.value = selectedMonth
      const help = monthField.type === 'text' ? 'Введите месяц в формате ГГГГ-ММ.' : 'Выберите месяц и год.'
      monthNote.textContent = `${help} Выбран прежний месяц — ${selectedMonth}.`
      monthField.setAttribute('aria-describedby', monthNote.id)
      return
    }
    clearMonthNote()
    selectedMonth = monthField.value
    void loadMonth(selectedMonth)
  })

  return () => loadMonth(selectedMonth)
}
