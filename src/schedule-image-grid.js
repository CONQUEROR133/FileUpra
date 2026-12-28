// Grid lines are darker than the paper even where a coloured shift meets them.
// Keep the full pixel width of a line: resized screenshots often spread it over two pixels.
/** @typedef {{start: number, end: number}} Band */
/** @param {number[]} indices */
function bands(indices) {
  /** @type {Band[]} */
  const result = []
  for (const index of indices) {
    const last = result.at(-1)
    if (last && last.end + 1 === index) last.end = index
    else result.push({ start: index, end: index })
  }
  return result
}

/** @param {number[]} numbers */
function median(numbers) {
  const sorted = numbers.toSorted((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

/** @param {Uint8Array} ink @param {number} width @param {number} height */
function horizontalLines(ink, width, height) {
  const indices = []
  const minRun = Math.max(50, Math.ceil(width * 0.13))
  for (let y = 0; y < height; y++) {
    let start = 0
    let last = -3
    for (let x = 0; x < width; x++) {
      if (!ink[y * width + x]) continue
      if (x - last > 2) start = x
      last = x
      if (x - start + 1 >= minRun) {
        indices.push(y)
        break
      }
    }
  }
  return bands(indices)
}

/** @param {Uint8Array} ink @param {number} width @param {number} top @param {number} bottom */
function verticalLines(ink, width, top, bottom) {
  const indices = []
  for (let x = 0; x < width; x++) {
    let count = 0
    for (let y = top; y <= bottom; y++) count += ink[y * width + x]
    if (count >= (bottom - top + 1) * 0.83) indices.push(x)
  }
  return bands(indices)
}

/** @param {Band} left @param {Band} right @param {Band} top @param {Band} bottom */
function cell(left, right, top, bottom) {
  return {
    x: left.end + 1, y: top.end + 1,
    width: right.start - left.end - 1, height: bottom.start - top.end - 1,
  }
}

const invalidGrid = 'Не удалось определить сетку графика. Выберите ровный снимок всей таблицы с именами, днями и итогом часов.'

/** @param {Pick<ImageData,'data'|'width'|'height'>} image */
export function detectScheduleGrid({ width, height, data }) {
  const ink = new Uint8Array(width * height)
  for (let index = 0; index < ink.length; index++) {
    const p = index * 4
    const luminance = (data[p] * 30 + data[p + 1] * 59 + data[p + 2] * 11) / 100
    ink[index] = data[p + 3] > 128 && luminance < 209 ? 1 : 0
  }
  const lines = horizontalLines(ink, width, height)
  if (lines.length < 2) throw new Error(invalidGrid)
  const columns = verticalLines(ink, width, lines[0].start, lines[lines.length - 1].end)
  // The leftmost border may coincide with the edge of the screenshot.
  if (columns.length && columns[0].start > width * 0.06) columns.unshift({ start: -1, end: -1 })
  const gaps = columns.slice(1).map((right, i) => right.start - columns[i].start)
  const dayWidth = median(gaps)
  const nameColumn = gaps.findIndex((gap, i) =>
    gap > dayWidth * 3 && gaps[i + 1] <= dayWidth * 1.8 && gaps[i + 2] <= dayWidth * 1.4)
  if (nameColumn < 0 || dayWidth < 6) throw new Error(invalidGrid)
  // The narrow column between the names and day 1 contains the plan/actual row marker.
  const firstDay = nameColumn + 2
  let endOfDays = firstDay
  while (Math.abs(gaps[endOfDays] - dayWidth) <= dayWidth * 0.3) endOfDays++
  const dayCount = endOfDays - firstDay
  if (dayCount < 28 || dayCount > 31 || !columns[endOfDays + 1]) throw new Error(invalidGrid)

  const nameLeft = columns[nameColumn]
  const nameRight = columns[nameColumn + 1]
  const rowHeight = median(lines.slice(1).map((bottom, i) => bottom.start - lines[i].start))
  const rows = []
  for (let i = 1; i < lines.length; i++) {
    const top = lines[i - 1]
    const bottom = lines[i]
    // The title is taller than a shift row. The total below the staff has a merged name cell.
    const gap = bottom.start - top.start
    if (gap < rowHeight * 0.72 || gap > rowHeight * 1.35) continue
    /** @param {Band} line */
    const boundaryUnderName = line => {
      let dark = 0
      for (let x = nameLeft.end + 1; x < nameRight.start; x++) dark += ink[line.end * width + x]
      return dark >= (nameRight.start - nameLeft.end - 1) * 0.7
    }
    if (!boundaryUnderName(top) || !boundaryUnderName(bottom)) continue
    rows.push({
      name: cell(nameLeft, nameRight, top, bottom),
      days: Array.from({ length: dayCount }, (_, day) =>
        cell(columns[firstDay + day], columns[firstDay + day + 1], top, bottom)),
      total: cell(columns[endOfDays], columns[endOfDays + 1], top, bottom),
    })
  }
  if (!rows.length) throw new Error(invalidGrid)
  return { dayCount, rows }
}
