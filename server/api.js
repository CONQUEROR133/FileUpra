import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { dailyPlan, progressSummary, tradingFraction, reconcileReport } from '../src/model.js'
import { accessManager } from './access.js'
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { openDatabase, readPayrollSettings } from './database.js'
import { calculateGoals, cleanText, daysInMonth, employeeKey, parseReport, parseShift, today, validDate, validMonth } from '../src/model.js'
import { bonusRisk } from '../src/growth.js'
import { calculatePayroll } from '../src/payroll.js'
import { forecastSummary, metrics as forecastMetrics } from '../src/forecast-summary.js'
import { gameSeason } from './game.js'
import { monthlyAnalytics } from './analytics.js'
import { receiptOpening, shiftSnapshot } from '../src/pulse.js'

class RequestError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function scheduleRows(rows, month) {
  if (!Array.isArray(rows)) throw new Error('График должен содержать список сотрудников.')

  const length = daysInMonth(month)
  const keys = new Set()
  return rows.map(row => {
    if (typeof row?.name !== 'string' || !cleanText(row.name) || !Array.isArray(row.days) || row.days.length !== length) {
      throw new Error('Укажите имя сотрудника и график за выбранный месяц.')
    }

    const name = cleanText(row.name)
    const key = employeeKey(name)
    if (keys.has(key)) throw new Error(`Сотрудник «${name}» уже есть в графике.`)
    keys.add(key)
    return { name, key, days: row.days.map(parseShift) }
  })
}

async function readBody(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > 1024 * 1024) throw new RequestError(413, 'Данные слишком большие. Укажите один месяц или один отчёт магазина.')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new RequestError(400, 'Не удалось прочитать данные запроса.')
  }
}

