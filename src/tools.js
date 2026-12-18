import { escapeHtml as esc } from './view-utils.js'
import { changeView, qualityView } from './analysis-view.js'
import { today } from './model.js'

const fmt=v=>Number.isFinite(v)?v.toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽':'—'
const stamp=v=>new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})
export function historyPanel(container,api,refresh) {
  const panel=document.createElement('details')
  panel.className='extra'
  panel.innerHTML=`<summary>История и сравнение отчётов</summary><label>Месяц <input type="month" value="${today().slice(0,7)}"></label><button class="button button-quiet">Обновить</button><div data-list></div>`
  container.querySelector('.screen-head').after(panel)
  const list=panel.querySelector('[data-list]')
  const month=panel.querySelector('input')
  let id=0
  async function load(){
    const n=++id
    list.textContent='Загружаем…'
    try {
      const {list:rows}=await api('/history?month='+month.value)
      if(n!==id)return
      if(!rows.length){list.textContent='За этот месяц отчётов нет.';return}
      const opts=rows.map((r,i)=>`<option value="${i}">${r.date.split('-').reverse().join('.')} · версия ${r.revision}${r.quality?.state==='ready'?' · с чеками':''}</option>`).join('')
      list.innerHTML=`<div class="numbers"><label>Показать<select>${opts}</select></label><label>Сравнить с<select>${opts}</select></label></div><div data-result></div>`
      const [a,b]=list.querySelectorAll('select')
      b.selectedIndex=Math.max(0,rows.findIndex((r,i)=>i>0 && r.store===rows[0].store))
      const result=list.querySelector('[data-result]')
      function draw(){
        const r=rows[a.value],old=rows[b.value],current=rows.find(x=>x.date===r.date)
        const records=[{name:'Магазин',metrics:r.totals},...r.people]
        result.innerHTML=`<p>${esc(r.store)} · ${stamp(r.updated_at)} МСК</p>
        ${a.value!==b.value?changeView(r,old):''}
        <h2>Качество продаж за ${esc(r.date.split('-').reverse().join('.'))}</h2>
        ${qualityView(r.quality)}
        <div class="table-wrap" tabindex="0" role="region" aria-label="Сравнение продаж по загрузкам"><table class="data-table"><thead><tr><th>Факт</th><th>Оборот</th><th>Аксессуары</th><th>Сервисы</th></tr></thead><tbody>
        ${records.map((p,i)=>{
          const compare=i===0?old.totals:old.people.find(x=>x.name===p.name)?.metrics
          return `<tr><th>${esc(p.name)}</th>${['turnover','accessories','services'].map(k=>{
            const v=p.metrics?.[k]?.fact,prev=compare?.[k]?.fact
            return `<td>${fmt(v)}<br><small>${a.value!==b.value && old.store===r.store && [v,prev].every(Number.isFinite)?'Δ '+fmt(v-prev):''}</small></td>`
          }).join('')}</tr>`
        }).join('')}</tbody></table></div><p>Δ — разница между выбранными отчётами.</p>
        ${current!==r?'<button class="button button-quiet">Восстановить эту версию</button>':''}`
        const restore=result.querySelector('button')
        if(restore)restore.onclick=async()=>{
          if(!confirm('Сделать версию '+r.revision+' за '+r.date+' текущей? Предыдущая сохранится в истории.')) return
          restore.disabled=true
          try{
            await api('/restore',{method:'POST',data:{date:r.date,from:r.revision,revision:current.revision}})
            refresh()
            await load()
          }catch(e){alert(e.message);restore.disabled=false}
        }
      }
      a.onchange=b.onchange=draw
      draw()
    }catch(e){list.textContent=e.message}
  }
  panel.ontoggle=()=>{if(panel.open)load()}
  document.querySelector('#goals').addEventListener('click',e=>{
    if (!e.target.closest('[data-open-history]')) return
    month.value=today().slice(0,7)
    if (panel.open) void load()
    else panel.open=true
  })
  month.onchange=panel.querySelector('button').onclick=load
  return ()=>{if(panel.open)load()}
}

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
