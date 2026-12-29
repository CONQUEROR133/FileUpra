import './styles.css'
import { security } from './security.js'

const remoteApi = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '')
const apiBase = `${remoteApi}/api`
const login = requiredControl('#login', HTMLDialogElement)
const loginForm = requiredControl('#login form', HTMLFormElement)
const password = requiredControl('#login [name=password]', HTMLInputElement)
const submit = requiredControl('#login .button-primary', HTMLButtonElement)
const loginStatus = requiredElement('[data-login-status]')
const tokenKey = `fileupra-session:${apiBase}`
/** @type {string|null} */
let token = null
/** @template {HTMLElement} T @param {string} selector @param {new () => T} Type */
function requiredControl(selector, Type) {
  const element = document.querySelector(selector)
  if (!(element instanceof Type)) throw new Error('Нет элемента интерфейса ' + selector)
  return element
}
/** @param {string} selector */
function requiredElement(selector) {
  return requiredControl(selector, HTMLElement)
}
const logout = requiredControl('[data-logout]', HTMLButtonElement)
requiredElement('[data-client-release]').textContent = __FILEUPRA_CLIENT_RELEASE__
const apiRelease = requiredElement('[data-api-release]')
const startup = requiredElement('[data-startup]')

/** @param {string} message @param {string} label @param {() => void} retry */
function storageError(message, label, retry) {
  startup.dataset.storageError = ''
  startup.hidden = false
  requiredElement('[data-startup] p').textContent = message
  const link = requiredElement('[data-startup] a')
  link.textContent = label
  link.onclick = event => {
    event.preventDefault()
    retry()
  }
  link.focus()
}

/** @param {string|null} [previous] */
function clearSession(previous = token) {
  if (!previous) return
  token = null
  try {
    // A retry must not remove a newer session created in another tab.
    if (localStorage.getItem(tokenKey) === previous) localStorage.removeItem(tokenKey)
  } catch {
    // Reloading could re-open the old session if the server was offline.
    document.body.replaceChildren(startup)
    document.title = 'УПРА'
    storageError('Не удалось удалить данные входа. Разрешите сайту сохранять данные в браузере и повторите выход.',
      'Повторить выход на устройстве', () => clearSession(previous))
    return
  }
  location.reload()
}

window.addEventListener('storage', event => {
  if (startup.hasAttribute('data-storage-error') || (event.key !== tokenKey && event.key !== null)) return
  try {
    if (localStorage.getItem(tokenKey) !== token) location.reload()
  } catch {
    if (token) clearSession()
  }
})

/** @param {string} path @param {{method?: string, data?: unknown, signal?: AbortSignal}} [options]
 * @param {string|null} [sentToken] */
async function api(path, { method = 'GET', data, signal } = {}, sentToken = token) {
  const unavailable = 'Сервер УПРА недоступен. Проверьте подключение к интернету и повторите попытку.'
  // Bound reads, including the history check before saving. Keep explicit deadlines and writes intact.
  const requestSignal = signal ?? (method === 'GET' ? AbortSignal.timeout(15000) : undefined)
  const requestError = () => new Error(method === 'GET' && requestSignal?.reason?.name === 'TimeoutError'
    ? 'Сервер УПРА не ответил вовремя. Повторите попытку.'
    : unavailable)
  let response
  const headers = {}
  if (data) headers['Content-Type'] = 'application/json'
  if (sentToken && path !== '/login') headers.Authorization = `Bearer ${sentToken}`
  try {
    response = await fetch(`${apiBase}${path}`, {
      method,
      headers,
      body: data ? JSON.stringify(data) : undefined,
      cache: 'no-store',
      signal: requestSignal,
    })
  } catch {
    if (path !== '/login') throw requestError()
    const message = signal?.aborted ? 'Сервер не ответил за 15 секунд.'
      : navigator.onLine === false ? 'Нет подключения к интернету.'
      : 'Браузер не смог связаться с сервером УПРА.'
    throw Object.assign(new Error(message), { connection: true })
  }

  if (!response.headers.get('Content-Type')?.includes('application/json')) {
    if (path === '/login') throw Object.assign(
      new Error(`Вместо ответа УПРА получен другой ответ (HTTP ${response.status}).`), { connection: true })
    throw new Error(unavailable)
  }
  let result
  try {
    result = await response.json()
  } catch {
    if (path !== '/login') throw requestError()
    throw Object.assign(new Error(signal?.aborted ? 'Сервер не ответил за 15 секунд.' : 'Ответ сервера получен не полностью.'), { connection: true })
  }
  if (response.ok && sentToken && path !== '/login') {
    apiRelease.textContent = response.headers.get('X-FileUpra-Release') || 'версия неизвестна'
  }
  if (!response.ok) {
    if (response.status === 401 && path !== '/login' && path !== '/logout' && sentToken === token) {
      clearSession()
    }
    throw Object.assign(new Error(result.error || 'Не удалось получить данные.'), { status: response.status })
  }
  return result
}