export function createApi(env, { publicDemo = false, release, browserAccess } = {}) {
  const salt = browserAccess ? Buffer.from(browserAccess.salt, 'hex') : randomBytes(16)
  const hash = browserAccess ? Buffer.from(browserAccess.hash, 'hex')
    : env.FILEUPRA_PASSWORD ? scryptSync(env.FILEUPRA_PASSWORD, salt, 32) : null
  if (salt.length !== 16 || hash?.length !== 32) throw new Error('Настройте пароль FileUpra на сервере.')
  if (publicDemo && browserAccess) throw new Error('Доступ к рабочим данным несовместим с демонстрацией.')
  const { db, close } = openDatabase(env, { ephemeral: publicDemo })
  const planPath = resolve(env.FILEUPRA_DATA_DIR || '.data','december-plan.json')
  const calendar = !publicDemo && existsSync(planPath) ? JSON.parse(readFileSync(planPath,'utf8')) : null
  const failedLogins = new Map()
  const sessions = new Map()
  const access = accessManager(db,sessions,RequestError)

  const findReport = db.prepare('SELECT * FROM report WHERE date BETWEEN ? AND ? ORDER BY date DESC LIMIT 1')
  const findPrior = db.prepare(`SELECT * FROM report_versions
    WHERE date BETWEEN ? AND ? AND (date < ? OR revision < ?)
    AND updated_at <= ? AND json_extract(payload,'$.store') = ?
    ORDER BY date DESC,revision DESC LIMIT 1`)
  const findSchedule = db.prepare('SELECT * FROM schedule WHERE month = ?')
  const reportVersion = db.prepare('SELECT revision, updated_at AS updatedAt FROM report WHERE date = ?')
  const insertReport = db.prepare('INSERT INTO report (payload, updated_at, date) VALUES (?, ?, ?) ON CONFLICT(date) DO NOTHING')
  const updateReport = db.prepare('UPDATE report SET payload = ?, updated_at = ?, revision = revision + 1 WHERE date = ? AND revision = ?')
  const writeSchedule = db.prepare(`
    INSERT INTO schedule (month, payload, revision) VALUES (?, ?, 1)
    ON CONFLICT(month) DO UPDATE SET payload = excluded.payload, revision = schedule.revision + 1
    WHERE schedule.revision = ?
  `)

  function getSchedule(month) {
    const record = findSchedule.get(month)
    return record ? { rows: JSON.parse(record.payload), revision: record.revision } : { rows: [], revision: 0 }
  }

  function readReport(row) {
    return row ? reconcileReport({ ...JSON.parse(row.payload), date: row.date, updatedAt: row.updated_at, revision: row.revision }) : null
  }

  function getReport(month, date) {
    return readReport(findReport.get(`${month}-01`, date))
  }

  function storeReading(r) {
    if (!r) return null
    return { date:r.date, updatedAt:r.updatedAt, store:r.store, totals:r.totals,
      projectedRate:progressSummary(r,r.date,null,undefined,calendar)?.projectedRate ?? null }
  }

  function goalInputs(report, date) {
    if (!report || report.date !== date) return { opening: report, previous: report }
    // Reuse archived versions so a refresh or a restart cannot move today's targets.
    const opening = receiptOpening(report) ?? (report.revision === 1 ? report : readReport(db.prepare(`
      SELECT * FROM report_versions WHERE date = ? AND json_extract(payload,'$.store') = ?
      AND json_extract(payload,'$.totals.turnover.fact') IS NOT NULL
      ORDER BY revision LIMIT 1`).get(date,report.store)) ?? report)
    const yesterday = new Date(Date.parse(date)-86400000).toISOString().slice(0,10)
    if (tradingFraction(opening) === 0 && opening.totals) {
      return { opening, previous: { ...opening, date: yesterday } }
    }
    const previous = readReport(db.prepare(`
      SELECT * FROM report WHERE date BETWEEN ? AND ? AND json_extract(payload,'$.store') = ?
      AND json_extract(payload,'$.totals.turnover.fact') IS NOT NULL
      ORDER BY date DESC LIMIT 1`).get(date.slice(0,8)+'01',yesterday,report.store))
    return { opening: previous ?? opening, previous }
  }

  function shiftData(report,date) {
    const schedule = getSchedule(date.slice(0,7))
    const { opening, previous } = goalInputs(report,date)
    const goals = calculateGoals(opening,schedule,date,report)
    const daily = /архангельск/iu.test(opening?.store) && opening?.totals?.turnover?.plan === calendar?.plan
      ? dailyPlan(calendar,date,previous,schedule,opening.employees) : null
    const pulse = shiftSnapshot(date,opening,report,goals,daily)
    return { schedule, goals, daily, pulse, opening }
  }

  function respond(response, body, status = 200) {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    response.end(JSON.stringify(body))
  }

  async function handle(request, response, next, remoteAccess = null) {
    const url = new URL(request.url, 'http://localhost')
    if (!url.pathname.startsWith('/api/')) return next()

    response.setHeader('X-Content-Type-Options', 'nosniff')
    const origin = request.headers.origin
    try {
      if (Boolean(remoteAccess?.publicDemo) !== publicDemo) {
        throw new RequestError(403, 'Режим доступа не соответствует базе данных.')
      }
      if (origin) {
        const allowed = remoteAccess
          ? origin === remoteAccess.origin
          : URL.parse(origin)?.host === request.headers.host
        if (!allowed) {
          throw new RequestError(403, 'Этот адрес не подключён к серверу УПРА.')
        }
        response.setHeader('Access-Control-Allow-Origin', origin)
        response.setHeader('Vary', 'Origin')
      }
      if (remoteAccess && !publicDemo && !browserAccess && (!remoteAccess.login || request.headers['tailscale-user-login'] !== remoteAccess.login)) {
        throw new RequestError(403, 'Подключитесь к Tailscale с учётной записью, которой открыт доступ к УПРА.')
      }
      if (request.method === 'OPTIONS') {
        response.writeHead(204, {
          'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        })
        response.end()
        return
      }

      const action = `${request.method} ${url.pathname}`
      if (action === 'POST /api/login') {
        const body = await readBody(request)
        const now = Date.now()
        const client = remoteAccess?.login || request.socket.remoteAddress
        for (const [key, attempt] of failedLogins) if (attempt.until <= now) failedLogins.delete(key)
        const attempt = failedLogins.get(client) ?? { count: 0, until: now + 60_000 }
        if (attempt.count >= 5) {
          response.setHeader('Retry-After', String(Math.ceil((attempt.until - now) / 1000)))
          throw new RequestError(429, 'Слишком много попыток. Подождите минуту и попробуйте снова.')
        }
        if (typeof body?.password !== 'string' || !body.password || body.password.length > 1024 ||
            !timingSafeEqual(scryptSync(body.password, salt, 32), hash)) {
          attempt.count++
          failedLogins.set(client, attempt)
          access.audit(request,'Неверный пароль')
          throw new RequestError(401, 'Неверный пароль.')
        }
        failedLogins.delete(client)
        return respond(response, access.issue(request,'Вход по паролю'))
      }
      const token = /^Bearer ([\w-]+)$/.exec(request.headers.authorization ?? '')?.[1]
      const authenticated = sessions.get(token) > Date.now()
      if (release && authenticated) {
        response.setHeader('X-FileUpra-Release', release)
        response.setHeader('Access-Control-Expose-Headers', 'X-FileUpra-Release')
      }
      // Passkey sign-in starts without a session. The access manager checks each action.
      if (url.pathname.startsWith('/api/access')) {
        const data = request.method==='POST' ? await readBody(request) : {}
        return respond(response, await access.handle(action,request,data ?? {},token,remoteAccess))
      }
      if (!authenticated) throw new RequestError(401, 'Введите пароль для входа.')
      if (action === 'POST /api/logout') {
        access.audit(request,'Выход')
        sessions.delete(token)
        return respond(response, { signedOut: true })
      }
      if (action === 'GET /api/game') {
        const date=today()
        const month=date.slice(0,7)
        const rows=db.prepare(`SELECT * FROM report WHERE date BETWEEN ? AND ? ORDER BY date`)
          .all(month+'-01',date).map(readReport).filter(r=>/(?:^|[^\p{L}])архангельск(?!\p{L})/iu.test(r.store))
        const report=rows.at(-1)
        if(!report)return respond(response,{empty:true})
        const snapshot=r=>({date:r.date,report:r,...shiftData(r,r.date)})
        const entries=rows.filter(r=>r.store===report.store).map(snapshot)
        const prior=readReport(findPrior.get(month+'-01',report.date,report.date,report.revision,report.updatedAt,report.store))
        const schedule=entries.at(-1).schedule
        const settings=readPayrollSettings(db,report.store)
        return respond(response,gameSeason({date,entries,schedule,prior,
          priorShift:prior?.date===date?snapshot(prior):null,
          todayGoals:report.date===date?null:shiftData(report,date),
          payroll:calculatePayroll(report,schedule,date,settings).rows,bands:settings.seller.bands}))
      }
      if (action === 'GET /api/growth') {
        const date = today()
        // Only current revisions. A newer report for another shop must not replace this one.
        const reports = db.prepare(`SELECT json_extract(payload,'$.store') AS store, payload, date, revision, updated_at
          FROM report WHERE date BETWEEN ? AND ? ORDER BY date DESC`)
        for (const row of reports.iterate(date.slice(0,8)+'01',date)) {
          if (!/(?:^|[^\p{L}])архангельск(?!\p{L})/iu.test(row.store)) continue
          const report = readReport(row)
          const { totals, employees } = report
          const settings=readPayrollSettings(db,report.store)
          const payroll=calculatePayroll(report,getSchedule(date.slice(0,7)),date,settings)
          const risks=new Map(payroll.rows.filter(r=>r.key!=='manager')
            .map(r=>[r.key,bonusRisk(r,settings.seller.bands)]))
          const people = employees.filter(p=>!p.manager).map(({key,name,metrics})=>({
            name,metrics,risks:risks.get('seller:'+key)
          }))
          return respond(response,{ totals, people, pulse:shiftData(report,date).pulse })
        }
        return respond(response,{ empty:true })
      }
      if (action === 'GET /api/analytics') {
        const now = today()
        const month = url.searchParams.get('month') ?? now.slice(0,7)
        if (!validMonth(month)) throw new RequestError(400,'Выберите месяц.')
        const end = month < now.slice(0,7) ? month+'-31' : now
        const rows = db.prepare('SELECT * FROM report WHERE date BETWEEN ? AND ? ORDER BY date DESC')
        return respond(response, monthlyAnalytics(rows.iterate(month+'-01',end),readReport,getSchedule(month)))
      }
      if (action === 'GET /api/history') {
        const month = url.searchParams.get('month')
        if (!validMonth(month)) throw new RequestError(400,'Выберите месяц.')
        const list = db.prepare('SELECT * FROM report_versions WHERE date BETWEEN ? AND ? ORDER BY date DESC,revision DESC').all(month+'-01',month+'-31')
        return respond(response,{list:list.map(row=>{
          const r=readReport(row)
          return {...storeReading(r),revision:r.revision,updated_at:r.updatedAt,
            quality:r.quality,people:r.employees.filter(p=>!p.manager).map(p=>({name:p.name,metrics:p.metrics}))}
        })})
      }
      if (action === 'POST /api/restore') {
        const body = await readBody(request)
        if (!validDate(body?.date) || !Number.isSafeInteger(body.from) || !Number.isSafeInteger(body.revision)) throw new RequestError(400,'Проверьте версию.')
        const source = db.prepare('SELECT payload FROM report_history WHERE date=? AND revision=?').get(body.date,body.from)
        if (!source || !updateReport.run(source.payload,new Date().toISOString(),body.date,body.revision).changes) throw new RequestError(409,'Версия изменилась. Обновите историю.')
        access.audit(request,'Восстановлен отчёт '+body.date+' из версии '+body.from)
        return respond(response,{ok:true})
      }
      if (action === 'GET /api/goals') {
        const date = url.searchParams.get('date') || today()
        if (!validDate(date)) throw new RequestError(400, 'Выберите корректную дату.')
        const month = date.slice(0, 7)
        const report = getReport(month, date)
        const { schedule, goals, daily, pulse } = shiftData(report,date)
        const prior = report?.store && readReport(findPrior.get(month+'-01',report.date,
          report.date,report.revision,report.updatedAt,report.store))
        const quality = report?.quality ?? null
        const priorQuality = report && prior && prior.date===report.date && quality?.state!=='ready'
          ? prior.quality : null
        respond(response, {
          date,
          reportDate: report?.date ?? null,
          updatedAt: report?.updatedAt ?? null,
          storeName: report?.store ?? '',
          ...goals, daily, pulse,
          totals: report?.totals ?? null,
          previous: storeReading(prior),
          quality,
          previousQuality: priorQuality?.state==='ready' ? priorQuality : null,
          summary: progressSummary(report,date,schedule,pulse.fraction,calendar),
          trend: db.prepare(`SELECT *
            FROM report WHERE date BETWEEN ? AND ? AND json_extract(payload,'$.store') = ?
            ORDER BY date`).all(month+'-01',date,report?.store ?? '').map(row=>{
              // Current revision per date. A chart needs store totals, not the employee archive.
              const totals = readReport(row).totals
              return { date:row.date, fact:totals?.turnover?.fact,
                accessories:totals?.accessories?.fact, services:totals?.services?.fact }
            }),
        })
      } else if (action === 'GET /api/payroll') {
        const date = today()
        const month = date.slice(0, 7)
        const report = getReport(month, date)
        const settings = readPayrollSettings(db, report?.store)
        const schedule = getSchedule(month)
        const payroll = calculatePayroll(report, schedule, date, settings)
        const manager = payroll.rows.find(row => row.key === 'manager')
        if (manager && report?.totals) {
          // Keep the 1C forecast intact. The optional store scenario uses the same
          // cut-off and weighted projection as the three rows in the overview.
          const { pulse } = shiftData(report,date)
          const summary = progressSummary(report,date,schedule,pulse.fraction,calendar)
          const data = { reportDate:report.date, totals:report.totals, summary }
          manager.scenario.overview = Object.fromEntries(Object.keys(forecastMetrics).map(key =>
            [key, forecastSummary(data,key)?.base ?? null]))
        }
        respond(response, {
          date, reportDate: report?.date ?? null, updatedAt: report?.updatedAt ?? null,
          storeName: report?.store ?? '', scheduleRevision: schedule.revision,
          settings: { bands: settings.manager.bands, sellerBands: settings.seller.bands,
            region: settings.region, staffCount: settings.staffCount },
          ...payroll,
        })
      } else if (action === 'GET /api/manage') {
        const month = url.searchParams.get('month') || today().slice(0, 7)
        if (!validMonth(month)) throw new RequestError(400, 'Выберите корректный месяц.')
        const report = getReport(month, `${month}-${daysInMonth(month)}`)
        respond(response, {
          schedule: getSchedule(month),
          reportDate: report?.date ?? null,
          roster: report?.employees.map(({ key, name }) => ({ key, name })) ?? [],
        })
      } else if (action === 'GET /api/report') {
        const date = url.searchParams.get('date')
        if (!validDate(date)) throw new RequestError(400, 'Выберите корректную дату.')
        respond(response, { date, ...(reportVersion.get(date) ?? { revision: 0, updatedAt: null }) })
      } else if (action === 'PUT /api/report') {
        const body = await readBody(request)
        if (!validDate(body?.date) || typeof body?.text !== 'string') {
          throw new RequestError(400, 'Укажите дату и вставьте показатели из программы.')
        }
        if (!Number.isSafeInteger(body.revision) || body.revision < 0) throw new RequestError(400, 'Загрузите версию отчёта перед сохранением.')
        let report
        try { report = parseReport(body.text) } catch (error) { throw new RequestError(400, error.message) }
        const args = [JSON.stringify(report), new Date().toISOString(), body.date]
        const saved = body.revision === 0 ? insertReport.run(...args) : updateReport.run(...args, body.revision)
        if (!saved.changes) throw new RequestError(409, 'Отчёт за эту дату уже изменился. Сверьте исходные данные и загрузите текущую версию.')
        access.audit(request,'Отчёт '+body.date+' · версия '+(body.revision+1))
        respond(response, { date: body.date, revision: body.revision + 1, employeeCount: report.employees.filter(employee => !employee.manager).length })
      } else if (action === 'PUT /api/schedule') {
        const body = await readBody(request)
        if (!validMonth(body?.month) || !Number.isInteger(body?.revision) || body.revision < 0) {
          throw new RequestError(400, 'Выберите месяц и загрузите его график.')
        }
        let rows
        try { rows = scheduleRows(body.rows, body.month) } catch (error) { throw new RequestError(400, error.message) }
        const existing = getSchedule(body.month)
        if (existing.revision !== body.revision || !writeSchedule.run(body.month, JSON.stringify(rows), body.revision).changes) {
          throw new RequestError(409, 'График уже обновлён в другом окне. Откройте месяц заново перед сохранением.')
        }
        access.audit(request,'График '+body.month)
        respond(response, { revision: body.revision + 1, rows })
      } else {
        throw new RequestError(404, 'Такой раздел сервера не найден.')
      }
    } catch (error) {
      if (!(error instanceof RequestError)) console.error(error)
      respond(response, { error: error instanceof RequestError ? error.message : 'Не удалось обработать запрос. Повторите попытку.' }, error.status || 500)
    }
  }

  return { handle, close }
}
