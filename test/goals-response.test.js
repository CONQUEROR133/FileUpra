import { expect, test } from 'vitest'
import { validGoalsResponse } from '../src/goals-response.js'
import { calculateGoals, progressSummary } from '../src/model.js'

function response(date = '2026-12-19') {
  const totals = {
    turnover: { plan: 900, fact: 0 },
    accessories: { plan: 100, fact: null },
    services: { plan: 50, fact: 0 },
  }
  const report = { date, totals, employees: [{ key: 'тест', name: 'Тест', metrics: totals }] }
  return {
    date,
    reportDate: date,
    totals,
    ...calculateGoals(report, null, date),
    summary: progressSummary(report, date, null, 0),
    trend: [{ date, fact: 0 }],
  }
}

test('Отсутствие отчёта, отчёт без итога и нулевые продажи допустимы', () => {
  const date = '2027-01-01'
  const empty = { date, reportDate: null, totals: null, summary: null, ...calculateGoals(null, null, date) }
  expect(validGoalsResponse(empty)).toBe(true)
  expect(validGoalsResponse({ ...empty, balances: {} })).toBe(false)
  const data = response(date)
  expect(validGoalsResponse(data)).toBe(true)
  expect(validGoalsResponse({ ...data, totals: null, summary: null, store: null })).toBe(true)
  expect(validGoalsResponse({ ...data, totals: null, summary: null })).toBe(true)
  expect(validGoalsResponse(response())).toBe(true)
  expect(validGoalsResponse(response('2028-02-29'))).toBe(true)
})

test('Неполный ответ не должен заменять загруженные цели', () => {
  const data = response()
  for (const invalid of [
    null,
    {},
    [],
    { ...data, date: null },
    { ...data, reportDate: '2026-13-19' },
    { ...data, reportDate: null },
    { ...data, employees: null },
    { ...data, employees: [null] },
    { ...data, employees: [{ name: 7 }] },
    { ...data, summary: null },
    { ...data, store: {} },
  ]) {
    expect(validGoalsResponse(invalid)).toBe(false)
  }
})

test('Данные для фильтра смены, карточек и прогноза проверяются до отрисовки', () => {
  const data = response()
  for (const partial of [
    { people: undefined },
    { people: [{ name: 'Тест' }] },
    { length: 32 },
    { weights: '1'.repeat(31) },
    { weights: Array(31).fill(0) },
    { weights: [-1] },
    { workbook: { day: 1 } },
  ]) {
    expect(validGoalsResponse({ ...data, summary: { ...data.summary, ...partial } })).toBe(false)
  }
  for (const trend of [null, [null], [{ date: '2027-02-29' }]]) {
    expect(validGoalsResponse({ ...data, trend })).toBe(false)
  }
})

test('Дополнительные блоки принимают пустые списки и отсекают повреждённые строки', () => {
  const data = response()
  const daily = { team: [], values: data.store.values }
  const pulse = { state: 'ready', store: { actual: { turnover: 0 } }, team: [] }
  const quality = { state: 'ready', sales: 0, average: null }
  expect(validGoalsResponse({ ...data, daily, pulse, quality })).toBe(true)
  expect(validGoalsResponse({ ...data, quality: { ...quality, rounded: true, turnover: 20.25, reported: 20 } })).toBe(true)
  for (const partial of [
    { daily: { ...daily, team: null } },
    { balances: { employees: [{ name: 'Тест' }] } },
    { pulse: { ...pulse, team: [{ name: 'Тест' }] } },
    { quality: { mismatches: 'turnover' } },
    { quality: { mismatches: ['turnover'] } },
    { quality: { ...quality, rounded: true, turnover: 20.25 } },
    { previousQuality: { ...quality, daySales: '12', turnover: 32, reported: 20 } },
    { previousQuality: { ...quality, sales: 1 } },
  ]) {
    expect(validGoalsResponse({ ...data, ...partial })).toBe(false)
  }
})
