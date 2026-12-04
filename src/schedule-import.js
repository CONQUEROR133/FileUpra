import { cleanText, daysInMonth, employeeKey, parseShift, validMonth } from './model.js'

const middle = (items) => items.toSorted((a, b) => a - b)[Math.floor(items.length / 2)]

export function wordsFromTsv(tsv) {
  return String(tsv ?? '').split(/\r?\n/).flatMap(line => {
    const [level, , , , , , left, top, width, height, confidence, ...rest] = line.split('\t')
    const bounds = [left, top, width, height, confidence].map(Number)
    const text = cleanText(rest.join(' '))
    if (level !== '5' || !text || !bounds.every(Number.isFinite) || bounds[2] <= 0 || bounds[3] <= 0) return []
    return [{ text, left: bounds[0], top: bounds[1], width: bounds[2], height: bounds[3], confidence: bounds[4] }]
  })
}

function wordRows(words) {
  const rows = []
  const tolerance = 0.6 * (middle(words.map(({ height }) => height)) || 1)
  for (const word of words.map(w => ({ ...w, x: w.left + w.width / 2, y: w.top + w.height / 2 })).sort((a, b) => a.y - b.y)) {
    const row = rows.at(-1)
    if (row && word.y - row.y <= tolerance) {
      row.words.push(word)
      row.y = middle(row.words.map(w => w.y))
    } else rows.push({ y: word.y, words: [word] })
  }
  return rows.map(({ words }) => words.sort((a, b) => a.x - b.x))
}

function dateHeaders(row, totalDays) {
  const numbers = row.filter(w => /^\d+$/.test(w.text))
  for (const [i, first] of numbers.entries()) {
    if (!first.text.startsWith('1') && first.text !== '01') continue
    let day = 1
    const groups = []
    // OCR layout engines sometimes join adjacent cells ("2" and "3" become
    // "23"). Recover only when every digit of the entire calendar is present.
    for (const word of numbers.slice(i)) {
      if (day > totalDays) break
      let digits = word.text
      let count = 0
      while (digits && day <= totalDays) {
        const label = String(day)
        const padded = label.padStart(2, '0')
        if (digits.startsWith(padded)) digits = digits.slice(padded.length)
        else if (digits.startsWith(label)) digits = digits.slice(label.length)
        else break
        day++
        count++
      }
      if (digits || !count) break
      groups.push({ word, count })
    }
    if (day <= totalDays || groups.reduce((sum, item) => sum + item.count, 0) !== totalDays) continue
    const gaps = groups.slice(1).map(({ word, count }, j) =>
      (word.x - groups[j].word.x) / ((count + groups[j].count) / 2))
    const step = middle(gaps)
    if (!step || gaps.some(gap => gap < step * .65 || gap > step * 1.35)) continue
    if (groups.some(({ word, count }) => count > 1 &&
        (word.width < (count - 1) * step * .75 || word.width > (count + .2) * step))) continue
    const columns = groups.flatMap(({ word, count }) => Array.from({ length: count },
      (_, j) => ({ ...word, x: word.x + (j - (count - 1) / 2) * step })))
    const following = numbers[i + groups.length]
    if (following && +following.text === totalDays + 1 && following.x - columns.at(-1).x < step * 1.55) continue
    return { columns, step }
  }
}

function shiftToken(text) {
  return text.replace(/^[OoОо]$/u, 'О').replace(/^[BbБб]$/u, 'Б')
}

export function parseScheduleWords(words, month) {
  if (!validMonth(month)) throw new Error('Сначала выберите месяц графика.')
  const rows = wordRows(words)
  const headers = rows.map((row, i) => ({ index: i, header: dateHeaders(row, daysInMonth(month)) })).filter(x => x.header)
  if (headers.length !== 1) throw new Error('Не нашёл одну полную строку с числами месяца. Пришлите чёткий скриншот всей таблицы с номерами дней и ФИО.')
  const { index, header: { columns, step } } = headers[0]
  const firstDay = columns[0].x - step / 2
  const lastDay = columns.at(-1).x + step / 2
  const candidates = []
  const names = new Set()
  let skipped = 0
  for (const row of rows.slice(index + 1)) {
    const nameWords = row.filter(w => w.x < firstDay).filter((w, i) => i !== 0 || !/^\d+[.)]?$/.test(w.text))
    const name = cleanText(nameWords.map(w => w.text).join(' '))
    if (/^(?:итого|всего|total)(?:\b|\s|:|$)/iu.test(name)) break
    if (!/\p{L}{2,}/u.test(name) || name.length > 100) continue
    const occupied = new Map()
    for (const word of row) {
      if (word.x < firstDay || word.x >= lastDay) continue
      const day = columns.reduce((closest, col, j) => Math.abs(col.x - word.x) < Math.abs(columns[closest].x - word.x) ? j : closest, 0)
      if (!occupied.has(day)) occupied.set(day, [])
      occupied.get(day).push(word)
    }
    const shifts = []
    for (const [day, tokens] of occupied) {
      if (tokens.length === 1 && /^[-–—−.]$/.test(tokens[0].text)) continue
      try {
        if (tokens.length !== 1 || tokens[0].confidence < 45 || Math.abs(tokens[0].x - columns[day].x) > step * .36) throw new Error()
        shifts.push({ day, value: parseShift(shiftToken(tokens[0].text)) })
      } catch {
        skipped++
      }
    }
    if (!shifts.length) continue
    const key = employeeKey(name)
    if (names.has(key)) throw new Error('На скриншоте распознаны одинаковые имена в разных строках. Обрежьте скриншот до одной таблицы.')
    names.add(key)
    candidates.push({ name, key, shifts })
  }
  if (!candidates.length) throw new Error('Не удалось уверенно прочитать строки со сменами. Попробуйте более чёткий скриншот, где видны ФИО и часы.')
  return { candidates, skipped }
}

export function planScheduleImport(currentRows, candidates, month, overwrite = false) {
  const rows = currentRows.map(row => ({ ...row, days: [...row.days] }))
  const byName = new Map(rows.map(row => [employeeKey(row.name), row]))
  let applied = 0
  let conflicts = 0
  let added = 0
  for (const candidate of candidates) {
    const key = employeeKey(candidate.name)
    let row = byName.get(key)
    if (!row) {
      row = { name: candidate.name, key, days: Array(daysInMonth(month)).fill('') }
      rows.push(row)
      byName.set(key, row)
      added++
    }
    for (const { day, value } of candidate.shifts) {
      const current = row.days[day]
      let same = false
      try { same = parseShift(current) === value } catch { /* Treat invalid draft input as a conflict. */ }
      if (same) continue
      if (String(current ?? '').trim()) {
        conflicts++
        if (!overwrite) continue
      }
      row.days[day] = value
      applied++
    }
  }
  return { rows, applied, conflicts, added }
}
