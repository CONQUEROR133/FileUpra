import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { today } from '../src/model.js'

const payrollSchema = readFileSync(new URL('./payroll-schema.sql', import.meta.url), 'utf8')

export function dailyBackup(db, directory, date = today()) {
  mkdirSync(directory, { recursive: true })
  const file = join(directory, `db_${date}.sqlite`)
  if (existsSync(file)) return file
  const temporary = join(directory, `.${randomUUID()}.tmp`)
  try {
    db.prepare('VACUUM INTO ?').run(temporary)
    renameSync(temporary, file)
    return file
  } finally {
    rmSync(temporary, { force: true })
  }
}

export function openDatabase(env, { ephemeral = false } = {}) {
  const directory = resolve(env.FILEUPRA_DATA_DIR || '.data')
  const backups = resolve(env.FILEUPRA_BACKUP_DIR || join(directory, 'backups'))
  if (!ephemeral) mkdirSync(directory, { recursive: true })
  const db = new DatabaseSync(ephemeral ? ':memory:' : join(directory, 'fileupra.sqlite'))
  try {
    db.exec('PRAGMA busy_timeout = 3000; PRAGMA journal_mode = WAL')
    const version = db.prepare('PRAGMA user_version').get().user_version
    if (version > 1) throw new Error('Для этой версии базы требуется обновить FileUpra.')
    if (version === 0) {
      if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'report'").get()) dailyBackup(db, backups)
      db.exec('BEGIN IMMEDIATE')
      if (db.prepare('PRAGMA user_version').get().user_version === 0) {
        db.exec(`
          CREATE TABLE IF NOT EXISTS report (date TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS schedule (month TEXT PRIMARY KEY, payload TEXT NOT NULL, revision INTEGER NOT NULL);
          ALTER TABLE report ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
        `)
        db.exec(payrollSchema)
        // Preserve the formerly positional forecast rule under the employee's stable key.
        const last = db.prepare('SELECT payload FROM report ORDER BY date DESC LIMIT 1').get()
        const key = last && JSON.parse(last.payload).employees?.filter(person => !person.manager)[4]?.key
        if (key) db.prepare('UPDATE payroll_config SET shift_forecast_key = ? WHERE id = 1').run(key)
        db.exec('PRAGMA user_version = 1')
      }
      db.exec('COMMIT')
    }
    if (ephemeral) return { db, close: () => db.close() }
    dailyBackup(db, backups)
    const timer = setInterval(() => {
      try { dailyBackup(db, backups) } catch (error) { console.error('Ошибка резервного копирования FileUpra:', error.message) }
    }, 60_000).unref()
    return { db, close() { clearInterval(timer); db.close() } }
  } catch (error) {
    db.close()
    throw error
  }
}

export function readPayrollSettings(db) {
  const config = db.prepare('SELECT region, staff_count AS staffCount, shift_forecast_key AS shiftForecastKey FROM payroll_config WHERE id = 1').get()
  if (!config) throw new Error('В базе отсутствуют параметры мотивации.')
  const grades = db.prepare('SELECT role, minimum, amount FROM payroll_grade ORDER BY minimum').all()
  const bands = db.prepare('SELECT role, start_percent AS start, rate FROM payroll_band ORDER BY start_percent').all()
  for (const role of ['manager', 'seller']) {
    config[role] = { grades: grades.filter(row => row.role === role), bands: bands.filter(row => row.role === role) }
  }
  return config
}
