import './styles.css'
import { security } from './security.js'

const remoteApi = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '')
const apiBase = `${remoteApi}/api`
const login = requiredElement('#login')
if (!(login instanceof HTMLDialogElement)) throw new Error('Окно входа недоступно')
const tokenKey = `fileupra-session:${apiBase}`
let token = null
/** @param {string} selector */
function requiredElement(selector) {
  const element = document.querySelector(selector)
  if (!(element instanceof HTMLElement)) throw new Error('Нет элемента интерфейса ' + selector)
  return element
}
const logout = requiredElement('[data-logout]')
requiredElement('[data-client-release]').textContent = __FILEUPRA_CLIENT_RELEASE__
const apiRelease = requiredElement('[data-api-release]')

function clearSession() {
  if (localStorage.getItem(tokenKey) === token) localStorage.removeItem(tokenKey)
  token = null
  location.reload()
}

window.addEventListener('storage', event => {
  if ((event.key === tokenKey || event.key === null) && localStorage.getItem(tokenKey) !== token) location.reload()
})

async function api(path, { method = 'GET', data, signal } = {}) {
  const unavailable = 'Сервер УПРА недоступен. Проверьте подключение к интернету и повторите попытку.'
  let response
  const sentToken = token
  const headers = {}
  if (data) headers['Content-Type'] = 'application/json'
  if (sentToken && path !== '/login') headers.Authorization = `Bearer ${sentToken}`
  try {
    response = await fetch(`${apiBase}${path}`, {
      method,
      headers,
      body: data ? JSON.stringify(data) : undefined,
      cache: 'no-store',
      signal,
    })
  } catch {
    if (path !== '/login') throw new Error(unavailable)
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
    if (path !== '/login') throw new Error(unavailable)
    throw Object.assign(new Error(signal?.aborted ? 'Сервер не ответил за 15 секунд.' : 'Ответ сервера получен не полностью.'), { connection: true })
  }
  if (response.ok && sentToken && path !== '/login') {
    apiRelease.textContent = response.headers.get('X-FileUpra-Release') || 'версия неизвестна'
  }
  if (!response.ok) {
    if (response.status === 401 && path !== '/login' && sentToken === token) {
      clearSession()
    }
    const error = new Error(result.error || 'Не удалось получить данные.')
    error.status = response.status
    throw error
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

logout.addEventListener('click', async () => {
  logout.disabled = true
  try {
    await api('/logout', { method: 'POST', signal: AbortSignal.timeout(7000) })
  } catch (error) {
    if (error.status !== 401) {
      try {
        sessionStorage.setItem('fileupra-logout-notice', 'Вы вышли на этом устройстве. Сервер не подтвердил отзыв сеанса.')
      } catch { /* The optional notice must not prevent local logout. */ }
    }
  } finally {
    clearSession()
  }
})
function enter(session) {
  if (typeof session?.token !== 'string' || !session.token) throw new Error('Сервер не подтвердил вход. Повторите попытку.')
  localStorage.setItem(tokenKey, session.token)
  token = session.token
  login.querySelector('form').reset()
  loginStatus.textContent = ''
  login.close()
  void openWorkspace()
}
login.addEventListener('cancel', event => event.preventDefault())
const loginStatus = login.querySelector('[data-login-status]')
const connectionCheck = document.createElement('button')
connectionCheck.type = 'button'
connectionCheck.className = 'button button-quiet'
connectionCheck.textContent = 'Проверить связь'
connectionCheck.onclick = async () => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  const submit = login.querySelector('.button-primary')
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
login.querySelector('form').addEventListener('submit', async event => {
  event.preventDefault()
  const form = event.currentTarget
  const button = form.querySelector('.button-primary')
  if (button.disabled) return
  const status = form.querySelector('[data-login-status]')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  connectionCheck.remove()
  status.textContent = 'Входим в УПРА…'
  button.disabled = true
  try {
    const session = await api('/login', { method: 'POST', data: { password: form.elements.password.value }, signal: controller.signal })
    enter(session)
  } catch (error) {
    status.textContent = error.message
    if (error.connection) status.before(connectionCheck)
  } finally {
    clearTimeout(timer)
    button.disabled = false
  }
})
function start() {
  const startup = requiredElement('[data-startup]')
  try {
    token = localStorage.getItem(tokenKey)
    if (!token) {
      // Check write access before requesting a session, without touching other tabs' tokens.
      const probe = 'fileupra-storage-test:' + Date.now()
      localStorage.setItem(probe, '1')
      localStorage.removeItem(probe)
    }
  } catch {
    startup.dataset.storageError = ''
    startup.querySelector('p').textContent = 'Для входа разрешите сайту сохранять данные в браузере или освободите место. Затем обновите страницу.'
    startup.querySelector('a').onclick = event => {
      event.preventDefault()
      location.reload()
    }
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
