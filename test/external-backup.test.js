import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, existsSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'vitest'
import { externalBackup } from '../scripts/external-backup.mjs'
import { openDatabase } from '../server/database.js'

test('внешний снимок восстанавливает отчёт и график, проверяет возраст и срок хранения', async t => {
  const root = mkdtempSync(join(tmpdir(), 'fileupra-external-'))
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const destination = join(root, 'external')
  mkdirSync(destination)
  const env = { FILEUPRA_DATA_DIR: join(root, 'source'), FILEUPRA_EXTERNAL_BACKUP_DIR: destination }
  const { db, close } = openDatabase(env)
  try {
    db.prepare('INSERT INTO report(date,payload,updated_at) VALUES (?,?,?)').run('2026-02-01', '{"store":"Demo"}', '2026-02-01')
    db.prepare('INSERT INTO schedule(month,payload,revision) VALUES (?,?,?)').run('2026-02', '[]', 3)
    const first = await externalBackup('create', env)
    assert.equal(await externalBackup('check', env), first)
    const restored = new DatabaseSync(first, { readOnly: true })
    try {
      assert.equal(restored.prepare('SELECT payload FROM report').get().payload, '{"store":"Demo"}')
      assert.equal(restored.prepare('SELECT revision FROM schedule').get().revision, 3)
    } finally { restored.close() }
    const old = new Date(Date.now() - 40 * 86400000)
    utimesSync(first, old, old)
    await assert.rejects(externalBackup('check', env), /Актуальная/)
    const other = join(destination, 'manual.sqlite')
    writeFileSync(other, 'keep')
    utimesSync(other, old, old)
    await externalBackup('create', env)
    assert.equal(existsSync(first), false)
    assert.equal(existsSync(other), true)
    await assert.rejects(externalBackup('check', { ...env, FILEUPRA_BACKUP_MIN_FREE_MIB: '99999999' }), /места/)
  } finally { close() }
})
