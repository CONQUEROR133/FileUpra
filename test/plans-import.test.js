import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'
import { createApi } from '../server/api.js'
import { parseReport } from '../src/model.js'

function row({ store = 'Магазин А', name = 'Тестов Алёна Ивановна', role = 'Старший продавец' } = {}) {
  const values = Array(48).fill('')
  Object.assign(values, {
    0: store, 1: name, 2: role, 3: '176', 4: '0,8',
    5: '1 234,50 ₽', 6: '−20,05', 7: '78,2', 8: '82',
    13: '200', 15: '65', 16: '70', 17: '100', 18: '0 руб.',
    19: '5', 20: '6', 28: '176', 29: '144', 47: '9999',
  })
  return values
}

function semicolons(values) {
  return values.map(cell => /[;"]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell).join(';')
}

function spaced(values) {
  return values.map(cell => cell || '—').join('   ')
}

test('неформатированный текст сохраняет суммы и исходные позиции всех столбцов', () => {
  const data = row()
  const baseline = parseReport(data.join('\t'))
  for (const raw of [data.join(' | '), semicolons(data), spaced(data)]) {
    const actual = parseReport(`\uFEFF${raw}\r\n`)
    assert.deepEqual(actual, baseline)
    assert.deepEqual(actual.employees[0].metrics, {
      turnover: { plan: 1234.5, fact: -20.05 },
      accessories: { plan: 200, fact: null },
      services: { plan: 100, fact: 0 },
    })
  }
})

test('копия с точками с запятой поддерживает кавычки и повторяющиеся разделители', () => {
  const data = row({ store: 'ТЦ «Север»; филиал "А"' })
  assert.deepEqual(parseReport(semicolons(data)), parseReport(data.join('\t')))
  assert.throws(() => parseReport(`"сломанная строка;${data.slice(1).join(';')}`), /Строка 1.*кавычки/)
})

test('пустое поле магазина в строке с разделителем | допустимо без внешних вертикальных черт', () => {
  const data = row({ store: '' })
  const raw = data.join(' | ')
  assert.deepEqual(parseReport(raw), parseReport(data.join('\t')))
  data[47] = ''
  assert.deepEqual(parseReport(data.join('|')), parseReport(data.join('\t')))
})

test('строка Итого с объединёнными ячейками разбирается без смещения сумм', () => {
  const data = row()
  const total = row({ store: 'Итого', name: '', role: '' })
  const compact = [total[0], ...total.slice(3)]
  const baseline = parseReport([data, total].map(values => values.join('\t')).join('\n'))
  assert.deepEqual(parseReport([data, compact].map(semicolons).join('\n')), baseline)
  assert.deepEqual(parseReport([data, compact].map(spaced).join('\n')), baseline)
})

test('текст с потерянными границами колонок не принимается', () => {
  const data = row()
  assert.throws(() => parseReport(data.filter(Boolean).join('   ')), /все столбцы/)
  assert.throws(() => parseReport(semicolons(data.filter((_, index) => index !== 12))), /все столбцы/)
  assert.throws(() => parseReport(data.filter((_, index) => index !== 12).join('|')), /все столбцы/)
  assert.throws(() => parseReport(data.join(' ').replace(/ +/g, ' ')), /Нужны ФИО и должность/)
})

test('API сохраняет корректный обычный текст и не перезаписывает данные при потере столбца', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'fileupra-plans-'))
  const password = 'local-test-password'
  const api = createApi({ FILEUPRA_DATA_DIR: directory, FILEUPRA_PASSWORD: password })
  const server = createServer((request, response) => {
    void api.handle(request, response, () => response.writeHead(404).end())
  })
  t.onTestFinished(async () => {
    await new Promise(resolve => server.close(resolve))
    api.close()
    await rm(directory, { recursive: true, force: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')

  const base = `http://127.0.0.1:${server.address().port}/api`
  const headers = { 'Content-Type': 'application/json' }
  const login = await fetch(`${base}/login`, {
    method: 'POST', headers, body: JSON.stringify({ password }),
  })
  assert.equal(login.status, 200)
  headers.Authorization = `Bearer ${(await login.json()).token}`

  const date = '2026-11-18'
  const values = row()
  const put = (text, revision) => fetch(`${base}/report`, {
    method: 'PUT', headers, body: JSON.stringify({ date, text, revision }),
  })
  const saved = await put(semicolons(values), 0)
  assert.equal(saved.status, 200)
  assert.equal((await saved.json()).revision, 1)
  const rejected = await put(semicolons(values.filter((_, index) => index !== 12)), 1)
  assert.equal(rejected.status, 400)
  const balances = await fetch(`${base}/goals?date=${date}`, { headers })
  assert.equal(balances.status, 200)
  const result = await balances.json()
  assert.equal(result.reportDate, date)
  assert.equal(result.balances.employees[0].values.turnover, 1254.55)
  assert.equal(result.balances.employees[0].values.accessories, null)
})
