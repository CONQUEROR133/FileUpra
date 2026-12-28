import { escapeHtml as esc, refreshIcon } from './view-utils.js'
import { changeView, qualityView, receiptStatus } from './analysis-view.js'
import { today, validMonth } from './model.js'

const fmt=v=>Number.isFinite(v)?v.toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽':'—'
const stamp=v=>new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})
export function historyPanel(container,api,refresh) {
  const panel=document.createElement('details')
  panel.className='extra'
  panel.innerHTML=`<summary><span>История<span class="history-wide"> и сравнение отчётов</span></span></summary>
    <div class="history-head">
      <label class="field">Месяц<input type="month" value="${today().slice(0,7)}" placeholder="ГГГГ-ММ"></label>
      <button type="button" class="icon-button" aria-label="Обновить историю" title="Обновить историю">${refreshIcon}</button>
    </div>
    <div id="history-list" data-list></div>`
  container.querySelector('.screen-head').append(panel)
  const list=panel.querySelector('[data-list]')
  const month=panel.querySelector('input')
  const reload=panel.querySelector('button')
  if(!list||!month||!reload)throw new Error('Панель истории недоступна.')
  let id=0
  const load=async()=>{
    const n=++id
    list.setAttribute('role','status')
    if(!validMonth(month.value)){
      month.setAttribute('aria-invalid','true')
      month.setAttribute('aria-describedby',list.id)
      list.textContent='Выберите месяц или введите его в формате ГГГГ-ММ.'
      return
    }
    month.removeAttribute('aria-invalid')
    month.removeAttribute('aria-describedby')
    list.textContent='Загружаем отчёты…'
    try {
      const {list:rows}=await api('/history?month='+month.value, {signal:AbortSignal.timeout(15000)})
      if(n!==id)return
      if(!rows.length){list.textContent='За этот месяц отчётов нет.';return}
      list.removeAttribute('role')
      const opts=rows.map((r,i)=>`<option value="${i}">${r.date.split('-').reverse().join('.')} · версия ${r.revision} · ${receiptStatus(r.quality)}</option>`).join('')
      list.innerHTML=`<div class="history-versions">
        <label class="field">Отчёт<select>${opts}</select></label>
        <label class="field">Сравнить с<select>${opts}</select></label>
      </div><div data-result></div>`
      const [a,b]=list.querySelectorAll('select')
      b.selectedIndex=Math.max(0,rows.findIndex((r,i)=>i>0 && r.store===rows[0].store))
      const result=list.querySelector('[data-result]')
      function draw(){
        const r=rows[a.value],old=rows[b.value],current=rows.find(x=>x.date===r.date)
        const records=[{name:'Магазин',metrics:r.totals},...r.people]
        const comparable = a.value!==b.value && old.store===r.store
        result.innerHTML=`<p class="history-name">${esc(r.store)}${comparable?'':' · '+stamp(r.updated_at)+' МСК'}</p>
        ${a.value!==b.value?changeView(r,old):''}
        <h2>Качество продаж за ${esc(r.date.split('-').reverse().join('.'))}</h2>
        ${qualityView(r.quality)}
        <div class="table-wrap" tabindex="0" role="region" aria-label="Сравнение продаж по загрузкам"><table class="data-table history-table"><thead><tr><th scope="col">Факт</th><th scope="col">Оборот</th><th scope="col">Аксессуары</th><th scope="col">Сервисы</th></tr></thead><tbody>
        ${records.map((p,i)=>{
          const compare=i===0?old.totals:old.people.find(x=>x.name===p.name)?.metrics
          return `<tr><th scope="row">${esc(p.name)}</th>${['turnover','accessories','services'].map((k,index)=>{
            const v=p.metrics?.[k]?.fact,prev=compare?.[k]?.fact
            const change=comparable && [v,prev].every(Number.isFinite)?v-prev:null
            const label=['Оборот','Аксессуары','Сервисы'][index]
            return `<td data-label="${label}"><span>${fmt(v)}</span>${change==null?'':`<small class="${change<0?'sa-down':change>0?'sa-up':''}">${change>0?'+':''}${fmt(change)}</small>`}</td>`
          }).join('')}</tr>`
        }).join('')}</tbody></table></div>${comparable?'<p>Под каждой суммой указана разница с отчётом для сравнения.</p>':''}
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
    }catch(e){
      if(n!==id)return
      list.setAttribute('role','status')
      list.textContent=e instanceof Error?e.message:'Не удалось загрузить историю.'
    }
  }
  panel.ontoggle=()=>{if(panel.open)load()}
  document.querySelector('#goals').addEventListener('click',e=>{
    if (!e.target.closest('[data-open-history]')) return
    month.value=today().slice(0,7)
    if (panel.open) void load()
    else panel.open=true
  })
  month.onchange=reload.onclick=load
  return ()=>{if(panel.open)load()}
}
