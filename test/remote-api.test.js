import assert from 'node:assert/strict'
import { randomBytes, scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, vi } from 'vitest'
import { createApi } from '../server/api.js'
import { openDatabase } from '../server/database.js'
import { daysInMonth, today } from '../src/model.js'

test('Funnel требует сессию для чтения и записи', t => verifyAccess(t, true))
test('Serve требует разрешённую учётную запись', t => verifyAccess(t, false))

test('общая база требует пароль и доступна без клиента Tailscale', t => verifyAccess(t, false, true))
test('сервер без пароля не запускается', () => assert.throws(() => createApi({}), /пароль/))

async function verifyAccess(t, publicDemo, shared = false) {
  const password = randomBytes(24).toString('base64url')
  const salt = randomBytes(16)
  const browserAccess = shared ? { mode: 'shared', salt: salt.toString('hex'), hash: scryptSync(password, salt, 32).toString('hex') } : undefined
  const directory = await mkdtemp(join(tmpdir(), 'fileupra-'))
  const access = { origin: 'https://example.github.io', login: 'owner@example.com', publicDemo }
  const env = { FILEUPRA_DATA_DIR: directory, FILEUPRA_PASSWORD: shared ? undefined : password }
  const month = today().slice(0, 7)
  const workingRows = JSON.stringify([{ name: 'Только рабочая база', key: 'working', days: [] }])
  if (publicDemo) {
    const working = openDatabase(env)
    try {
      working.db.prepare('INSERT INTO schedule (month,payload,revision) VALUES (?,?,?)').run(month, workingRows, 7)
    } finally { working.close() }
  }
  const release = '0.26.0 (test)'
  const api = createApi(env, { publicDemo, browserAccess, release })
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
  const headers = publicDemo || shared ? { Origin: access.origin } : { ...login, Origin: access.origin }

  for (const unauthorized of [{}, { 'Tailscale-User-Login': 'guest@example.com' }]) {
    const result = await fetch(`${base}/api/payroll`, { headers: unauthorized })
    assert.equal(result.status, publicDemo || shared ? 401 : 403)
    await result.json()
  }
  const wrongOrigin = await fetch(`${base}/api/goals`, { headers: { ...login, Origin: 'https://other.example.com' } })
  assert.equal(wrongOrigin.status, 403)
  assert.equal(wrongOrigin.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(wrongOrigin.headers.get('cache-control'), 'no-store')
  assert.equal(wrongOrigin.headers.get('access-control-allow-origin'), null)
  await wrongOrigin.json()

  const preflight = await fetch(`${base}/api/schedule`, {
    method: 'OPTIONS',
    headers: { ...headers, 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'content-type' },
  })
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(preflight.headers.get('access-control-allow-origin'), access.origin)
  assert.match(preflight.headers.get('access-control-allow-methods'), /\bPUT\b/)

  const date = today()
  const anonymousAccess = await fetch(`${base}/api/access`, { headers })
  assert.equal(anonymousAccess.status, 401)
  assert.equal(anonymousAccess.headers.get('x-fileupra-release'), null)
  await anonymousAccess.json()
  const contentHeaders = { ...headers, 'Content-Type': 'application/json' }
  const signin = password => fetch(`${base}/api/login`, { method: 'POST', headers: contentHeaders, body: JSON.stringify({ password }) })
  assert.equal((await signin('invalid')).status, 401)
  if (!publicDemo && !shared) {
    const outsider = await fetch(`${base}/api/login`, {
      method: 'POST', headers: { Origin: access.origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    })
    assert.equal(outsider.status, 403)
  }
  const auth = await signin(password)
  assert.equal(auth.status, 200)
  assert.equal(auth.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(auth.headers.get('cache-control'), 'no-store')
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
  if (shared) {
    const invalid = Object.assign(row.slice(0, 23), { 21:'800', 22:'ошибка' })
    const rejected = await fetch(`${base}/api/report`, {
      method:'PUT', headers:contentHeaders,
      body:JSON.stringify({ date, text:invalid.join('\t'), revision:1 }),
    })
    assert.equal(rejected.status, 400)
    assert.match((await rejected.json()).error, /Строка 1, столбец 23\./)
    const afterRejection = await fetch(`${base}/api/report?date=${date}`, { headers })
    assert.equal((await afterRejection.json()).revision, 1)
  }
  assert.equal((await save(0)).status, 409)
  const concurrent = await Promise.all([save(1), save(1)])
  assert.deepEqual(concurrent.map(response => response.status).sort(), [200, 409])
  assert.equal((await save(undefined)).status, 400)
  assert.equal((await fetch(`${base}/api/report`, { method: 'PUT', headers: { Origin: access.origin, ...login } })).status, 401)

  const history = async()=> (await (await fetch(base+'/api/history?month='+month,{headers})).json()).list
  assert.deepEqual((await history()).map(r=>r.revision),[2,1])
  const restore=()=>fetch(base+'/api/restore',{method:'POST',headers:contentHeaders,body:JSON.stringify({date,from:1,revision:2})})
  assert.equal((await restore()).status,200)
  assert.equal((await restore()).status,409)
  assert.deepEqual((await history()).map(r=>r.revision),[3,2,1])
  const settings = await fetch(base + '/api/access', { headers })
  assert.equal(settings.status, 200)
  assert.equal(settings.headers.get('x-fileupra-release'), release)
  assert.equal(settings.headers.get('access-control-expose-headers'), 'X-FileUpra-Release')
  const sessions = await settings.json()
  assert.equal(sessions.devices.filter(d=>d.current).length,1)
  assert.ok(sessions.events.some(e=>e.action.includes('Восстановлен')))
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

  if (shared) {
    const growth=async()=> (await fetch(base+'/api/growth',{headers})).json()
    assert.deepEqual(await growth(),{empty:true})
    const upload=async(day,revision,shop,sales)=>{
      const input=text.replace('Магазин',shop).replaceAll('\t70\t','\t'+sales+'\t')
      const saved=await fetch(base+'/api/report',{method:'PUT',headers:contentHeaders,
        body:JSON.stringify({date:day,revision,text:input})})
      assert.equal(saved.status,200)
    }
    const first=month+'-01'
    await upload(first,first===date?3:0,'Тест Архангельск',55)
    await upload(first,first===date?4:1,'Тест АРХАНГЕЛЬСК',61)
    if(first!==date) await upload(date,3,'Тест Мурманск',92)
    const current=await growth()
    assert.deepEqual(Object.keys(current).sort(),['people','pulse','totals'])
    if(first!==date) assert.equal(current.pulse.state,'stale')
    assert.equal(current.totals.turnover.fact,61)
    assert.equal(current.people[0].metrics.turnover.fact,61)
  }
  const otherSession = (await (await signin(password)).json()).token
  assert.equal((await fetch(`${base}/api/logout`, { method: 'POST', headers })).status, 200)
  assert.equal((await fetch(`${base}/api/payroll`, { headers })).status, 401)
  assert.equal((await fetch(`${base}/api/growth`, { headers })).status, 401)
  assert.equal((await fetch(`${base}/api/payroll`, {
    headers: { ...headers, Authorization: `Bearer ${otherSession}` },
  })).status, 200)

  for (let attempt = 0; attempt < 5; attempt++) assert.equal((await signin('invalid')).status, 401)
  const limited = await signin(password)
  assert.equal(limited.status, 429)
  assert.ok(Number(limited.headers.get('retry-after')) > 0)

  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000)
  try {
    assert.equal((await signin(password)).status, 200)
  } finally { clock.mockRestore() }

  if (publicDemo) {
    const working = openDatabase(env)
    try {
      const row = working.db.prepare('SELECT revision, payload FROM schedule WHERE month = ?').get(month)
      assert.equal(row.revision, 7)
      assert.equal(row.payload, workingRows)
    } finally { working.close() }
  }
}
