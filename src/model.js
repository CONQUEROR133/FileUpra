export const targets = [
  { key: 'turnover', label: 'Оборот', level: '100%' },
  { key: 'accessories', label: 'Аксессуары', level: '100%' },
  { key: 'services', label: 'Сервисы', level: '100%' },
  { key: 'turnover120', label: 'Оборот', level: '120%' },
]

const legacyColumns = { turnover: 5, accessories: 13, services: 17 }
const summaryColumns = { turnover: 5, base: 9, accessories: 13, services: 17 }
const detailedColumns = { ...summaryColumns, serviceWork: 21, insurance: 25 }
const receiptLabel = /^чек\s+ккм\s+/iu
const decimal = /^[+−-]?\d+(?:[,.]\d+)?$/
const storeCalendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow', dateStyle: 'short' })

export function today() {
  return storeCalendar.format(new Date())
}

export function validMonth(month) {
  return typeof month === 'string' && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)
}

export function daysInMonth(month) {
  const [year, number] = month.split('-').map(Number)
  return new Date(Date.UTC(year, number, 0)).getUTCDate()
}

export function monthProgress(date) {
  const current = new Date(`${date}T00:00:00Z`)
  const year = current.getUTCFullYear()
  const month = current.getUTCMonth()
  const start = Date.UTC(year, month, 1)
  const next = Date.UTC(year, month + 1, 1)
  const dayMs = 86_400_000
  return { elapsed: (current - start) / dayMs, remaining: (next - current) / dayMs, length: (next - start) / dayMs }
}

export function validDate(date) {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    validMonth(date.slice(0, 7)) && +date.slice(-2) >= 1 && +date.slice(-2) <= daysInMonth(date.slice(0, 7))
}

export function cleanText(text) {
  return text.trim().replace(/\s+/gu, ' ')
}

export function employeeKey(name) {
  return cleanText(name).toLocaleLowerCase('ru').replaceAll('ё', 'е')
}

function reportNumber(cell) {
  if (cell === undefined) return null
  const value = cell.trim().replace(/\s/gu, '').replace(/(?:₽|руб\.?)$/iu, '')
  if (value === '') return null

  const number = Number(value.replace(',', '.').replace('−', '-'))
  return decimal.test(value) && Number.isFinite(number) ? number : null
}

function amount(cell, row, column) {
  if (cell?.trim() === '') return null
  const number = reportNumber(cell)
  if (number === null) {
    throw new Error(`Строка ${row}, столбец ${column}. Ожидалось число в плане или факте.`)
  }
  return number
}

function metrics(cells, row, offset, columns) {
  if (cells.length < Math.max(...Object.values(columns)) + 2 + offset) {
    throw new Error(`Строка ${row}. Скопируйте строку из программы целиком, включая колонки сервисов.`)
  }
  return Object.fromEntries(Object.entries(columns).map(([key, plan]) => [key, {
    plan: amount(cells[plan + offset], row, plan + offset + 1),
    fact: amount(cells[plan + offset + 1], row, plan + offset + 2),
  }]))
}

function reportRates(cells, offset, columns) {
  return Object.fromEntries(Object.entries(columns).map(([key, plan]) => [key, reportNumber(cells[plan + offset + 2])]))
}

function clipboardCells(line) {
  const trimmed = line.trim()
  if (!line.includes('\t') && trimmed.startsWith('|')) {
    return trimmed.replace(/^\||\|$/g, '').split('|').map(cleanText)
  }
  return line.split('\t').map(cleanText)
}

function headingRow(cells) {
  const labels = cells.filter(Boolean).map(label => label.toLocaleLowerCase('ru'))
  return labels.length === 0 || labels.every(label => /^:?-{3,}:?$/.test(label)) ||
    (labels[0] === 'магазин' && labels[1] === 'продавец') ||
    (labels[0] === 'персональный план' && labels[1] === 'факт продаж')
}

function reportLayout(rows) {
  const header = rows.find(cells => cells.some((label, i) =>
    /^магазин$/iu.test(label) && /^продавец$/iu.test(cells[i + 1])))
  const receipt = rows.find(cells => receiptLabel.test(cells.find(Boolean) ?? ''))
  const firstEmployee = rows.find(cells => !headingRow(cells) && !receiptLabel.test(cells.find(Boolean) ?? ''))
  // При выделении листа целиком Excel включает пустой столбец слева от магазина.
  const first = firstEmployee?.findIndex(Boolean) ?? -1
  const anchor = header ?? receipt
  let margin = anchor?.findIndex(Boolean) ?? 0
  if (!anchor && first > 0 && firstEmployee[first + 2] && reportNumber(firstEmployee[first + 2]) === null) margin = first
  const width = (firstEmployee?.length ?? 0) - margin
  if (receipt || header?.some(label => /^страховки$/iu.test(label))) {
    return { margin, width, columns: detailedColumns, payoutColumn: 29 }
  }
  if (width === 23 || /^премия итог$/iu.test(header?.[margin + 22])) {
    return { margin, width, columns: summaryColumns, payoutColumn: 21 }
  }
  return { margin, width, columns: legacyColumns, payoutColumn: null }
}

