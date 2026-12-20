import { expect, test } from 'vitest'
import { overview } from '../src/overview.js'
import { series } from '../src/forecast-model.js'
import { progressSummary } from '../src/model.js'
import { message } from '../src/insights.js'

function example(date,plan,fact) {
  const report={date,totals:{turnover:{plan,fact}},employees:[]}
  return {reportDate:date,trend:[{date,fact}],summary:progressSummary(report,date)}
}

test('Сравнение с накопленным планом на день отчёта сохраняет веса декабря',()=>{
  const data=example('2026-12-11',20000000,3860000)
  const rows=series(data)
  expect(rows).toHaveLength(31)
  expect(rows[10].plan).toBeCloseTo(data.summary.share*20000000)
  expect(rows[10].fact).toBe(3860000)
  expect(rows[11].fact).toBeUndefined()
  expect(overview(data)).toContain('Ниже плана на 379 370 ₽')
  expect(overview(data)).toContain('19,3%')
})

test('Без весов используется равномерная линия, пропущенные дни не заполняются нулём',()=>{
  const data=example('2027-02-14',28000,14000)
  expect(series(data)[13].plan).toBeCloseTo(14000)
  expect(series(data)[2].fact).toBeUndefined()
  expect(overview(data)).toContain('По плану')
})

test('Перевыполнение отображается без отрицательного остатка и ограничения процента',()=>{
  const html=overview(example('2026-11-30',10000000,16000000))
  expect(html).toContain('160%')
  expect(html).toContain('+6 000 000 ₽')
  expect(html).not.toContain('−6 000 000 ₽')
  expect(html).toContain('width:100%')
})

test('Нулевой план и отсутствующий факт не создают ложную оценку темпа',()=>{
  for (const [plan,fact] of [[0,500],[300,null],[null,null]]) {
    const html=overview(example('2026-11-01',plan,fact))
    expect(html).toContain('Недостаточно данных')
    expect(html).not.toMatch(/NaN|Infinity|Ниже плана|Выше плана/)
  }
})

test('Текст для смены сохраняет исходные суммы и поясняет отрицательную цель',()=>{
  const copy=message({date:'2026-12-12',employees:[],store:{values:{turnover:-312633,services:0}}})
  expect(copy).toContain('план выполнен (расчёт -312 633 ₽)')
  expect(copy).toContain('Сервисы — 0 ₽')
  expect(copy).toContain('Аксессуары — нет данных')
})
