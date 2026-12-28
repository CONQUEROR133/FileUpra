import assert from 'node:assert/strict'
import { test } from 'vitest'
import { paceLabel, pct, reportCutoff, rub } from '../src/forecast-format.js'
import { exact, number, periods, rate, read } from '../src/salary-format.js'

test('пропуски не превращаются в нулевые суммы и проценты', () => {
  for (const value of [undefined, null, NaN, Infinity]) {
    assert.equal(number(value), '')
    for (const format of [rub, pct, exact, rate]) assert.equal(format(value), '—')
  }
  assert.equal(rub(0), '0\u00a0₽')
  assert.equal(exact(0.5), '0,50\u00a0₽')
  assert.equal(rate(0), '0%')
  assert.equal(paceLabel({ deviation: null }), 'Недостаточно данных')
  assert.equal(paceLabel({ deviation: 0 }), 'По плану')
})

test('момент отчёта учитывает начало месяца и московское время', () => {
  const first = { day: 1, fraction: 0, asOf: '2026-12-01' }
  assert.equal(reportCutoff(first), 'Начало месяца')
  assert.match(reportCutoff({ ...first, workbook: true }), /^По 1 .* включительно$/)
  const partial = { ...first, fraction: 0.5 }
  assert.doesNotMatch(reportCutoff(partial), /МСК|Invalid/)
  assert.match(reportCutoff({ ...partial, updatedAt: '2026-12-01T10:30:00Z' }), /13:30 МСК$/)
})

test('подписи дней и смен учитывают склонения и отсутствие графика', () => {
  for (const [count, days, shifts] of [
    [1, 'день', 'смена'],
    [2, 'дня', 'смены'],
    [11, 'дней', 'смен'],
  ]) {
    assert.equal(periods({ count, store: true }), count + '\u00a0' + days)
    assert.equal(periods({ count, store: false }), count + '\u00a0' + shifts)
  }
  assert.equal(periods({ count: null, store: false }), 'Нет графика')
})

test('ввод суммы различает пустое поле, ноль и копейки', () => {
  for (const value of [null, undefined, '', '1,234', '-1', '1234567890123']) assert.equal(read(value), null)
  assert.equal(read('0'), 0)
  assert.equal(read('1\u00a0234,56'), 1234.56)
})
