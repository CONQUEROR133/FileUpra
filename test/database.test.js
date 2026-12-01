import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'vitest'
import { dailyBackup, openDatabase, readPayrollSettings } from '../server/database.js'
import { today } from '../src/model.js'

test('миграция v0.1 сохраняет отчёты, графики и настройки при повторном запуске', t => {
  const dir = mkdtempSync(join(tmpdir(), 'fileupra-migration-'))
  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const old = new DatabaseSync(join(dir, 'fileupra.sqlite'))
  // Schema at c2c2008 (v0.1).
  old.exec(`CREATE TABLE report (date TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE schedule (month TEXT PRIMARY KEY, payload TEXT NOT NULL, revision INTEGER NOT NULL);`)
  const payload = JSON.stringify({ employees: Array.from({ length: 5 }, (_, i) => ({ key: 'seller' + i })) })
  old.prepare('INSERT INTO report VALUES (?, ?, ?)').run('2026-10-12', payload, 'original')
  old.prepare('INSERT INTO schedule VALUES (?, ?, ?)').run('2026-10', '[]', 7)
  old.close()
  const env = { FILEUPRA_DATA_DIR: dir }
  const first = openDatabase(env)
  try {
    assert.equal(first.db.prepare('SELECT revision FROM report').get().revision, 1)
    assert.equal(readPayrollSettings(first.db).shiftForecastKey, 'seller4')
    first.db.exec("UPDATE payroll_config SET staff_count = 8; UPDATE payroll_grade SET amount = 12345 WHERE role = 'seller' AND minimum=1000000")
    const snapshot = dailyBackup(first.db, join(dir, 'backups'), '2099-01-02')
    const restored = new DatabaseSync(snapshot, { readOnly: true })
    try {
      assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
      assert.equal(readPayrollSettings(restored).staffCount, 8)
      assert.equal(restored.prepare('SELECT payload FROM report').get().payload, payload)
      assert.equal(restored.prepare('SELECT revision FROM schedule').get().revision, 7)
    } finally { restored.close() }
  } finally { first.close() }
  const reopened = openDatabase(env)
  try {
    const settings = readPayrollSettings(reopened.db)
    assert.equal(settings.staffCount, 8)
    assert.equal(settings.seller.grades[0].amount, 12345)
    const original = new DatabaseSync(join(dir, 'backups', `db_${today()}.sqlite`), { readOnly: true })
    try {
      assert.equal(original.prepare('PRAGMA user_version').get().user_version, 0)
      assert.equal(original.prepare('SELECT updated_at FROM report').get().updated_at, 'original')
    } finally { original.close() }
  } finally { reopened.close() }
})
