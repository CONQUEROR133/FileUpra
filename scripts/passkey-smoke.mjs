import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function verifyPasskey(browser, root) {
  const { accessManager } = await import(pathToFileURL(join(root, 'server/access.js')).href)
  const db = new DatabaseSync(':memory:')
  const page = await browser.newPage()
  try {
    db.exec('CREATE TABLE report(date TEXT, revision INTEGER, payload TEXT, updated_at TEXT)')
    const sessions = new Map()
    const access = accessManager(db, sessions, Error)
    const origin = 'https://fileupra.test'
    const req = { headers: { origin } }
    const { token } = access.issue(req, 'Test')
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<title>Passkey</title>' }))
    await page.goto(origin)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('WebAuthn.enable')
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    })
    for (const register of [true, false]) {
      const call = (step, data) =>
        access.handle('POST /api/access/' + step, req, { register, ...data }, register ? token : undefined, { origin })
      const options = await call('start')
      const result = await page.evaluate(
        async ({ register, options }) => {
          const publicKey = register
            ? window.PublicKeyCredential.parseCreationOptionsFromJSON(options)
            : window.PublicKeyCredential.parseRequestOptionsFromJSON(options)
          const credential = register
            ? await window.navigator.credentials.create({ publicKey })
            : await window.navigator.credentials.get({ publicKey })
          return credential.toJSON()
        },
        { register, options },
      )
      const response = await call('finish', { result, challenge: options.challenge })
      if (register) assert.equal(response.ok, true)
      else assert.ok(response.token !== token && sessions.has(response.token))
    }
  } finally {
    db.close()
    await page.close()
  }
}
