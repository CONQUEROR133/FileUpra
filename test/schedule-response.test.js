import assert from 'node:assert/strict'
import { test } from 'vitest'
import { validSchedule } from '../src/schedule-response.js'

const row = { name: 'Смена', key: 'смена', days: ['10М', 8, ...Array(27).fill('')] }

test('пустой график, сброс и полный високосный февраль могут заменить черновик', () => {
  assert.equal(validSchedule({ revision: 0, rows: [] }, 31), true)
  assert.equal(validSchedule({ revision: 4, rows: [] }, 30), true)
  assert.equal(validSchedule({ revision: 1, rows: [row] }, 29), true)
})

test('неполный месяц или ответ без версии не заменяет черновик', () => {
  for (const shape of [null, 1, {}, { rows: [] }, { revision: 1 }, { revision: 1, rows: {} }]) {
    assert.equal(validSchedule(shape, 29), false)
  }
  for (const revision of [-1, 0.1, '1', Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(validSchedule({ revision, rows: [] }, 29), false)
  }
  for (const invalid of [null, {}, { ...row, name: null }, { ...row, key: null }, { ...row, days: 'x'.repeat(29) }]) {
    assert.equal(validSchedule({ revision: 2, rows: [row, invalid] }, 29), false)
  }
  assert.equal(validSchedule({ revision: 2, rows: [row] }, 28), false)
  assert.equal(validSchedule({ revision: 2, rows: [row] }, 30), false)
})