export function parseReport(text) {
  const rows = text.split(/\r\n|\n|\r/).map(clipboardCells)
  const { margin, width, columns, payoutColumn } = reportLayout(rows)
  const employees = []
  const seen = new Set()
  let store = ''
  let totals = null
  let storeRates = null
  let storeForecast = null
  let currentEmployee = null

  for (const [index, raw] of rows.entries()) {
    const cells = raw.slice(margin)
    const [storeCell = '', name = '', role = ''] = cells
    if (headingRow(cells)) continue

    if (receiptLabel.test(storeCell)) {
      if (!currentEmployee) throw new Error(`Строка ${index + 1}. Скопируйте чек вместе со строкой сотрудника.`)
      const offset = cells.length === width - 2 ? -2 : 0 // Объединённые первые три ячейки чека.
      const facts = Object.fromEntries(Object.entries(columns).map(([key, plan]) => {
        const fact = plan + offset + 1
        return [key, amount(cells[fact], index + 1, fact + margin + 1)]
      }))
      currentEmployee.receipts.push({ label: storeCell, facts })
      continue
    }

    const totalRow = /^итого(?:$|\s|:)/iu.test(storeCell || name)
    if (totalRow) {
      if (totals) throw new Error('Вставьте один отчёт магазина с одной строкой «Итого».')
      // При копировании из таблицы объединённая ячейка «Итого» может занимать одно поле вместо трёх.
      const offset = decimal.test(name.replace(/\s/gu, '')) && !role ? -2 : 0
      totals = metrics(cells, index + 1, offset, columns)
      storeRates = reportRates(cells, offset, columns)
      storeForecast = reportRates(cells, offset + 1, columns)
      currentEmployee = null
      continue
    }

    if (!name || !role) throw new Error(`Строка ${index + 1}. Нужны ФИО и должность.`)
    if (storeCell && store && employeeKey(storeCell) !== employeeKey(store)) {
      throw new Error('Во вставке несколько магазинов. Скопируйте показатели одного магазина.')
    }
    store ||= storeCell

    const key = employeeKey(name)
    if (seen.has(key)) throw new Error(`Строка ${index + 1}. Сотрудник «${name}» встречается дважды.`)
    seen.add(key)

    const manager = /^(?:управляющ|упр(?:[.\s]|$))/iu.test(role)
    currentEmployee = {
      name, key, role, manager, metrics: metrics(cells, index + 1, 0, columns),
      ...(columns === detailedColumns && { receipts: [] }),
      payroll: {
        plannedHours: reportNumber(cells[3]),
        coefficient: reportNumber(cells[4]),
        actual: reportRates(cells, 0, columns),
        forecast: reportRates(cells, 1, columns),
        ...(columns !== legacyColumns && {
          total: reportNumber(cells[payoutColumn]), bonus: reportNumber(cells[payoutColumn + 1]),
        }),
        hours: columns === legacyColumns ? [28, 29, 30].map(column => reportNumber(cells[column])) : [],
      },
    }
    employees.push(currentEmployee)
  }

  if (!employees.some(employee => !employee.manager)) throw new Error('Во вставке нет строк продавцов.')
  return { store, employees, totals, storeRates, storeForecast }
}

export function parseShift(value) {
  const text = cleanText(String(value ?? '')).toUpperCase()
  if (text === '' || text === 'О' || text === 'Б' || text === '!') return text
  if (/^10\s*[МM]$/u.test(text)) return '10М'
  const hours = Number(text.replace(',', '.'))
  if (!/^\d+(?:[.,]\d+)?$/.test(text) || !Number.isFinite(hours) || hours > 24) {
    throw new Error('Укажите часы от 0 до 24 или отметку 10М, О, Б, !.')
  }
  return hours
}

export function shiftHours(value) {
  if (value === '10М') return 10
  return Number.isFinite(value) ? value : null
}

export function isWorkShift(value) {
  return shiftHours(value) !== null
}

function calculateTargets(metrics, remaining = 1) {
  return Object.fromEntries(targets.map(({ key }) => {
    const turnover120 = key === 'turnover120'
    const { plan, fact } = metrics[turnover120 ? 'turnover' : key]
    const value = Number.isFinite(plan) && Number.isFinite(fact)
      ? (plan * (turnover120 ? 1.2 : 1) - fact) / remaining : null
    return [key, value]
  }))
}

export function calculateGoals(report, schedule, date) {
  if (!report) return { dayOne: false, employees: [], store: null, balances: null }

  const { elapsed, remaining: remainingDays, length: monthLength } = monthProgress(date)
  const day = elapsed + 1
  const scheduleByName = new Map((schedule?.rows ?? []).map(row => [row.key, row.days]))
  const hasSavedSchedule = schedule?.revision > 0

  const employees = report.employees.filter(employee => {
    return !employee.manager && (!hasSavedSchedule || scheduleByName.has(employee.key))
  }).map(({ key, name, metrics }) => {
    const days = scheduleByName.get(key)
    const shiftToday = days ? isWorkShift(days[day - 1]) : null
    const remaining = days && day > 1
      ? days.slice(day - 1, monthLength).filter(isWorkShift).length
      : null
    const status = !days ? 'missing-schedule' : day === 1 ? 'day-one' : remaining === 0 ? 'no-shifts' : 'ready'
    return { name, shiftToday, remaining, status, values: status === 'ready' ? calculateTargets(metrics, remaining) : null }
  })

  const store = report.totals
    ? { remainingDays, values: calculateTargets(report.totals, remainingDays) }
    : null

  const balances = {
    employees: report.employees.filter(person => !person.manager).map(({ name, metrics }) => ({
      name, values: calculateTargets(metrics),
    })),
    store: report.totals ? calculateTargets(report.totals) : null,
  }
  return { dayOne: day === 1, employees, store, balances }
}
