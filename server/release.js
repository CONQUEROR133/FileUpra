import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// The same runtime path contains the entry module in a checkout and its
// self-contained bundle on Termux. Verify both layouts against the build.
const apiFiles = [
  'package.json', 'server/access.js', 'server/analytics.js', 'server/api.js', 'server/database.js',
  'server/game.js', 'server/index.js', 'server/payroll-schema.sql',
  'server/release.js', 'server/webauthn.mjs', 'src/calendar.js', 'src/earnings.js',
  'src/forecast-summary.js', 'src/growth.js', 'src/model.js', 'src/payroll.js',
  'src/payroll-math.js', 'src/pulse.js', 'src/sales-analysis.js',
]

function serverFingerprint(root, packed = false) {
  const hash = createHash('sha256')
  for (const file of apiFiles) {
    const standalone = file === 'server/webauthn.mjs' || file === 'src/payroll-math.js'
    const source = packed && standalone ? 'dist-server/' + file.split('/').at(-1) : file
    hash.update(file).update('\0').update(readFileSync(join(root, source), 'utf8').replace(/\r\n/g, '\n')).update('\0')
  }
  return hash.digest('hex')
}

function packageVersion(root) {
  return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
}

function isRevision(value) {
  return typeof value === 'string' && /^[a-f\d]{40}(?:[a-f\d]{24})?$/i.test(value)
}

export function buildRelease(root, env, packed = false) {
  let sha = env.FILEUPRA_BUILD_SHA || env.GITHUB_SHA || ''
  let dirty = false
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  try {
    if (git('rev-parse', '--show-prefix') === '') {
      sha = git('rev-parse', 'HEAD')
      dirty = Boolean(git('status', '--porcelain'))
    }
  } catch { /* An exported source archive may supply its revision explicitly. */ }
  return { version: packageVersion(root), sha: isRevision(sha) ? sha.toLowerCase() : null,
    dirty, apiFingerprint: serverFingerprint(root),
    packedApiFingerprint: packed ? serverFingerprint(root, true) : undefined }
}

export function releaseLabel({ version, sha, dirty }) {
  return version + (isRevision(sha) ? ' (' + sha.slice(0, 12) + (dirty ? '+local' : '') + ')' : '')
}

export function installedRelease(root) {
  const version = packageVersion(root)
  let manifest
  try { manifest = JSON.parse(readFileSync(join(root, 'dist', 'release.json'), 'utf8')) } catch { return version }
  const fingerprint = serverFingerprint(root)
  if (manifest?.version !== version ||
      (fingerprint !== manifest.apiFingerprint && fingerprint !== manifest.packedApiFingerprint)) {
    return version + ' (unverified)'
  }
  return releaseLabel(manifest)
}
