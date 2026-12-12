import { randomBytes } from 'node:crypto'
import { generateRegistrationOptions, generateAuthenticationOptions, verifyRegistrationResponse, verifyAuthenticationResponse } from './webauthn.mjs'

export function accessManager(db, sessions, RequestError) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, at TEXT, device TEXT, action TEXT);
    CREATE TABLE IF NOT EXISTS passkeys (id TEXT PRIMARY KEY, rp TEXT, publicKey BLOB, counter INTEGER, device TEXT);
    CREATE TABLE IF NOT EXISTS report_history (date TEXT, revision INTEGER, payload TEXT, updated_at TEXT, PRIMARY KEY(date,revision));
    CREATE TRIGGER IF NOT EXISTS archive_report BEFORE UPDATE ON report BEGIN
      INSERT INTO report_history VALUES (OLD.date,OLD.revision,OLD.payload,OLD.updated_at);
    END;
    CREATE VIEW IF NOT EXISTS report_versions AS
      SELECT date,revision,payload,updated_at FROM report UNION ALL SELECT date,revision,payload,updated_at FROM report_history;
  `)
  const pending = new Map()
  const records = new Map()
  function audit(req, action) {
    const ua = req.headers['user-agent'] || ''
    const device = [ua.match(/Android|iPhone|iPad|Windows|Macintosh|Linux/)?.[0], ua.match(/Edg|Firefox|Chrome|Safari/)?.[0]].filter(Boolean).join(' ') || 'Браузер'
    db.prepare('INSERT INTO events(at,device,action) VALUES (?,?,?)').run(new Date().toISOString(),device,action)
    db.exec('DELETE FROM events WHERE id <= (SELECT max(id) - 300 FROM events)')
    return device
  }
  function clean() {
    for (const [k,v] of pending) if (v.until < Date.now()) pending.delete(k)
    for (const [k,v] of sessions) if (v <= Date.now()) sessions.delete(k)
    for (const k of records.keys()) if (!sessions.has(k)) records.delete(k)
  }
  function issue(req, method) {
    clean()
    const token = randomBytes(32).toString('base64url')
    sessions.set(token, Date.now()+30*86400000)
    records.set(token,{device:audit(req,method),at:new Date().toISOString()})
    return {token}
  }
  async function handle(action, req, data, token, remote) {
    clean()
    const logged = sessions.has(token)
    const requireLogin = () => { if (!logged) throw new RequestError(401,'Войдите заново.') }
    if (action === 'GET /api/access') {
      requireLogin()
      return {devices:[...records].map(([key,v])=>({...v,current:key===token})),
        events:db.prepare('SELECT * FROM events ORDER BY id DESC LIMIT 30').all(),
        keys:db.prepare('SELECT device FROM passkeys').all() }
    }
    if (action === 'POST /api/access/clear') {
      requireLogin()
      if (data.keys) db.exec('DELETE FROM passkeys')
      sessions.clear()
      pending.clear()
      audit(req,data.keys?'Удалены ключи и завершены сеансы':'Все сеансы завершены')
      return {ok:true}
    }
    const origin = remote?.origin
    if (!origin || req.headers.origin !== origin || !origin.startsWith('https://')) throw new RequestError(403,'Ключи доступны на сайте Pages.')
    const rpID = new URL(origin).hostname
    const register = data.register === true
    if (register) requireLogin()
    if (action === 'POST /api/access/start') {
      if (pending.size >= 100) throw new RequestError(429,'Попробуйте через минуту.')
      const options = register
        ? await generateRegistrationOptions({rpName:'FileUpra',rpID,userName:'Управляющий',userID:Buffer.from('fileupra-owner'),attestationType:'none',
          authenticatorSelection:{residentKey:'required',userVerification:'required'},
          excludeCredentials:db.prepare('SELECT id FROM passkeys WHERE rp=?').all(rpID)})
        : await generateAuthenticationOptions({rpID,userVerification:'required'})
      pending.set(options.challenge,{register,token:register?token:null,until:Date.now()+120000})
      return options
    }
    if (action !== 'POST /api/access/finish') throw new RequestError(404,'Нет такого действия.')
    const challenge = pending.get(data.challenge)
    pending.delete(data.challenge)
    if (!challenge || challenge.register!==register || (register && challenge.token!==token)) throw new RequestError(400,'Начните заново.')
    const params={response:data.result,expectedChallenge:data.challenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true}
    try {
      if (register) {
        const check=await verifyRegistrationResponse(params)
        if (!check.verified || !sessions.has(token)) throw Error()
        const c=check.registrationInfo.credential
        db.prepare('INSERT INTO passkeys VALUES(?,?,?,?,?)').run(c.id,rpID,c.publicKey,c.counter,audit(req,'Добавлен ключ'))
        return {ok:true}
      }
      const credential=db.prepare('SELECT id,publicKey,counter FROM passkeys WHERE id=? AND rp=?').get(data.result.id,rpID)
      if (!credential) throw Error()
      const check=await verifyAuthenticationResponse({...params,credential})
      if (!check.verified || !db.prepare('UPDATE passkeys SET counter=? WHERE id=? AND counter=?').run(check.authenticationInfo.newCounter,credential.id,credential.counter).changes) throw Error()
      return issue(req,'Вход по ключу')
    } catch { throw new RequestError(400,'Ключ не подтверждён. Попробуйте ещё раз.') }
  }
  return {handle, issue, audit}
}
