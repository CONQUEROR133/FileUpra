import { cleanText, daysInMonth, employeeKey, parseShift, shiftHours } from './model.js'
import { escapeHtml } from './view-utils.js'
import { detectScheduleGrid } from './schedule-image-grid.js'
import { readScheduleShift } from './schedule-image-shift.js'
import { readScheduleLabels } from './schedule-image-names.js'

const monthFormat = new Intl.DateTimeFormat('ru', { month: 'long', year: 'numeric', timeZone: 'UTC' })

// Исправляем имя по списку магазина только при одном близком совпадении.
function knownName(text, names) {
  const key = employeeKey(text)
  const exact = names.find(name => employeeKey(name) === key)
  if (exact || key.length < 8) return exact || text
  const matches = names.filter(name => {
    const candidate = employeeKey(name)
    if (Math.abs(candidate.length - key.length) > 2) return false
    let distances = Array.from({ length: key.length + 1 }, (_, i) => i)
    for (const letter of candidate) {
      const next = [distances[0] + 1]
      for (let i = 0; i < key.length; i++) {
        next.push(Math.min(next[i] + 1, distances[i + 1] + 1, distances[i] + Number(letter !== key[i])))
      }
      distances = next
    }
    return distances[key.length] <= 2
  })
  return matches.length === 1 ? matches[0] : text
}

function showTable(rows, names, dayCount) {
  const header = Array.from({ length: dayCount }, (_, i) => `<th scope="col">${i + 1}</th>`).join('')
  return `<datalist id="image-roster">${names.map(name => `<option value="${escapeHtml(name)}"></option>`).join('')}</datalist>
    <div class="table-wrap image-table-wrap" tabindex="0" role="region" aria-label="Распознанные смены"><table class="data-table schedule-table image-review-table">
      <thead><tr><th scope="col" class="schedule-person">Сотрудник</th><th scope="col">Часов</th><th scope="col">На снимке</th>${header}</tr></thead>
      <tbody>${rows.map((row, i) => `<tr data-image-row="${i}">
        <td class="schedule-person"><label class="image-name"><input type="checkbox" data-include aria-label="Включить строку ${i + 1}" ${row.include ? 'checked' : ''}>
        <input data-name list="image-roster" aria-label="ФИО, строка ${i + 1}" placeholder="Введите ФИО" value="${escapeHtml(row.name)}"></label></td>
        <td data-hours></td><td>${row.totalHours ?? '—'}</td>
        ${row.days.map((value, j) => `<td><input data-shift="${j}" class="shift-input" aria-label="Строка ${i + 1}, день ${j + 1}" value="${escapeHtml(value)}"></td>`).join('')}
      </tr>`).join('')}</tbody></table></div>`
}

function checkRows(form, status) {
  const rows = []
  const keys = new Set()
  let invalid = 0
  let mismatches = 0
  let total = 0
  for (const tr of form.querySelectorAll('[data-image-row]')) {
    const include = tr.querySelector('[data-include]').checked
    const field = tr.querySelector('[data-name]')
    const name = cleanText(field.value)
    const key = employeeKey(name)
    const badName = include && (!key || keys.has(key))
    field.setAttribute('aria-invalid', String(badName))
    if (badName) invalid++
    if (include) keys.add(key)
    let hours = 0
    let unknown = false
    const days = []
    for (const cell of tr.querySelectorAll('[data-shift]')) {
      try {
        const value = parseShift(cell.value)
        days.push(value)
        hours += shiftHours(value) ?? 0
        cell.removeAttribute('aria-invalid')
      } catch {
        unknown = true
        if (include) invalid++
        cell.setAttribute('aria-invalid', String(include))
      }
    }
    const output = tr.querySelector('[data-hours]')
    output.textContent = unknown ? '—' : hours.toLocaleString('ru')
    const original = tr.cells[2].textContent
    const mismatch = include && !unknown && original !== '—' && Math.abs(Number(original) - hours) > 0.001
    output.classList.toggle('hours-mismatch', mismatch)
    if (mismatch) mismatches++
    if (include) {
      total += hours
      rows.push({ name, days })
    }
  }
  status.textContent = invalid ? `Проверьте выделенные поля: ${invalid}. Для выходного очистите ячейку.`
    : `Выбрано строк: ${rows.length}. Часов: ${total.toLocaleString('ru')}.` +
      (mismatches ? ` Итог часов отличается от скриншота в строках: ${mismatches}. Сверьте смены перед переносом.` : '')
  form.querySelector('[data-apply]').disabled = invalid > 0 || !rows.length
  return rows
}

