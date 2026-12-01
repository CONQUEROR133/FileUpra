import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'
import { createApi } from '../server/api.js'
import { daysInMonth, today } from '../src/model.js'

test('Funnel требует сессию для чтения и записи', t => verifyAccess(t, true))
test('Serve требует разрешённую учётную запись', t => verifyAccess(t, false))

async function verifyAccess(t, publicDemo) {
  const directory = await mkdtemp(join(tmpdir(), 'fileupra-'))
  const access = { origin: 'https://example.github.io', login: 'owner@example.com', publicDemo }
  const api = createApi({ FILEUPRA_DATA_DIR: directory })
  const server = createServer((req, res) => {
    void api.handle(req, res, () => res.writeHead(404).end(), access)
  })
  t.onTestFinished(async () => {
    await new Promise(resolve => server.close(resolve))
    api.close()
    await rm(directory, { recursive: true, force: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')

  const base = `http://127.0.0.1:${server.address().port}`
  const login = { 'Tailscale-User-Login': access.login }
  const headers = publicDemo ? { Origin: access.origin } : { ...login, Origin: access.origin }

  for (const unauthorized of [{}, { 'Tailscale-User-Login': 'guest@example.com' }]) {
    const result = await fetch(`${base}/api/payroll`, { headers: unauthorized })
    assert.equal(result.status, publicDemo ? 401 : 403)
    await result.json()
  }
  const wrongOrigin = await fetch(`${base}/api/goals`, { headers: { ...login, Origin: 'https://other.example.com' } })
  assert.equal(wrongOrigin.status, 403)
  assert.equal(wrongOrigin.headers.get('access-control-allow-origin'), null)
  await wrongOrigin.json()

  const preflight = await fetch(`${base}/api/schedule`, {
    method: 'OPTIONS',
    headers: { ...headers, 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'content-type' },
  })
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers.get('access-control-allow-origin'), access.origin)
  assert.match(preflight.headers.get('access-control-allow-methods'), /\bPUT\b/)

  const date = today()
  const month = date.slice(0, 7)
  const contentHeaders = { ...headers, 'Content-Type': 'application/json' }
  const signin = password => fetch(`${base}/api/login`, { method: 'POST', headers: contentHeaders, body: JSON.stringify({ password }) })
  assert.equal((await signin('invalid')).status, 401)
  const auth = await signin('4')
  assert.equal(auth.status, 200)
  headers.Authorization = contentHeaders.Authorization = `Bearer ${(await auth.json()).token}`
  const row = Array(48).fill('')
  row[0] = 'Магазин'
  row[1] = 'Тестовый Продавец'
  row[2] = 'Продавец'
  row[5] = '100'
  row[6] = '70'
  const total = [...row]
  total[0] = 'Итого'
  total[1] = total[2] = ''
  const text = [row, total].map(columns => columns.join('\t')).join('\n')
  const report = await fetch(`${base}/api/report`, {
    method: 'PUT', headers: contentHeaders, body: JSON.stringify({ date, text, revision: 0 }),
  })
  assert.equal(report.status, 200)
  assert.equal((await report.json()).employeeCount, 1)

  const save = revision => fetch(`${base}/api/report`, {
    method: 'PUT', headers: contentHeaders, body: JSON.stringify({ date, text, revision }),
  })
  const version = await fetch(`${base}/api/report?date=${date}`, { headers })
  assert.equal((await version.json()).revision, 1)
  assert.equal((await save(0)).status, 409)
  const concurrent = await Promise.all([save(1), save(1)])
  assert.deepEqual(concurrent.map(response => response.status).sort(), [200, 409])
  assert.equal((await save(undefined)).status, 400)
  assert.equal((await fetch(`${base}/api/report`, { method: 'PUT', headers: { Origin: access.origin, ...login } })).status, 401)

  const rows = [{ name: row[1], days: Array(daysInMonth(month)).fill('') }]
  const schedule = await fetch(`${base}/api/schedule`, {
    method: 'PUT', headers: contentHeaders, body: JSON.stringify({ month, revision: 0, rows }),
  })
  assert.equal(schedule.status, 200)
  assert.equal((await schedule.json()).revision, 1)

  for (const path of ['goals', 'manage', 'payroll']) {
    const result = await fetch(`${base}/api/${path}`, { headers })
    assert.equal(result.status, 200, path)
    assert.equal((await result.json()).reportDate, date, path)
  }
}
