import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'
import { buildRelease, installedRelease, releaseLabel } from '../server/release.js'

const revision = 'ab12'.repeat(10)

test.skipIf(!existsSync('.git'))('в рабочей копии используется текущая ревизия Git, даже если передана другая', () => {
  const expected = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const release = buildRelease(process.cwd(), { FILEUPRA_BUILD_SHA: revision })
  assert.equal(release.sha, expected)
  assert.equal(release.dirty, Boolean(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()))
})

// Model an exported checkout outside Git. Only the two packed files need stand-ins.
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'fileupra-release-'))
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  for (const dir of ['src', 'server']) cpSync(dir, join(root, dir), { recursive: true })
  for (const dir of ['dist', 'dist-server']) mkdirSync(join(root, dir))
  const write = (file, value) => writeFileSync(join(root, file), value)
  write('package.json', JSON.stringify({ version: '1.2.3' }))
  write('dist-server/webauthn.mjs', '// packed WebAuthn')
  write('dist-server/payroll-math.js', '// packed payroll')
  const manifest = buildRelease(root, { FILEUPRA_BUILD_SHA: revision.toUpperCase() }, true)
  const install = value => write('dist/release.json', JSON.stringify(value))
  return { root, manifest, write, install }
}

test('исходный и автономный комплекты подтверждают одну версию, смешанный комплект отклоняется', t => {
  const { root, manifest, install, write } = fixture(t)
  assert.equal(manifest.sha, revision)
  assert.notEqual(manifest.apiFingerprint, manifest.packedApiFingerprint)
  install(manifest)
  const expected = '1.2.3 (ab12ab12ab12)'
  assert.equal(installedRelease(root), expected)
  copyFileSync(join(root, 'dist-server/webauthn.mjs'), join(root, 'server/webauthn.mjs'))
  assert.equal(installedRelease(root), '1.2.3 (unverified)')
  copyFileSync(join(root, 'dist-server/payroll-math.js'), join(root, 'src/payroll-math.js'))
  assert.equal(installedRelease(root), expected)
  write('server/analytics.js', '// changed after build')
  assert.equal(installedRelease(root), '1.2.3 (unverified)')
})

test('неполный или повреждённый манифест не останавливает запуск и не подтверждает чужую версию', t => {
  const { root, manifest, install, write } = fixture(t)
  assert.equal(installedRelease(root), '1.2.3')
  write('dist/release.json', '{')
  assert.equal(installedRelease(root), '1.2.3')
  for (const invalid of [null, [], {}, { ...manifest, version: '0.0.1' }]) {
    install(invalid)
    assert.equal(installedRelease(root), '1.2.3 (unverified)')
  }
})

test('изменение общего календаря требует новой проверки сборки', t => {
  const { root, manifest, install, write } = fixture(t)
  install(manifest)
  assert.equal(installedRelease(root), '1.2.3 (ab12ab12ab12)')
  write('src/calendar.js', '// changed after build')
  assert.equal(installedRelease(root), '1.2.3 (unverified)')
})

test('метка сборки принимает только строку SHA целиком и отмечает локальные изменения', t => {
  const { root, manifest, install } = fixture(t)
  for (const sha of [null, [revision], revision.slice(0, 12), 'z'.repeat(40)]) {
    install({ ...manifest, sha })
    assert.equal(installedRelease(root), '1.2.3')
    assert.equal(buildRelease(root, { GITHUB_SHA: sha }).sha, null)
  }
  const extended = buildRelease(root, { GITHUB_SHA: 'F'.repeat(64) })
  assert.equal(extended.sha, 'f'.repeat(64))
  assert.equal(releaseLabel({ ...extended, dirty: true }), '1.2.3 (ffffffffffff+local)')
  assert.equal(releaseLabel(buildRelease(root, {})), '1.2.3')
})
