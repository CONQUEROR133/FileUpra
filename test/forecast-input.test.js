import assert from 'node:assert/strict'
import { test } from 'vitest'
import { buildForecast, series } from '../src/forecast-model.js'
import { forecastSummary } from '../src/forecast-summary.js'
import { overview } from '../src/overview.js'

const example = () => ({
  reportDate: '2028-02-02',
  summary: { length: 29, share: 2 / 29, plan: 900, fact: 40 },
})

test('неверная дата отчёта не попадает в прогноз', () => {
  for (const reportDate of [null, 20280202, '2026-02-29', '2028-13-02', '2028-02-00']) {
    const data = { ...example(), reportDate }
    assert.equal(forecastSummary(data, 'turnover'), null)
    assert.equal(buildForecast(data, 'turnover'), null)
    assert.equal(overview(data), '')
  }
  assert.equal(buildForecast({ ...example(), reportDate: '2028-02-29' }, 'turnover').closed, true)
})

test('веса должны быть массивом, пропущенные дни не подменяют фактические продажи', () => {
  const data = example()
  for (const weights of ['1'.repeat(29), { length: 29 }, [0.5], Array(29).fill(null)]) {
    assert.equal(buildForecast({ ...data, summary: { ...data.summary, weights } }, 'turnover'), null)
  }
  for (const trend of [null, {}, 'нет данных']) {
    const result = buildForecast({ ...data, trend }, 'turnover')
    assert.equal(result.points[0].actual, null)
    assert.equal(result.points[1].actual, 40)
    assert.equal(result.points[1].dailyActual, null)
  }
})

test('пропуск одной строки оставляет нулевой факт в соседнем дне', () => {
  const data = { ...example(), trend: [null, { date: '2028-02-01', fact: 0 }, {}, null] }
  assert.equal(series(data)[0].fact, 0)
  assert.equal(buildForecast(data, 'turnover').points[1].dailyActual, 40)
})

test('прогноз неполного дня отличает отсутствующее предыдущее показание от нуля', () => {
  const data = example()
  data.summary.fraction = 0.5
  const withoutReading = buildForecast(data, 'turnover')
  assert.equal(withoutReading.points[1].dailyEstimate, null)
  assert.ok(withoutReading.future[0].sales > 0)
  const withZero = buildForecast({ ...data, trend: [{ date: '2028-02-01', fact: 0 }] }, 'turnover')
  assert.equal(withZero.points[1].dailyEstimate, 40 + withZero.future[0].sales)
})
