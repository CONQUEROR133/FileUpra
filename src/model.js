export const targets = [
  { key: 'turnover', label: 'Оборот', level: '100%' },
  { key: 'accessories', label: 'Аксессуары', level: '100%' },
  { key: 'services', label: 'Сервисы', level: '100%' },
  { key: 'turnover120', label: 'Оборот', level: '120%' },
]

const reportColumns = { turnover: [5, 6], accessories: [13, 14], services: [17, 18] }
const reportColumnCount = 48
const compactTotalColumnCount = reportColumnCount - 2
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

function metrics(cells, row, offset) {
  if (cells.length < 19 + offset) {
    throw new Error(`Строка ${row}. Скопируйте строку из программы целиком, включая колонки сервисов.`)
  }
  return Object.fromEntries(Object.entries(reportColumns).map(([key, [plan, fact]]) => [key, {
    plan: amount(cells[plan + offset], row, plan + offset + 1),
    fact: amount(cells[fact + offset], row, fact + offset + 1),
  }]))
}

function reportRates(cells, offset) {
  return {
    turnover: reportNumber(cells[7 + offset]),
    accessories: reportNumber(cells[15 + offset]),
    services: reportNumber(cells[19 + offset]),
  }
}

function semicolonCells(line, row) {
  const cells = []
  // Числа могут содержать десятичную запятую, поэтому разделитель CSV здесь — «;».
  const field = /\s*(?:"((?:[^"]|"")*)"\s*|([^";]*))(;|$)/y
  do {
    const match = field.exec(line)
    if (!match) throw new Error(`Строка ${row}. Проверьте разделители и кавычки в тексте отчёта.`)
    cells.push(match[1] === undefined ? match[2] : match[1].replaceAll('""', '"'))
    if (!match[3]) break
  } while (true)
  return cells
}

function clipboardCells(line, row) {
  if (line.includes('\t')) return { cells: line.split('\t').map(cleanText) }
  const trimmed = line.trim()
  if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
    const raw = trimmed.split('|').map(cleanText)
    // A raw pipe export can itself start and end with empty cells.
    const framedTotal = /^итого(?:$|\s|:)/iu.test(raw[1]) && reportNumber(raw[2]) !== null
    return raw.length === reportColumnCount && !framedTotal
      ? { plain: true, cells: raw }
      : { cells: raw.slice(1, -1) }
  }
  const semicolon = trimmed.indexOf(';')
  const pipe = trimmed.indexOf('|')
  if (semicolon >= 0 && (pipe < 0 || semicolon < pipe || trimmed.startsWith('"'))) {
    return { plain: true, cells: semicolonCells(trimmed, row).map(cleanText) }
  }
  if (pipe >= 0) return { plain: true, cells: trimmed.split('|').map(cleanText) }

  // В текстовой копии два и более обычных пробела могут разделять колонки,
  // но одиночные пробелы в ФИО и группах тысяч — часть самой ячейки.
  if (/ {2,}/.test(trimmed)) {
    return {
      plain: true,
      spaces: true,
      cells: trimmed.split(/ {2,}/).map(cell => cleanText(cell) === '—' ? '' : cleanText(cell)),
    }
  }
  return { cells: [trimmed] }
}

function headingRow(cells) {
  const labels = cells.filter(Boolean).map(label => label.toLocaleLowerCase('ru'))
  return labels.length === 0 || labels.every(label => /^:?-{3,}:?$/.test(label)) ||
    (labels[0] === 'магазин' && labels[1] === 'продавец') ||
    (labels[0] === 'персональный план' && labels[1] === 'факт продаж')
}

export function parseReport(text) {
  const employees = []
  const seen = new Set()
  let store = ''
  let totals = null
  let storeRates = null

  for (const [index, line] of text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/).entries()) {
    const { cells, plain, spaces } = clipboardCells(line, index + 1)
    const [storeCell = '', name = '', role = ''] = cells
    if (headingRow(cells)) continue

    const totalRow = /^итого(?:$|\s|:)/iu.test(storeCell || name)
    const compact = totalRow && cells.length === compactTotalColumnCount && Boolean(storeCell) &&
      reportNumber(name) !== null && (!role || reportNumber(role) !== null)
    // По сплошному тексту нельзя восстановить потерянные пустые ячейки.
    if (plain && cells.length !== reportColumnCount && !compact) {
      const blank = spaces ? 'Пустые ячейки обозначьте «—».' : 'Сохраните разделители вокруг пустых ячеек.'
      throw new Error(`Строка ${index + 1}. Для обычного текста нужны все столбцы отчёта. ${blank}`)
    }
    if (totalRow) {
      if (totals) throw new Error('Вставьте один отчёт магазина с одной строкой «Итого».')
      // При копировании из таблицы объединённая ячейка «Итого» может занимать одно поле вместо трёх.
      const legacyCompact = !plain && decimal.test(name.replace(/\s/gu, '')) && !role
      const offset = compact || legacyCompact ? -2 : 0
      totals = metrics(cells, index + 1, offset)
      storeRates = reportRates(cells, offset)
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
    employees.push({
      name, key, role, manager, metrics: metrics(cells, index + 1, 0),
      payroll: {
        plannedHours: reportNumber(cells[3]),
        coefficient: reportNumber(cells[4]),
        actual: reportRates(cells, 0),
        forecast: reportRates(cells, 1),
        hours: [28, 29, 30].map(column => reportNumber(cells[column])),
      },
    })
  }

  if (!employees.some(employee => !employee.manager)) throw new Error('Во вставке нет строк продавцов.')
  return { store, employees, totals, storeRates }
}

export function parseShift(value) {
  const text = cleanText(String(value ?? '')).toUpperCase()
  if (text === '' || text === 'О' || text === 'Б' || text === '!') return text
  const hours = Number(text.replace(',', '.'))
  if (!/^\d+(?:[.,]\d+)?$/.test(text) || !Number.isFinite(hours) || hours > 24) {
    throw new Error('Укажите часы от 0 до 24 или отметку О, Б, !.')
  }
  return hours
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
    const shiftToday = days ? typeof days[day - 1] === 'number' : null
    const remaining = days && day > 1
      ? days.slice(day - 1, monthLength).filter(value => typeof value === 'number').length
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
