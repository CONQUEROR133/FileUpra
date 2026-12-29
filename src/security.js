import { escapeHtml as esc, sheetHeading } from './view-utils.js'
import { readPreference, savePreference } from './preferences.js'
const switches=/** @type {const} */ ([['night','theme'],['compact','density']])
const stamp=v=>new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})

export function security(api,reset,enter){
  const login=document.querySelector('#login')
  const supported=location.protocol==='https:' && window.PublicKeyCredential?.parseCreationOptionsFromJSON && window.PublicKeyCredential?.parseRequestOptionsFromJSON
  const post=(path,data)=>api('/access/'+path,{method:'POST',data})
  async function useKey(register){
    const options=await post('start',{register})
    const publicKey=register?PublicKeyCredential.parseCreationOptionsFromJSON(options):PublicKeyCredential.parseRequestOptionsFromJSON(options)
    const result=register?await navigator.credentials.create({publicKey}):await navigator.credentials.get({publicKey})
    return post('finish',{register,challenge:options.challenge,result:result.toJSON()})
  }
  if(supported){
    const btn=document.createElement('button')
    btn.type='button';btn.className='button button-quiet';btn.textContent='Войти по ключу устройства'
    login.querySelector('[data-login-status]').before(btn)
    btn.onclick=async()=>{
      btn.disabled=true
      try{await enter(await useKey(false))}catch{login.querySelector('[data-login-status]').textContent='Ключ не подтверждён. Войдите по паролю.'}
      finally{btn.disabled=false}
    }
  }
  const dialog=document.createElement('dialog')
  dialog.className='sheet preferences'
  dialog.setAttribute('aria-labelledby','settings-title')
  document.body.append(dialog)
  const button=document.querySelector('[data-settings]')
  if(!(button instanceof HTMLButtonElement))throw new Error('Нет кнопки настроек')
  button.onclick=async()=>{
    dialog.innerHTML=`${sheetHeading('Настройки','settings-title')}
      <button class="preference" type="button" role="switch" data-theme>Тёмная тема</button>
      <button class="preference" type="button" role="switch" data-density>Компактный вид</button>
      <div class="status" role="status" data-preference-status></div>
      <div data-devices><p role="status">Загружаем список устройств…</p></div>`
    // The settings item disappears with the popover. Return focus to its visible trigger.
    const menu=document.querySelector('.menu-toggle')
    if(menu instanceof HTMLElement)menu.focus({preventScroll:true})
    dialog.showModal()
    dialog.scrollTop=0
    const note=dialog.querySelector('[data-preference-status]')
    for(const [key,selector] of switches){
      const control=dialog.querySelector('[data-'+selector+']')
      if(!(control instanceof HTMLButtonElement))continue
      const classes=document.documentElement.classList
      control.setAttribute('aria-checked',String(classes.contains(key)))
      control.onclick=()=>{
        const active=String(classes.toggle(key))
        control.setAttribute('aria-checked',active)
        const message=savePreference(key,active)
        if(note)note.textContent=message
      }
    }
    const el=dialog.querySelector('[data-devices]')
    try {
      const {devices,events,keys}=await api('/access')
      const session=d=>`<li><span>${esc(d.device)}${d.current?' · этот сеанс':''}</span><time>${stamp(d.at)}</time></li>`
      const active=devices.filter(d=>d.current)
      const other=devices.filter(d=>!d.current)
      el.innerHTML=`<section><h3>Активные сеансы · МСК <span>${devices.length}</span></h3>
        ${active.length?`<ul>${active.map(session).join('')}</ul>`:''}
        ${other.length?`<details><summary>Другие сеансы · ${other.length}</summary><ul>${other.map(session).join('')}</ul></details>`:''}
        <button type="button" data-all>Завершить все сеансы</button></section>
        <section><h3>Ключи устройства <span>${keys.length}</span></h3>
        ${supported?'<button type="button" data-addkey>Добавить ключ для входа</button>':'<p>Для добавления ключа откройте УПРА по HTTPS в браузере с поддержкой ключей доступа.</p>'}
        ${keys.length?'<button type="button" data-clear>Удалить ключи и выйти везде</button>':''}</section>
        <details><summary>Последние события · МСК</summary>
          ${events.length?`<ul>${events.map(e=>`<li><span>${esc(e.action)} · ${esc(e.device)}</span><time>${stamp(e.at)}</time></li>`).join('')}</ul>`:'<p>Событий пока нет</p>'}
        </details>`
      el.onclick=async e=>{
        if(e.target.tagName!=='BUTTON')return
        try{
          if(e.target.hasAttribute('data-addkey')){
            await useKey(true)
            if (!dialog.open || !dialog.contains(el)) return
            dialog.close();button.click();return
          }
          const keys=e.target.hasAttribute('data-clear')
          if(confirm(e.target.textContent+'?')){await post('clear',{keys});reset()}
        }catch{alert('Действие не выполнено. Проверьте подключение и подтверждение устройства.')}
      }
    }catch(e){el.textContent=e.message}
  }
  for(const [key] of switches)document.documentElement.classList.toggle(key,readPreference(key)==='true')
}
