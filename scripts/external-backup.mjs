import { randomUUID } from 'node:crypto'
import { renameSync, readdirSync, realpathSync, rmSync, statfsSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { backup, DatabaseSync } from 'node:sqlite'

const day = 86400000
const prefix = 'fileupra-backup-'
const namePattern = /^fileupra-backup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-f0-9-]{36}\.sqlite$/

function snapshots(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isFile() && namePattern.test(entry.name))
    .map(entry => join(dir, entry.name)).sort()
}

function checkedNumber(value, fallback, min) {
  const num = Number(value ?? fallback)
  if (!Number.isSafeInteger(num) || num < min) throw new Error('Проверьте числовые параметры резервного копирования.')
  return num
}

function verifyFile(path) {
  const database = new DatabaseSync(path, { readOnly: true })
  try {
    const integrity = database.prepare('PRAGMA integrity_check').all()
    if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') throw new Error('Повреждён снимок SQLite.')
    for (const table of ['report', 'schedule']) database.prepare('SELECT 1 FROM ' + table + ' LIMIT 1').get()
  } finally { database.close() }
}

export async function externalBackup(mode, env) {
  if (!['create', 'check'].includes(mode)) throw new Error('Использование: external-backup.mjs create|check')
  if (!env.FILEUPRA_EXTERNAL_BACKUP_DIR) throw new Error('Укажите существующий внешний каталог FILEUPRA_EXTERNAL_BACKUP_DIR.')
  const dir = realpathSync(env.FILEUPRA_EXTERNAL_BACKUP_DIR)
  const minFree = checkedNumber(env.FILEUPRA_BACKUP_MIN_FREE_MIB, 128, 0) * 1024 ** 2
  const space = statfsSync(dir)
  if (space.bavail * space.bsize < minFree) throw new Error('Недостаточно места для внешней копии.')
  if (mode === 'check') {
    const latest = snapshots(dir).at(-1)
    const maxAge = checkedNumber(env.FILEUPRA_BACKUP_MAX_AGE_HOURS, 36, 1)
    if (!latest || Date.now() - statSync(latest).mtimeMs > maxAge * 3600000) throw new Error('Актуальная внешняя копия отсутствует.')
    verifyFile(latest)
    return latest
  }
  const retention = checkedNumber(env.FILEUPRA_BACKUP_RETENTION_DAYS, 30, 1)
  const source = realpathSync(join(resolve(env.FILEUPRA_DATA_DIR || '.data'), 'fileupra.sqlite'))
  const stamp = new Date().toISOString().replaceAll(':', '-').replace('.', '-')
  const target = join(dir, prefix + stamp + '-' + randomUUID() + '.sqlite')
  const temp = join(dir, '.fileupra-' + randomUUID() + '.tmp')
  const database = new DatabaseSync(source, { readOnly: true })
  try {
    await backup(database, temp)
    verifyFile(temp)
    renameSync(temp, target)
  } finally {
    database.close()
    rmSync(temp, { force: true })
  }
  const cutoff = Date.now() - retention * day
  for (const file of snapshots(dir)) {
    if (file !== target && statSync(file).mtimeMs < cutoff) rmSync(file)
  }
  return target
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(await externalBackup(process.argv[2], process.env)) }
  catch (error) { console.error('FileUpra:', error.message); process.exitCode = 1 }
}
