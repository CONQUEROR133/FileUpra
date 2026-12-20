import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Only the package version and revision are exposed. The fingerprint verifies
// that a copied dist belongs to the API code running on the tablet.
const apiFiles = ['package.json', 'server/api.js', 'server/game.js', 'src/growth.js', 'src/earnings.js', 'server/access.js', 'server/database.js', 'server/index.js',
  'server/payroll-schema.sql', 'server/release.js', 'src/model.js', 'src/payroll.js', 'src/forecast-summary.js', 'src/pulse.js', 'src/sales-analysis.js']

function serverFingerprint(root) {
  const hash = createHash('sha256')
  for (const file of apiFiles) {
    hash.update(file).update('\0').update(readFileSync(join(root, file), 'utf8').replace(/\r\n/g, '\n')).update('\0')
  }
  return hash.digest('hex')
}

function packageVersion(root) {
  return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
}

export function buildRelease(root, env) {
  let sha = env.FILEUPRA_BUILD_SHA || env.GITHUB_SHA || ''
  let dirty = false
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  try {
    if (git('rev-parse', '--show-prefix') === '') {
      sha = git('rev-parse', 'HEAD')
      dirty = Boolean(git('status', '--porcelain'))
    }
  } catch { /* An exported source archive may supply its revision explicitly. */ }
  return { version: packageVersion(root), sha: /^[a-f\d]{40}(?:[a-f\d]{24})?$/i.test(sha) ? sha.toLowerCase() : null,
    dirty, apiFingerprint: serverFingerprint(root) }
}

export function releaseLabel({ version, sha, dirty }) {
  return version + (sha ? ' (' + sha.slice(0, 12) + (dirty ? '+local' : '') + ')' : '')
}

export function installedRelease(root) {
  const version = packageVersion(root)
  let manifest
  try { manifest = JSON.parse(readFileSync(join(root, 'dist', 'release.json'), 'utf8')) } catch { return version }
  if (manifest.version !== version || manifest.apiFingerprint !== serverFingerprint(root)) return version + ' (unverified)'
  if (!/^[a-f\d]{40}(?:[a-f\d]{24})?$/i.test(manifest.sha ?? '')) return version
  return releaseLabel(manifest)
}
