import assert from 'node:assert/strict'
import { test } from 'vitest'
import { readScheduleShift } from '../src/schedule-image-shift.js'

function readCell(rows, background = [255, 255, 255], foreground = [20, 20, 20]) {
  const width = 24, height = 16
  const data = new Uint8ClampedArray(width * height * 4)
  const left = Math.floor((width - (rows[0]?.length ?? 0)) / 2)
  const top = Math.floor((height - rows.length) / 2)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const color = rows[y - top]?.[x - left] === '#' ? foreground : background
      data.set([...color, 255], (y * width + x) * 4)
    }
  }
  return readScheduleShift({ data, width, height }, { x: 0, y: 0, width, height })
}

test('читает часы по форме и отличает красную отметку от пустого дня', () => {
  assert.equal(readCell(['.###.', '#...#', '#...#', '.###.', '.###.', '#...#', '#...#', '.###.'], [85, 110, 195]).value, 8)
  assert.equal(readCell(['#', '#', '#', '#', '#', '.', '#'], undefined, [190, 50, 50]).value, '!')
  assert.deepEqual(readCell([]), { value: '', label: '', confident: true })
})

test('неизвестную цифру и пустую закрашенную ячейку отправляет на проверку', () => {
  assert.equal(readCell(['.###.', '#...#', '#...#', '.####', '....#', '....#', '#...#', '.###.'], [85, 110, 195]).confident, false)
  assert.equal(readCell([], [150, 230, 160]).confident, false)
})
