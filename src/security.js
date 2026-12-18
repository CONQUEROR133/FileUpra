import { escapeHtml as esc } from './view-utils.js'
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
    login.querySelector('form').append(btn)
    btn.onclick=async()=>{
      btn.disabled=true
      try{enter(await useKey(false))}catch{login.querySelector('[data-login-status]').textContent='Ключ не подтверждён. Войдите по паролю.'}
      finally{btn.disabled=false}
    }
  }
  const dialog=document.createElement('dialog')
  dialog.className='sheet'
  document.body.append(dialog)
  const button=document.querySelector('[data-settings]')
  button.onclick=async()=>{
    dialog.innerHTML=`<form method="dialog"><button class="button button-quiet">Закрыть</button></form>
    <h2>Настройки</h2><button class="button button-quiet" data-theme>Сменить тему</button>
    <button class="button button-quiet" data-density>Компактный вид</button>
    <div data-devices></div>`
    dialog.showModal()
    for(const [key,selector] of [['night','theme'],['compact','density']]){
      dialog.querySelector('[data-'+selector+']').onclick=()=>localStorage.setItem('upra-'+key,String(document.documentElement.classList.toggle(key)))
    }
    const el=dialog.querySelector('[data-devices]')
    try {
      const {devices,events,keys}=await api('/access')
      el.innerHTML=`<h3>Активные сеансы</h3>${devices.map(d=>`<p>${esc(d.device)} · ${stamp(d.at)} ${d.current?' · этот сеанс':''}</p>`).join('')}
      <button class="button button-quiet" data-all>Завершить все сеансы</button>
      <h3>Ключи устройства · ${keys.length}</h3>
      ${supported?'<button class="button button-quiet" data-addkey>Добавить ключ для входа</button>':'Для регистрации откройте Pages в браузере с поддержкой ключей доступа.'}
      ${keys.length?'<button class="button button-quiet" data-clear>Удалить ключи и выйти везде</button>':''}
      <h3>Последние события · МСК</h3>${events.map(e=>`<p>${stamp(e.at)} · ${esc(e.device)} · ${esc(e.action)}</p>`).join('')}`
      el.onclick=async e=>{
        if(e.target.tagName!=='BUTTON')return
        try{
          if(e.target.hasAttribute('data-addkey')){
            await useKey(true);dialog.close();button.click();return
          }
          const keys=e.target.hasAttribute('data-clear')
          if(confirm(e.target.textContent+'?')){await post('clear',{keys});reset()}
        }catch{alert('Действие не выполнено. Проверьте подключение и подтверждение устройства.')}
      }
    }catch(e){el.textContent=e.message}
  }
  for(const key of ['night','compact'])document.documentElement.classList.toggle(key,localStorage.getItem('upra-'+key)==='true')
}
