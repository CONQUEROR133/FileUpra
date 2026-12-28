import assert from 'node:assert/strict'
import { test } from 'vitest'
import { detectScheduleGrid } from '../src/schedule-image-grid.js'

// Two rows, with a wide name column, a marker, day columns and a total.
function raster(days) {
  const columns = [0, 60, ...Array.from({ length: days + 1 }, (_, i) => 70 + 10 * i), 110 + 10 * days]
  const width = columns.at(-1) + 1
  const height = 41
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (y % 20 === 0 || columns.includes(x)) data.set([0, 0, 0, 255], (y * width + x) * 4)
    }
  }
  return { width, height, data }
}

test('границы сетки отделяют имена и итоги от 28–31 дней', () => {
  for (const days of [28, 29, 30, 31]) {
    const grid = detectScheduleGrid(raster(days))
    assert.equal(grid.dayCount, days)
    assert.equal(grid.rows.length, 2)
    assert.deepEqual(grid.rows[0].name, { x: 1, y: 1, width: 59, height: 19 })
    assert.equal(grid.rows[1].days.length, days)
    assert.equal(grid.rows[1].days[0].x, 71)
    assert.deepEqual(grid.rows[1].total, { x: 71 + days * 10, y: 21, width: 39, height: 19 })
  }
})

test('пустой снимок и неверное число колонок не принимаются за график', () => {
  const blank = raster(31)
  blank.data.fill(255)
  for (const image of [blank, raster(27), raster(32)]) {
    assert.throws(() => detectScheduleGrid(image), /Не удалось определить сетку/)
  }
})