const shell = requiredElement('.app-shell')
const pending = requiredElement('[data-opening]')
let opening = false
async function openWorkspace() {
  if (opening || !token) return
  opening = true
  pending.hidden = false
  try {
    const { startWorkspace } = await import('./workspace.js')
    if (!token) return
    startWorkspace(api, () => Boolean(token))
    shell.hidden = false
    requiredElement('.menu-toggle').hidden = false
    logout.hidden = false
    pending.hidden = true
  } catch {
    requiredElement('[data-opening] [role=status]').textContent = 'Не удалось открыть разделы. Проверьте подключение и обновите страницу.'
    const retry = requiredElement('[data-opening] button')
    retry.hidden = false
    retry.onclick = () => location.reload()
    pending.append(logout)
    logout.hidden = false
    retry.focus()
  }
}

/** @param {string|null} value */
async function endServerSession(value) {
  try {
    const result = await api('/logout', { method: 'POST', signal: AbortSignal.timeout(7000) }, value)
    return result?.signedOut === true
  } catch (error) {
    return error instanceof Error && 'status' in error && error.status === 401
  }
}

logout.addEventListener('click', async () => {
  logout.disabled = true
  if (!await endServerSession(token)) {
    try {
      sessionStorage.setItem('fileupra-logout-notice', 'Вы вышли на этом устройстве. Сервер не подтвердил отзыв сеанса.')
    } catch { /* The optional notice must not prevent local logout. */ }
  }
  clearSession()
})
/** @param {{token?: unknown}} session */
async function enter(session) {
  if (typeof session?.token !== 'string' || !session.token) throw new Error('Сервер не подтвердил вход. Повторите попытку.')
  try {
    localStorage.setItem(tokenKey, session.token)
  } catch {
    // The full session may not fit even when the small startup probe succeeded.
    loginForm.reset()
    loginStatus.textContent = 'Не удалось сохранить вход. Завершаем сеанс…'
    const ended = await endServerSession(session.token)
    if (!token) {
      loginStatus.textContent = 'Разрешите сайту сохранять данные или освободите место в браузере и войдите снова.' +
        (ended ? '' : ' Сервер не подтвердил завершение сеанса.')
      password.focus()
    }
    return
  }
  token = session.token
  loginForm.reset()
  loginStatus.textContent = ''
  login.close()
  void openWorkspace()
}
login.addEventListener('cancel', event => event.preventDefault())
const connectionCheck = document.createElement('button')
connectionCheck.type = 'button'
connectionCheck.className = 'button button-quiet'
connectionCheck.textContent = 'Проверить связь'
connectionCheck.onclick = async () => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  submit.disabled = connectionCheck.disabled = true
  loginStatus.textContent = 'Проверяем связь без отправки пароля…'
  try {
    const probe = await fetch(apiBase + '/goals', {
      signal: controller.signal, credentials: 'omit', cache: 'no-store', redirect: 'error',
    })
    if (probe.status === 401 && probe.headers.get('content-type')?.includes('application/json')) {
      loginStatus.textContent = 'Сервер отвечает. Попробуйте войти ещё раз. Если ошибка повторится, откройте сайт в обычной вкладке браузера.'
    } else {
      loginStatus.textContent = `Неожиданный ответ при проверке связи (HTTP ${probe.status}).`
    }
  } catch {
    loginStatus.textContent = 'Сервер недоступен из этой сети или браузера. Переключитесь между Wi-Fi и мобильным интернетом и проверьте связь снова.'
  } finally {
    clearTimeout(timer)
    submit.disabled = connectionCheck.disabled = false
  }
}
loginForm.addEventListener('submit', async event => {
  event.preventDefault()
  if (submit.disabled) return
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  connectionCheck.remove()
  loginStatus.textContent = 'Входим в УПРА…'
  submit.disabled = true
  try {
    const session = await api('/login', { method: 'POST', data: { password: password.value }, signal: controller.signal })
    await enter(session)
  } catch (error) {
    loginStatus.textContent = error instanceof Error ? error.message : 'Не удалось войти. Повторите попытку.'
    if (error instanceof Error && 'connection' in error && error.connection) loginStatus.before(connectionCheck)
  } finally {
    clearTimeout(timer)
    submit.disabled = false
  }
})
function start() {
  try {
    token = localStorage.getItem(tokenKey)
    if (!token) {
      // Check write access before requesting a session, without touching other tabs' tokens.
      const probe = 'fileupra-storage-test:' + Date.now()
      localStorage.setItem(probe, '1')
      localStorage.removeItem(probe)
    }
  } catch {
    storageError('Для входа разрешите сайту сохранять данные в браузере или освободите место. Затем обновите страницу.',
      'Обновить страницу', () => location.reload())
    return
  }
  security(api, clearSession, enter)
  if (!token) {
    try {
      loginStatus.textContent = sessionStorage.getItem('fileupra-logout-notice') || ''
      sessionStorage.removeItem('fileupra-logout-notice')
    } catch { /* The sign-in form does not depend on sessionStorage. */ }
    login.showModal()
  }
  startup.hidden = true
  void openWorkspace()
}
start()