export async function reviewScheduleImage(file, month, names) {
  const dialog = document.createElement('dialog')
  dialog.className = 'reset-dialog image-dialog'
  dialog.setAttribute('aria-labelledby', 'image-title')
  const monthLabel = monthFormat.format(new Date(`${month}-01T00:00:00Z`))
  dialog.innerHTML = `<form>
    <h2 id="image-title">График со скриншота · ${monthLabel}</h2>
    <p data-preview-help>Распознаём сотрудников и смены…</p>
    <details><summary>Исходный скриншот</summary><div class="table-wrap"><img alt="Загруженный график смен"></div></details>
    <div data-review></div><p role="status" data-image-status></p>
    <div class="reset-actions"><button type="button" class="button" data-cancel>Закрыть</button>
    <button class="button button-primary" data-apply disabled>Перенести в график</button></div>
    </form>`
  document.body.append(dialog)
  const form = dialog.querySelector('form')
  const status = form.querySelector('[data-image-status]')
  const help = form.querySelector('[data-preview-help]')
  const image = form.querySelector('img')
  const url = URL.createObjectURL(file)
  const controller = new AbortController()
  let result = null
  const closed = new Promise(resolve => dialog.addEventListener('close', () => {
    controller.abort()
    URL.revokeObjectURL(url)
    dialog.remove()
    resolve(result)
  }, { once: true }))
  form.querySelector('[data-cancel]').onclick = () => dialog.close()
  form.onsubmit = event => {
    event.preventDefault()
    if (form.querySelector('[data-apply]').disabled) return
    result = checkRows(form, status)
    dialog.close()
  }
  image.src = url
  dialog.showModal()

  async function recognize() {
    await image.decode()
    if (!dialog.open) return
    const scale = Math.min(1, 3500 / image.naturalWidth, 3500 / image.naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(image.naturalWidth * scale)
    canvas.height = Math.round(image.naturalHeight * scale)
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const grid = detectScheduleGrid(pixels)
    if (grid.dayCount !== daysInMonth(month)) {
      throw new Error(`На снимке дней: ${grid.dayCount}, в выбранном месяце: ${daysInMonth(month)}. Выберите месяц графика и загрузите снимок ещё раз.`)
    }
    const labels = await readScheduleLabels(canvas, grid.rows, fraction => {
      if (dialog.open) status.textContent = `Читаем подписи: ${Math.round(fraction * 100)}%.`
    }, controller.signal)
    if (!dialog.open) return
    const rows = grid.rows.map((row, index) => {
      const days = row.days.map(bounds => {
        const shift = readScheduleShift(pixels, bounds)
        if (!shift.confident || shift.value === null) return '?'
        return /^10[МM]$/iu.test(shift.label ?? '') ? '10М' : shift.value
      })
      const name = knownName(labels[index]?.name ?? '', names)
      const totalHours = labels[index]?.totalHours
      const include = !(/^подмена$/iu.test(name) && days.every(day => day === ''))
      return { name, totalHours: Number.isFinite(totalHours) ? totalHours : null, days, include }
    })
    help.textContent = 'Сверьте ФИО и смены. Для выбранных сотрудников будут заполнены все дни месяца. Поля можно исправить прямо здесь.'
    form.querySelector('[data-review]').innerHTML = showTable(rows, names, grid.dayCount)
    form.oninput = () => checkRows(form, status)
    checkRows(form, status)
  }
  void recognize().catch(error => {
    if (!dialog.open) return
    help.textContent = 'Не удалось прочитать график.'
    status.textContent = error.name === 'EncodingError' ? 'Выберите изображение в формате PNG, JPEG или WebP.' : error.message
  })
  return closed
}
